"""Graph interaction tests that act like a user and measure what the user would see.

Reads node positions and the camera through the read-only window.__netviewGraph probe, so
every check is a number: drift after pinning, how far untouched nodes move when something
is selected, whether the selected node and the whole graph are on screen.

  python tests/interaction_browser.py http://localhost:4391/ [--engine chromium|webkit|firefox|all]
      [--monkey N] [--seed S] [--shots DIR] [--scale 1.25] [--touch] [--rfp]

The URL must serve the app for any path (wrangler or the deployed Worker); against a plain
static server pass --share-fallback static so share_link can serve the root page for the share address.
--scale sets the device pixel ratio (Windows laptops often run at 1.25 or 1.5), --touch
gives tablet and phone a touch screen (coarse pointer, tap and touch drag), and --rfp turns
on Firefox's resistFingerprinting, which blurs canvas read-back.
"""
import argparse, math, random, re, sys, time, zlib
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ANALYTICS = re.compile(r'^https://(static\.cloudflareinsights\.com|umami\.hwpark\.net)/')
ap = argparse.ArgumentParser()
ap.add_argument("url")
ap.add_argument("--engine", default="chromium")
ap.add_argument("--monkey", type=int, default=120, help="random actions per viewport")
ap.add_argument("--seed", type=int, default=7)
ap.add_argument("--shots", type=Path)
ap.add_argument("--only", default="", help="comma list of scenario names")
ap.add_argument("--viewports", default="", help="comma list of viewports (default: all)")
ap.add_argument("--trace", default="", help="node id (or \"camera\") to print after every monkey action")
ap.add_argument("--scale", type=float, default=1.0, help="device pixel ratio")
ap.add_argument("--touch", action="store_true", help="touch screen on tablet and phone")
ap.add_argument("--rfp", action="store_true", help="Firefox privacy.resistFingerprinting")
ap.add_argument("--share-fallback", default="none", choices=["static", "none"],
                help="none: the server itself must answer a share address; static: serve the root page for a 404 one (plain static server only)")
args = ap.parse_args()

VIEWPORTS = {"desktop": (1440, 900), "laptop": (1280, 720), "tablet": (820, 1180), "phone": (390, 844)}
failures, results = [], []


class Probe:
  def __init__(self, page):
    self.page = page

  def ready(self):
    self.page.wait_for_function("() => window.__netviewGraph && window.__netviewGraph.nodes().length > 0", timeout=15000)

  def nodes(self):
    return {n["id"]: n for n in self.page.evaluate("() => window.__netviewGraph.nodes()")}

  def size(self):
    return self.page.evaluate("() => window.__netviewGraph.size()")

  def camera(self):
    return self.page.evaluate("() => window.__netviewGraph.camera()")

  def canvas_box(self):
    return self.page.locator(".plot canvas").first.bounding_box()

  def settle(self, timeout=16.0, still=0.15):
    """Wait until the engine stopped, the camera is not animating and no node moved more than
    `still` over 300 ms. force-graph's default cooldown is 15 s, so that bounds the wait."""
    end = time.time() + timeout
    prev = None
    while time.time() < end:
      running = self.page.evaluate("() => window.__netviewGraph?.running() || window.__netviewGraph?.animating()")
      cur = self.nodes()
      if prev is not None and not running and max_move(prev, cur) <= still:
        return cur
      prev = cur
      self.page.wait_for_timeout(300)
    state = self.page.evaluate("() => ({running: window.__netviewGraph?.running(), animating: window.__netviewGraph?.animating(), dragging: window.__netviewGraph?.dragging()})")
    raise AssertionError(f"layout did not settle in {timeout}s (last move {max_move(prev, self.nodes()):.2f}, {state})")

  def still(self, timeout=5.0):
    """Wait until no camera animation is running."""
    self.page.wait_for_function("() => !window.__netviewGraph.animating()", timeout=timeout * 1000)

  def visible_fraction(self, ids=None, margin=0):
    nodes, s = self.nodes(), self.size()
    ids = ids or list(nodes)
    inside = [i for i in ids if margin <= nodes[i]["sx"] <= s["width"] - margin and margin <= nodes[i]["sy"] <= s["height"] - margin]
    return len(inside) / max(1, len(ids))

  def wait_uncovered(self, timeout=3.0):
    """Poll until every node is on screen and uncovered (or `timeout`), return the last fraction."""
    end = time.time() + timeout
    while True:
      frac = self.uncovered_fraction()
      if frac == 1 or time.time() >= end:
        return frac
      self.page.wait_for_timeout(100)

  def uncovered_fraction(self):
    """Share of nodes that are on screen and not hidden under the toolbar, legend or buttons."""
    return self.page.evaluate("""() => {
      const g = window.__netviewGraph, canvas = document.querySelector('.plot canvas');
      // elementFromPoint only sees the browser viewport, so bring each point into it first.
      const sx = window.scrollX, sy = window.scrollY, nodes = g.nodes();
      const ok = nodes.filter(n => {
        let box = canvas.getBoundingClientRect();
        if (n.sx < 0 || n.sx > box.width || n.sy < 0 || n.sy > box.height) return false;
        if (box.top + n.sy < 0 || box.top + n.sy > window.innerHeight) {
          window.scrollTo(sx, window.scrollY + box.top + n.sy - window.innerHeight / 2);
          box = canvas.getBoundingClientRect();
        }
        // The centre and four points on the drawn disc must all be bare canvas.
        const d = n.r > 2 ? n.r * 0.8 : 0;
        return [[0, 0], [d, 0], [-d, 0], [0, d], [0, -d]].every(([dx, dy]) =>
          document.elementFromPoint(box.left + n.sx + dx, box.top + n.sy + dy) === canvas);
      });
      window.scrollTo(sx, sy);
      return ok.length / Math.max(1, nodes.length);
    }""")

  def page_xy(self, node_id):
    n, box = self.nodes()[node_id], self.canvas_box()
    return box["x"] + n["sx"], box["y"] + n["sy"]

  def on_screen(self, node_id, margin=20):
    n, s = self.nodes()[node_id], self.size()
    return margin <= n["sx"] <= s["width"] - margin and margin <= n["sy"] <= s["height"] - margin


def max_move(a, b, ids=None):
  ids = ids or [k for k in a if k in b]
  return max((math.dist((a[k]["x"], a[k]["y"]), (b[k]["x"], b[k]["y"])) for k in ids), default=0.0)


def centroid(nodes, ids):
  return (sum(nodes[i]["x"] for i in ids) / len(ids), sum(nodes[i]["y"] for i in ids) / len(ids))


def wheel(page, dy):
  """Scroll the wheel at the mouse position; mobile WebKit has no wheel, so send the event itself."""
  try:
    page.mouse.wheel(0, dy)
  except Exception:
    page.evaluate("""([dy]) => {
      const p = window.__lastPointer || [innerWidth / 2, innerHeight / 2];
      const target = document.elementFromPoint(p[0], p[1]);
      if (target) target.dispatchEvent(new WheelEvent('wheel', {
        deltaY: dy, deltaMode: 0, clientX: p[0], clientY: p[1], bubbles: true, cancelable: true}));
    }""", [dy])


def move(page, x, y):
  """Move the mouse and remember where, for the wheel fallback."""
  page.mouse.move(x, y)
  page.evaluate("([x, y]) => { window.__lastPointer = [x, y]; }", [x, y])


def drag(page, x, y, dx, dy, steps=14):
  # Let go inside the window: a button released outside the viewport never reaches the page
  # under automation (Firefox), which would leave the press open.
  vw, vh = page.viewport_size["width"], page.viewport_size["height"]
  dx = max(8 - x, min(vw - 8 - x, dx))
  dy = max(8 - y, min(vh - 8 - y, dy))
  page.mouse.move(x, y)
  page.wait_for_timeout(80)
  page.mouse.down()
  # One move per frame, as a hand would: WebKit otherwise delivers every step inside
  # a single frame and the layout never gets a tick while the node is held.
  for i in range(1, steps + 1):
    page.mouse.move(x + dx * i / steps, y + dy * i / steps)
    page.wait_for_timeout(16)
  page.mouse.up()
  return x + dx, y + dy


def focus_text(page):
  return page.get_by_test_id("focus").inner_text()


def check(name, cond, detail=""):
  if not cond:
    raise AssertionError(f"{name}: {detail}")


def open_app(page, dataset=None):
  page.goto(args.url + (f"?sample={dataset}" if dataset else ""), wait_until="networkidle")
  probe = Probe(page)
  probe.ready()
  return probe


def hittable(page, x, y):
  """True when a pointer at page (x, y) lands on the graph canvas, not on an overlay."""
  return page.evaluate("([x, y]) => document.elementFromPoint(x, y)?.tagName === 'CANVAS'", [x, y])


# What lies over the canvas, listed here on its own so the test does not trust the app's markers.
OVERLAYS = ".toolbar, .legend, .shareBox, .fit"


def free_area(page):
  """The canvas box minus the overlay bands at its top and bottom, in canvas pixels."""
  return page.evaluate("""(sel) => {
    const c = document.querySelector('.plot canvas').getBoundingClientRect();
    let top = 0, bottom = 0;
    for (const el of document.querySelectorAll(sel)) {
      const r = el.getBoundingClientRect();
      if (!r.width || r.bottom <= c.top || r.top >= c.bottom) continue;
      if (r.top - c.top < c.bottom - r.bottom) top = Math.max(top, r.bottom - c.top);
      else bottom = Math.max(bottom, c.bottom - r.top);
    }
    return {width: c.width, height: Math.max(1, c.height - top - bottom)};
  }""", OVERLAYS)


def empty_canvas_point(probe):
  """A page point on bare canvas: no overlay on it and no node within 30 px."""
  nodes, box = probe.nodes(), probe.canvas_box()
  for fy in (0.5, 0.6, 0.4, 0.7, 0.3):
    for fx in (0.1, 0.9, 0.2, 0.8, 0.5):
      sx, sy = box["width"] * fx, box["height"] * fy
      if all(math.dist((sx, sy), (n["sx"], n["sy"])) > 30 for n in nodes.values()) and hittable(probe.page, box["x"] + sx, box["y"] + sy):
        return box["x"] + sx, box["y"] + sy
  raise AssertionError("no bare canvas to grab")


def offscreen(page):
  """Elements that stick out past the right or left edge without a scrolling parent to hold them."""
  return page.evaluate("""() => [...document.querySelectorAll('body *')].filter(e => {
    const r = e.getBoundingClientRect();
    if (!r.width || (r.left >= -1 && r.right <= innerWidth + 1)) return false;
    for (let a = e.parentElement; a && a !== document.body; a = a.parentElement)
      if (getComputedStyle(a).overflowX !== 'visible') { const q = a.getBoundingClientRect(); return !(q.left >= -1 && q.right <= innerWidth + 1); }
    return true;
  }).slice(0, 4).map(e => e.getAttribute('aria-label') || e.tagName)""")


def free_node_far_from(probe, nodes, avoid):
  """A visible, uncovered node at least 60 px from the canvas edge and not in `avoid`."""
  s, box = probe.size(), probe.canvas_box()
  for k, n in sorted(nodes.items(), key=lambda kv: -kv[1]["sx"]):
    if k in avoid or n["pinned"]:
      continue
    if 60 < n["sx"] < s["width"] - 60 and 90 < n["sy"] < s["height"] - 60 and hittable(probe.page, box["x"] + n["sx"], box["y"] + n["sy"]):
      return k
  raise AssertionError("no draggable node on screen")


# ---------------------------------------------------------------- scenarios

def sc_pin_drift(page, vp):
  """Pinning one or two nodes must not make the rest of the layout drift."""
  probe = open_app(page)
  before = probe.settle()
  a = free_node_far_from(probe, before, set())
  x, y = probe.page_xy(a)
  drag(page, x, y, -min(160, x - probe.canvas_box()["x"] - 40), 40)
  page.wait_for_timeout(100)
  pin_a = probe.nodes()[a]
  check("dragged node pinned", pin_a["pinned"], a)
  mid = probe.settle()
  b = free_node_far_from(probe, mid, {a})
  x, y = probe.page_xy(b)
  drag(page, x, y, 120, -30)
  after = probe.settle()
  # Neighbours of a dragged node are meant to follow it; the drift worth catching is in the rest.
  adj = {}
  for s_, t in page.evaluate("() => window.__netviewGraph.links()"):
    adj.setdefault(s_, set()).add(t); adj.setdefault(t, set()).add(s_)
  near = set()
  for d in (a, b):
    ring = {d} | adj.get(d, set())
    near |= ring | {k for n in ring for k in adj.get(n, ())}
  free = [k for k, n in after.items() if not n["pinned"] and k not in near] or [k for k, n in after.items() if not n["pinned"]]
  # Pinned nodes stay exactly where they were dropped.
  check("pin holds", math.dist((after[a]["x"], after[a]["y"]), (pin_a["x"], pin_a["y"])) < 0.01,
        f"{a} moved {math.dist((after[a]['x'], after[a]['y']), (pin_a['x'], pin_a['y'])):.2f}")
  # The rest of the free cloud stays where it was; forceCenter used to push it away from the pins.
  shift = math.dist(centroid(before, free), centroid(after, free))
  check("free centroid stays", shift < 25, f"free nodes' centroid moved {shift:.1f}")
  # And it stays put afterwards: no slow drift.
  page.wait_for_timeout(2500)
  later = probe.nodes()
  check("no slow drift", max_move(after, later) < 0.5, f"moved {max_move(after, later):.2f} after settling")
  return f"centroid shift {shift:.1f}, late drift {max_move(after, later):.2f}"


def sc_drag_does_not_shake(page, vp):
  """Dragging one node moves its neighbourhood, not the far side of the graph."""
  probe = open_app(page)
  before = probe.settle()
  a = free_node_far_from(probe, before, set())
  x, y = probe.page_xy(a)
  drag(page, x, y, 60, 40)
  after = probe.settle()
  links = page.evaluate("() => window.__netviewGraph.links()")
  adj = {}
  for s_, t in links:
    adj.setdefault(s_, set()).add(t); adj.setdefault(t, set()).add(s_)
  near = adj.get(a, set())
  two = {a} | near | {k for n in near for k in adj.get(n, ())}
  move = lambda k: math.dist((before[k]["x"], before[k]["y"]), (after[k]["x"], after[k]["y"]))
  far = [move(k) for k in before if k not in two]
  worst = max(far, default=0)
  check("nodes beyond two hops stay", worst < 1, f"largest move beyond two hops {worst:.2f}")
  others = sorted(move(k) for k in before if k != a and k not in near)
  median = others[len(others) // 2] if others else 0
  # The engine is alive: the dragged node's neighbours follow it.
  follow = max((move(k) for k in near), default=0)
  check("neighbours follow", not near or follow > 1, f"largest neighbour move {follow:.2f}")
  return f"neighbours up to {follow:.1f}, median non-neighbour {median:.2f}"


def sc_select_keeps_layout(page, vp):
  """Choosing a node from the list, the peers panel, or search must not move the layout."""
  probe = open_app(page)
  before = probe.settle()
  if vp != "phone":
    page.locator(".nodeList button").nth(5).click()
  else:
    page.locator(".peers [data-peer]").first.click()
  page.wait_for_timeout(1500)
  after = probe.nodes()
  check("no layout change on select", max_move(before, after) < 0.5, f"moved {max_move(before, after):.2f}")
  page.locator(".peers [data-peer]").first.click()
  page.wait_for_timeout(1500)
  again = probe.nodes()
  check("no layout change on peer", max_move(after, again) < 0.5, f"moved {max_move(after, again):.2f}")
  return f"max move {max(max_move(before, after), max_move(after, again)):.2f}"


def sc_offscreen_selection_pans(page, vp):
  """A node picked while it is off screen is brought into view."""
  probe = open_app(page)
  probe.settle()
  box = probe.canvas_box()
  cx, cy = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
  move(page, cx, cy)
  for _ in range(8):
    wheel(page, -400)
    page.wait_for_timeout(60)
  page.wait_for_timeout(400)
  nodes = probe.nodes()
  labels = [n["label"] for n in nodes.values()]
  # A label that starts another label would let the palette pick the longer one.
  off = [k for k in nodes if not probe.on_screen(k, 60)
         and not any(o != nodes[k]["label"] and o.startswith(nodes[k]["label"]) for o in labels)]
  check("zoom pushed nodes off screen", off, "nothing off screen after zooming in")
  target = off[0]
  page.keyboard.press("Control+k")
  page.get_by_role("combobox", name="명령과 노드 검색").fill(nodes[target]["label"])
  page.keyboard.press("Enter")
  expect(page.get_by_test_id("focus")).to_have_text(nodes[target]["label"])
  page.wait_for_timeout(100)
  probe.still()
  check("selected node on screen", probe.on_screen(target, 30), f"{target} at {probe.nodes()[target]['sx']:.0f},{probe.nodes()[target]['sy']:.0f}")
  return f"panned to {target}"


def sc_home(page, vp):
  """However far the user wandered, the home button restores the first screen."""
  probe = open_app(page)
  start = focus_text(page)
  page.get_by_role("combobox", name="탐색 범위").select_option("ego")
  for i in range(3):
    page.locator(".peers [data-peer]").nth(i).click()
    page.wait_for_timeout(300)
  page.get_by_role("combobox", name="레이아웃").select_option("circle")
  box = probe.canvas_box()
  move(page, box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
  for _ in range(6):
    wheel(page, -500)
  check("wandered", focus_text(page) != start)
  page.get_by_role("button", name="처음 화면").click()
  expect(page.get_by_test_id("focus")).to_have_text(start)
  expect(page.get_by_role("combobox", name="탐색 범위")).to_have_value("all")
  expect(page.get_by_role("combobox", name="레이아웃")).to_have_value("force")
  probe.settle()
  frac = probe.wait_uncovered()
  check("whole graph visible and uncovered after home", frac == 1, f"{frac:.0%} visible")
  expect(page.get_by_role("button", name="이전 노드")).to_be_disabled()
  # The keyboard shortcut does the same.
  page.locator(".peers [data-peer]").first.click()
  page.evaluate("document.activeElement && document.activeElement.blur()")
  page.keyboard.press("h")
  expect(page.get_by_test_id("focus")).to_have_text(start)
  return "ok"


def sc_ego_refits(page, vp):
  """Moving the focus in neighbourhood view shows the whole new neighbourhood."""
  probe = open_app(page)
  page.get_by_role("combobox", name="탐색 범위").select_option("ego")
  probe.settle()
  box = probe.canvas_box()
  move(page, box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
  for _ in range(6):
    wheel(page, -500)
  page.wait_for_timeout(300)
  for i in (0, 1, 2):
    page.locator(".peers [data-peer]").nth(i).click()
    probe.settle()
    frac = probe.wait_uncovered()
    check("new neighbourhood visible", frac == 1, f"step {i}: {frac:.0%} visible")
  return "ok"


def sc_fit_button(page, vp):
  probe = open_app(page)
  probe.settle()
  box = probe.canvas_box()
  # Pan far away and zoom in.
  page.evaluate("document.querySelector('.plot canvas').scrollIntoView({block: 'center'})")
  box = probe.canvas_box()
  x, y = empty_canvas_point(probe)
  drag(page, x, y, box["width"] * 0.5, -box["height"] * 0.4)
  move(page, box["x"] + box["width"] * 0.3, box["y"] + box["height"] * 0.4)
  for _ in range(15):
    if probe.visible_fraction() < 0.7:
      break
    wheel(page, -500)
    page.wait_for_timeout(120)
  check("view is lost", probe.visible_fraction() < 1, f"{probe.visible_fraction():.0%} still visible")
  page.get_by_role("button", name="화면 맞춤").click()
  page.wait_for_timeout(100)
  probe.still()
  frac = probe.wait_uncovered()
  check("fit shows everything, nothing under the overlays", frac == 1, f"{frac:.0%} visible")
  # Fit is not a tiny graph in a corner: it fills the space the overlays leave free.
  nodes, s = probe.nodes(), free_area(page)
  xs, ys = [n["sx"] for n in nodes.values()], [n["sy"] for n in nodes.values()]
  fill = max((max(xs) - min(xs)) / s["width"], (max(ys) - min(ys)) / s["height"])
  check("fit uses the free canvas", fill > 0.7, f"fills {fill:.0%}")
  return f"fill {fill:.0%}"


def sc_unpin_all(page, vp):
  probe = open_app(page)
  n0 = probe.settle()
  a = free_node_far_from(probe, n0, set())
  x, y = probe.page_xy(a)
  drag(page, x, y, 40, 40)
  clear = page.get_by_role("button", name="모든 핀 해제")
  expect(clear).to_have_text("1")
  clear.click()
  expect(clear).to_be_disabled()
  after = probe.settle()
  check("no pins", not any(n["pinned"] for n in after.values()))
  return "ok"


def sc_datasets_first_screen(page, vp):
  """Every bundled dataset opens settled, fitted and readable."""
  probe = open_app(page)
  picker = page.get_by_role("combobox", name="데이터셋 선택")
  keys = page.evaluate("() => [...document.querySelectorAll('select[aria-label=\"데이터셋 선택\"] option')].map(o => o.value)")
  out = []
  for key in keys:
    picker.select_option(key)
    page.wait_for_timeout(200)
    probe.ready()
    nodes = probe.settle()
    frac = probe.wait_uncovered()
    check(f"{key}: all nodes finite", all(math.isfinite(n["x"]) and math.isfinite(n["y"]) for n in nodes.values()))
    check(f"{key}: first screen shows everything", frac == 1, f"{frac:.0%} visible")
    out.append(f"{key} {len(nodes)}")
  return ", ".join(out)


def sc_ai_sign_in_gate(page, vp):
  """Signed out with accounts on: sign-in buttons instead of the question box. Signed in: the box."""
  status = {"enabled": True, "providers": ["github", "google"], "account": None, "limits": {"projects": 10, "bytes": 100000000}}
  page.route("**/api/cloud/status", lambda r: r.fulfill(json=status))
  open_app(page)
  card = page.locator("section", has=page.locator("#ask-title"))
  expect(card.get_by_role("button", name="GitHub로 로그인")).to_be_visible()
  expect(card.get_by_role("button", name="Google로 로그인")).to_be_visible()
  expect(page.get_by_role("textbox", name="AI 질문")).to_have_count(0)
  # With accounts on, the header carries one more button: everything must still fit.
  check("nothing off screen, signed out", not offscreen(page), str(offscreen(page)))
  status["account"] = {"provider": "github", "name": "tester", "deleting": False, "identities": [{"provider": "github", "name": "tester"}]}
  page.route("**/api/cloud/projects", lambda r: r.fulfill(json={"projects": [], "limits": status["limits"]}))
  open_app(page)
  expect(page.get_by_role("textbox", name="AI 질문")).to_be_visible()
  expect(card.get_by_role("button", name="GitHub로 로그인")).to_have_count(0)
  check("nothing off screen, signed in", not offscreen(page), str(offscreen(page)))
  if vp == "phone":
    # The smallest phones still in use are 320 px wide.
    page.set_viewport_size({"width": 320, "height": 640})
    page.wait_for_timeout(300)
    check("nothing off screen at 320 px", not offscreen(page), str(offscreen(page)))
  return "ok"


def sc_share_link(page, vp):
  """A share address opens the shared graph read-only; leaving it returns the address to /."""
  import json
  snap = {"format": "netview-session", "version": 1,
          "graph": {"name": "Lab network", "directed": False, "nodes": [
            {"id": "a", "label": "Shared A", "type": "Person", "attrs": {}}, {"id": "b", "label": "Shared B", "type": "Person", "attrs": {}},
            {"id": "c", "label": "Shared C", "type": "Org", "attrs": {}}],
            "edges": [{"row": 2, "source": "a", "target": "b", "relation": "knows"}, {"row": 3, "source": "b", "target": "c", "relation": "works"}]},
          "view": {"path": ["b"], "scope": "all", "mode": "force", "frozen": False, "labels": True, "expanded": [], "answers": [], "layout": None}}
  page.route("**/api/share/alice/paper-2026", lambda r: r.fulfill(status=200, body=json.dumps(snap),
             headers={"Content-Type": "application/json", "X-NetView-Name": "Lab%20network"}))
  page.route("**/api/share/alice/gone", lambda r: r.fulfill(status=404, json={"error": "share_not_found"}))
  # Without the Worker's single-page fallback, serve the root page for the share address.
  root = args.url.rstrip("/") + "/"
  def share_document(r):
    # Only a plain static server answers 404 here; the Worker's own answer is what is tested, so a
    # real page goes on untouched (Firefox loses a navigation fulfilled from a fetched, compressed response).
    if "static" in args.share_fallback and r.fetch().status == 404:
      r.fulfill(response=r.fetch(url=root))
    else:
      r.continue_()
  page.route(re.compile(r"^https?://[^/]+/alice/[^/]+$"), share_document)
  page.goto(args.url.rstrip("/") + "/alice/paper-2026", wait_until="networkidle")
  banner = page.locator(".shareBanner")
  expect(banner).to_contain_text("alice")
  expect(banner).to_contain_text("Lab network")
  expect(page.get_by_test_id("focus")).to_have_text("Shared B")
  probe = Probe(page)
  probe.ready()
  check("shared graph drawn", set(probe.nodes()) == {"a", "b", "c"}, str(sorted(probe.nodes())))
  # A reload keeps the share open.
  page.reload(wait_until="networkidle")
  expect(page.get_by_test_id("focus")).to_have_text("Shared B")
  banner.get_by_role("button", name="예제로 가기").click()
  expect(page.get_by_test_id("focus")).to_have_text("Valjean")
  check("address back to /", page.evaluate("location.pathname") == "/", page.evaluate("location.pathname"))
  expect(banner).to_have_count(0)
  page.goto(args.url.rstrip("/") + "/alice/gone", wait_until="networkidle")
  expect(page.locator(".shareBanner")).to_contain_text("열 수 없습니다")
  return "ok"


def sc_click_selects(page, vp):
  """A click on a node selects it, including right after the camera moved under it."""
  probe = open_app(page)
  probe.settle()
  box = probe.canvas_box()
  out = []
  for i, label in enumerate(["after settle", "right after zoom"]):
    if i:
      move(page, box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
      wheel(page, -200)
      page.wait_for_timeout(30)
    nodes = probe.nodes()
    current = focus_text(page)
    k = free_node_far_from(probe, nodes, {j for j, n in nodes.items() if n["label"] == current})
    x, y = probe.page_xy(k)
    page.mouse.click(x, y)
    expect(page.get_by_test_id("focus")).to_have_text(nodes[k]["label"])
    out.append(label)
  return ", ".join(out)


def touch_drag_js(page, x, y, dx, dy, steps=12):
  """A one-finger drag as pointer events of type touch (the path phones and tablets take)."""
  page.evaluate("""async ([x, y, dx, dy, steps]) => {
    const fire = (type, px, py) => document.elementFromPoint(x, y).dispatchEvent(new PointerEvent(type, {
      pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: px, clientY: py, buttons: type === 'pointerup' ? 0 : 1,
      bubbles: true, cancelable: true, composed: true}));
    const frame = () => new Promise(r => requestAnimationFrame(() => r()));
    fire('pointerdown', x, y);
    for (let i = 1; i <= steps; i++) { await frame(); fire('pointermove', x + dx * i / steps, y + dy * i / steps); }
    await frame();
    fire('pointerup', x + dx, y + dy);
  }""", [x, y, dx, dy, steps])


def sc_touch_drag(page, vp):
  """A finger drags a node and pins it; the finger's wider target reaches a node a mouse would miss."""
  probe = open_app(page)
  before = probe.settle()
  a = free_node_far_from(probe, before, set())
  # Beyond the mouse reach (disc + 3 px, at least 7 px) and inside the finger reach (+10 px, at least 14 px).
  reach = lambda k: max(before[k]["r"] + 3, 7) + 4
  box = probe.canvas_box()
  def pressable(k):
    n, off = before[k], reach(k)
    return (not n["pinned"] and 20 < n["sx"] + off < box["width"] - 20 and 90 < n["sy"] < box["height"] - 60
            and hittable(page, box["x"] + n["sx"] + off, box["y"] + n["sy"])
            and all(math.dist((n["sx"], n["sy"]), (o["sx"], o["sy"])) > off + 30 for j, o in before.items() if j != k))
  lonely = [k for k in before if pressable(k)]
  if lonely:
    a = lonely[0]
  off = reach(a)
  x, y = probe.page_xy(a)
  # A mouse pressed there grabs bare canvas: the node itself stays put.
  drag(page, x + off, y, -40, 0)
  probe.settle()
  mouse = probe.nodes()[a]
  check("mouse misses beyond its reach", not mouse["pinned"] and math.dist((before[a]["x"], before[a]["y"]), (mouse["x"], mouse["y"])) < 1,
        f"{a} grabbed by a mouse {off:.0f} px off centre")
  # Just beyond the finger reach: the press must pan the camera, not grab the node.
  far = max(before[a]["r"] + 10, 14) + 6
  if all(math.dist((before[a]["sx"], before[a]["sy"]), (o["sx"], o["sy"])) > far + 30 for j, o in before.items() if j != a) \
      and box["x"] + before[a]["sx"] + far < box["x"] + box["width"] - 20:
    x, y = probe.page_xy(a)
    touch_drag_js(page, x + far, y, -40, 0)
    page.wait_for_timeout(100)
    miss = probe.nodes()[a]
    check("finger misses beyond its reach", not miss["pinned"] and math.dist((before[a]["x"], before[a]["y"]), (miss["x"], miss["y"])) < 1,
          f"{a} grabbed by a finger {far:.0f} px off centre")
  before = probe.nodes()
  x, y = probe.page_xy(a)
  touch_drag_js(page, x + off, y, -60, 30)
  page.wait_for_timeout(100)
  after = probe.nodes()
  moved = math.dist((before[a]["x"], before[a]["y"]), (after[a]["x"], after[a]["y"]))
  check("finger moved the node", moved > 10, f"{a} moved {moved:.1f}")
  check("finger pinned the node", after[a]["pinned"], a)
  return f"moved {moved:.0f}"


def sc_finger_drag(page, vp):
  """A real one-finger drag (touchstart and pointer events from the browser's own touch input) moves and
  pins the node while the camera stays put: d3-zoom must not pan under the finger."""
  if not args.touch or vp in ("desktop", "laptop"):
    return "skipped (no touch screen)"
  if page.context.browser.browser_type.name != "chromium":
    return "skipped (real touch input needs Chromium's CDP)"
  probe = open_app(page)
  before = probe.settle()
  a = free_node_far_from(probe, before, set())
  x, y = probe.page_xy(a)
  cam = probe.camera()
  cdp = page.context.new_cdp_session(page)
  touch = lambda kind, px, py: cdp.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": [] if kind == "touchEnd" else [{"x": px, "y": py, "id": 1}]})
  touch("touchStart", x, y)
  for i in range(1, 13):
    page.wait_for_timeout(16)
    touch("touchMove", x - 60 * i / 12, y + 30 * i / 12)
  touch("touchEnd", 0, 0)
  page.wait_for_timeout(150)
  after = probe.nodes()
  moved = math.dist((before[a]["x"], before[a]["y"]), (after[a]["x"], after[a]["y"]))
  check("finger moved the node", moved > 10, f"{a} moved {moved:.1f}")
  check("finger pinned the node", after[a]["pinned"], a)
  cam2 = probe.camera()
  still = cam and cam2 and math.dist((cam["x"], cam["y"]), (cam2["x"], cam2["y"])) * cam["k"] < 1 and abs(cam2["k"] - cam["k"]) < 1e-3
  check("camera stayed put under the finger", still, f"{cam} -> {cam2}")
  return f"moved {moved:.0f}"


def sc_pinch_over_node(page, vp):
  """A pinch whose first finger is on bare canvas and second on a node zooms; it must not pin the node."""
  if not args.touch or vp in ("desktop", "laptop"):
    return "skipped (no touch screen)"
  if page.context.browser.browser_type.name != "chromium":
    return "skipped (real touch input needs Chromium's CDP)"
  probe = open_app(page)
  before = probe.settle()
  a = free_node_far_from(probe, before, set())
  x, y = probe.page_xy(a)
  box = probe.canvas_box()
  free = lambda px, py: hittable(page, px, py) and all(
    math.dist((box["x"] + n["sx"], box["y"] + n["sy"]), (px, py)) > 30 for n in before.values())
  spot = next(((x + dx, y + dy) for dx, dy in [(-70, 0), (70, 0), (0, -70), (0, 70), (-70, -70), (70, 70)]
               if box["x"] < x + dx < box["x"] + box["width"] and 90 < y + dy < box["height"] - 60 and free(x + dx, y + dy)), None)
  if not spot:
    return "skipped (no bare canvas beside the node)"
  bx, by = spot
  cdp = page.context.new_cdp_session(page)
  def touch(kind, points):
    cdp.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": [{"x": px, "y": py, "id": i} for i, (px, py) in points.items()]})
  cam = probe.camera()
  touch("touchStart", {1: (bx, by)})
  touch("touchStart", {1: (bx, by), 2: (x, y)})
  for i in range(1, 13):
    page.wait_for_timeout(16)
    touch("touchMove", {1: (bx + (bx - x) * i / 24, by + (by - y) * i / 24), 2: (x - (bx - x) * i / 24, y - (by - y) * i / 24)})
  touch("touchEnd", {})
  page.wait_for_timeout(150)
  check("pinch did not pin the node", not probe.nodes()[a]["pinned"], a)
  cam2 = probe.camera()
  check("pinch zoomed the camera", cam and cam2 and cam2["k"] > cam["k"] * 1.05, f"{cam} -> {cam2}")
  return "ok"


def sc_menu_closes_on_node(page, vp):
  """An open session menu closes when the user presses a node (the canvas keeps node presses from
  bubbling, so the menu must listen in the capture phase)."""
  probe = open_app(page)
  nodes = probe.settle()
  page.get_by_role("button", name="세션 및 내보내기").click()
  expect(page.locator(".sessionPanel")).to_be_visible()
  bare = [k for k in nodes if page.evaluate("([x, y]) => document.elementFromPoint(x, y)?.tagName", list(probe.page_xy(k))) == "CANVAS"]
  if not bare:
    return "skipped (menu covers every node)"
  x, y = probe.page_xy(bare[0])
  page.mouse.click(x, y)
  expect(page.locator(".sessionPanel")).to_have_count(0)
  return "ok"


def sc_tap_selects(page, vp):
  """On a touch screen a tap on a node selects it."""
  if not args.touch or vp in ("desktop", "laptop"):
    return "skipped (no touch screen)"
  probe = open_app(page)
  nodes = probe.settle()
  current = focus_text(page)
  k = free_node_far_from(probe, nodes, {j for j, n in nodes.items() if n["label"] == current})
  x, y = probe.page_xy(k)
  page.touchscreen.tap(x, y)
  expect(page.get_by_test_id("focus")).to_have_text(nodes[k]["label"])
  return "ok"


SCENARIOS = {f.__name__[3:]: f for f in [sc_click_selects, sc_touch_drag, sc_finger_drag, sc_pinch_over_node, sc_menu_closes_on_node, sc_tap_selects, sc_share_link, sc_ai_sign_in_gate, sc_pin_drift, sc_drag_does_not_shake, sc_select_keeps_layout,
             sc_offscreen_selection_pans, sc_home, sc_ego_refits, sc_fit_button, sc_unpin_all, sc_datasets_first_screen]}


# ---------------------------------------------------------------- monkey

def monkey(page, vp, steps, seed):
  """Seeded random user. After every action the screen must still make sense."""
  rnd = random.Random(seed)
  probe = open_app(page)
  probe.settle()
  log = []
  pins = {}

  def visible_node():
    nodes, s = probe.nodes(), probe.size()
    box = probe.canvas_box()
    ok = [k for k, n in nodes.items() if 30 < n["sx"] < s["width"] - 30 and 70 < n["sy"] < s["height"] - 50
          and hittable(page, box["x"] + n["sx"], box["y"] + n["sy"])]
    return rnd.choice(ok) if ok else None

  def act_click():
    k = visible_node()
    if k:
      x, y = probe.page_xy(k); page.mouse.click(x, y); return f"click {k}"
  def act_drag():
    k = visible_node()
    if k:
      x, y = probe.page_xy(k); dx, dy = rnd.randint(-120, 120), rnd.randint(-90, 90)
      rx, ry = drag(page, x, y, dx, dy); page.wait_for_timeout(50)
      # In a dense cluster the drag may grab a node drawn on top of k: the one that was
      # really moved is the one now under the release point.
      box, nodes = probe.canvas_box(), probe.nodes()
      moved = min(nodes, key=lambda i: math.dist((box["x"] + nodes[i]["sx"], box["y"] + nodes[i]["sy"]), (rx, ry)))
      if nodes[moved]["pinned"]: pins[moved] = nodes[moved]
      return f"drag {moved}"
  def act_peer():
    b = page.locator(".peers [data-peer]")
    if b.count():
      b.nth(rnd.randrange(min(5, b.count()))).click(); return "peer"
  def act_list():
    if vp == "phone": return None
    page.locator(".nodeList button").nth(rnd.randrange(20)).click(); return "list"
  def act_back():
    btn = page.get_by_role("button", name="이전 노드")
    if btn.is_enabled(): btn.click(); return "back"
  def act_home():
    page.get_by_role("button", name="처음 화면").click(); return "home"
  def act_scope():
    page.get_by_role("combobox", name="탐색 범위").select_option(rnd.choice(["all", "ego"])); return "scope"
  def act_mode():
    page.get_by_role("combobox", name="레이아웃").select_option(rnd.choice(["force", "force", "circle"])); return "mode"
  def act_fit():
    page.get_by_role("button", name="화면 맞춤").click(); return "fit"
  def act_zoom():
    box, vh = probe.canvas_box(), page.viewport_size["height"]
    move(page, box["x"] + rnd.random() * box["width"], min(vh - 20, box["y"] + 60 + rnd.random() * (box["height"] - 120)))
    wheel(page, rnd.choice([-1, 1]) * rnd.randint(100, 600)); return "zoom"
  def act_pan():
    # Grab bare canvas and let go inside the window: a button released outside the viewport
    # never reaches the page under automation, and d3-zoom then swallows the next click.
    try:
      x, y = empty_canvas_point(probe)
    except AssertionError:
      return None
    vw, vh = page.viewport_size["width"], page.viewport_size["height"]
    dx = max(10 - x, min(vw - 10 - x, rnd.randint(-100, 100)))
    dy = max(10 - y, min(vh - 10 - y, rnd.randint(-100, 100)))
    drag(page, x, y, dx, dy); return "pan"
  def act_unpin():
    c = page.get_by_role("button", name="모든 핀 해제")
    if c.is_enabled(): c.click(); pins.clear(); return "unpin"
  def act_pin_key():
    page.evaluate("document.activeElement && document.activeElement.blur()"); page.keyboard.press("p")
    # P toggles the selected node: keep the record of where each pin was set in step with it.
    page.wait_for_timeout(50)
    label = focus_text(page).strip()
    for k, n in probe.nodes().items():
      if n["label"] == label:
        if n["pinned"]: pins[k] = n
        else: pins.pop(k, None)
    return "pin key"

  actions = [(act_click, 4), (act_drag, 3), (act_peer, 3), (act_list, 2), (act_back, 2), (act_home, 1), (act_scope, 1),
             (act_mode, 1), (act_fit, 2), (act_zoom, 3), (act_pan, 2), (act_unpin, 1), (act_pin_key, 1)]
  pool = [f for f, w in actions for _ in range(w)]
  for step in range(steps):
    name = rnd.choice(pool)()
    if not name:
      continue
    log.append(name)
    page.wait_for_timeout(rnd.choice([30, 120, 400]))
    nodes = probe.nodes()
    if args.trace == "camera":
      xs = [n["sx"] for n in nodes.values()]
      print(f"  {step:3d} {name:24s} camera={probe.camera()} nodes={len(nodes)} x {min(xs):.0f}..{max(xs):.0f}", flush=True)
    elif args.trace in nodes:
      t = nodes[args.trace]
      print(f"  {step:3d} {name:24s} {args.trace} x={t['x']:8.2f} y={t['y']:8.2f} pinned={t['pinned']} record={pins.get(args.trace, {}).get('x')}", flush=True)
    elif args.trace and args.trace != "camera":
      print(f"  {step:3d} {name:24s} {args.trace} not shown", flush=True)
    ctx = f"step {step} ({' > '.join(log[-6:])})"
    check("finite positions", all(math.isfinite(n["x"]) and math.isfinite(n["y"]) for n in nodes.values()), ctx)
    focus = focus_text(page)
    check("focus shown", focus.strip(), ctx)
    if name in ("fit", "home"):
      probe.settle()
      frac = probe.wait_uncovered()
      if frac != 1:
        ns, cam = probe.nodes(), probe.camera()
        xs, ys = [n["sx"] for n in ns.values()], [n["sy"] for n in ns.values()]
        ctx += f"; camera {cam}, size {probe.size()}, nodes x {min(xs):.0f}..{max(xs):.0f} y {min(ys):.0f}..{max(ys):.0f}"
      check("everything visible after " + name, frac == 1, f"{ctx}: {frac:.0%}")
    # A pinned node never moves unless the user drags it.
    mode = page.get_by_role("combobox", name="레이아웃").input_value()
    if mode == "force":
      for k, p in list(pins.items()):
        if k in nodes and nodes[k]["pinned"] and not name.startswith("drag " + k):
          d = math.dist((nodes[k]["x"], nodes[k]["y"]), (p["x"], p["y"]))
          check("pinned node holds", d < 0.01, f"{ctx}: {k} moved {d:.2f}")
  # Finally the layout comes to rest and stays there.
  page.get_by_role("combobox", name="레이아웃").select_option("force")
  rest = probe.settle(timeout=15)
  page.wait_for_timeout(2000)
  late = max_move(rest, probe.nodes())
  check("comes to rest", late < 0.5, f"drifted {late:.2f} after settling")
  return f"{len(log)} actions"


def run(engine_name, pw):
  prefs = {"privacy.resistFingerprinting": True} if args.rfp and engine_name == "firefox" else None
  launch = {"chromium": lambda: pw.chromium.launch(executable_path="/usr/bin/microsoft-edge", headless=True),
            "webkit": lambda: pw.webkit.launch(headless=True),
            "firefox": lambda: pw.firefox.launch(headless=True, firefox_user_prefs=prefs)}[engine_name]
  try:
    browser = launch()
  except Exception as e:
    # The build this Playwright expects may not be downloaded yet; a newer one often speaks the same protocol.
    exe = {"webkit": "pw_run.sh", "firefox": "firefox/firefox"}.get(engine_name)
    builds = sorted(Path.home().glob(f".cache/ms-playwright/{engine_name}-*/{exe}"), key=lambda q: int(q.parts[-2 if exe == "pw_run.sh" else -3].split("-")[1])) if exe else []
    if not builds:
      raise
    print(f"note: {engine_name}: {str(e).splitlines()[0][:120]}; using {builds[-1]}", flush=True)
    extra = {"firefox_user_prefs": prefs} if engine_name == "firefox" else {}
    browser = getattr(pw, engine_name).launch(executable_path=str(builds[-1]), headless=True, **extra)
  only = set(filter(None, args.only.split(",")))
  vps = set(filter(None, args.viewports.split(",")))
  for vp, (w, h) in VIEWPORTS.items():
    if vps and vp not in vps:
      continue
    for name, fn in [*SCENARIOS.items(), ("monkey", None)]:
      if only and name not in only:
        continue
      if vp == "phone" and name in ("offscreen_selection_pans",):
        continue
      touch = args.touch and vp in ("tablet", "phone")
      opts = {"viewport": {"width": w, "height": h}, "device_scale_factor": args.scale, "has_touch": touch}
      if touch and engine_name != "firefox":
        opts["is_mobile"] = True  # Firefox has no mobile emulation in Playwright
      ctx = browser.new_context(**opts)
      page = ctx.new_page()
      page.route(ANALYTICS, lambda r: r.abort())
      page.route("**/api/**", lambda r: r.fulfill(status=503, body="{}"))
      errors = []
      page.on("pageerror", lambda e: errors.append(str(e)))
      if args.trace == "camera":
        page.on("console", lambda m: print("    console:", m.text, flush=True))
      label = f"{engine_name}/{vp}{'+touch' if touch else ''}{'@' + str(args.scale) if args.scale != 1 else ''}{'+rfp' if prefs else ''}/{name}"
      try:
        note = monkey(page, vp, args.monkey, args.seed + zlib.crc32(vp.encode()) % 1000) if fn is None else fn(page, vp)
        check("no page errors", not errors, "; ".join(errors[:3]))
        results.append(f"{'SKIP' if str(note).startswith('skipped') else 'PASS'} {label}: {note}")
      except Exception as e:
        failures.append(f"FAIL {label}: {str(e).splitlines()[0][:300]}")
        if args.shots:
          args.shots.mkdir(parents=True, exist_ok=True)
          page.screenshot(path=str(args.shots / f"{label.replace('/', '_')}.png"))
      print(failures[-1] if failures and failures[-1].startswith(f"FAIL {label}:") else results[-1], flush=True)
      ctx.close()
  browser.close()


with sync_playwright() as pw:
  for engine in (["chromium", "webkit", "firefox"] if args.engine == "all" else [args.engine]):
    run(engine, pw)
skips = sum(r.startswith("SKIP") for r in results)
print(f"\n{len(results) - skips} passed, {skips} skipped, {len(failures)} failed")
for f in failures:
  print(f)
sys.exit(1 if failures else 0)
