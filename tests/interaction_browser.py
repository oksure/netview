"""Graph interaction tests that act like a user and measure what the user would see.

Reads node positions and the camera through the read-only window.__netviewGraph probe, so
every check is a number: drift after pinning, how far untouched nodes move when something
is selected, whether the selected node and the whole graph are on screen.

  python tests/interaction_browser.py http://localhost:4391/ [--engine chromium|webkit|firefox|all]
      [--monkey N] [--seed S] [--shots DIR]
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
ap.add_argument("--trace", default="", help="node id to print after every monkey action")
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

  def settle(self, timeout=9.0, still=0.15):
    """Wait until the engine stopped and no node moved more than `still` over 300 ms."""
    end = time.time() + timeout
    prev = None
    while time.time() < end:
      running = self.page.evaluate("() => window.__netviewGraph?.running()")
      cur = self.nodes()
      if prev is not None and not running and max_move(prev, cur) <= still:
        return cur
      prev = cur
      self.page.wait_for_timeout(300)
    raise AssertionError(f"layout did not settle in {timeout}s (last move {max_move(prev, self.nodes()):.2f})")

  def visible_fraction(self, ids=None, margin=0):
    nodes, s = self.nodes(), self.size()
    ids = ids or list(nodes)
    inside = [i for i in ids if margin <= nodes[i]["sx"] <= s["width"] - margin and margin <= nodes[i]["sy"] <= s["height"] - margin]
    return len(inside) / max(1, len(ids))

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
        return document.elementFromPoint(box.left + n.sx, box.top + n.sy) === canvas;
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


def drag(page, x, y, dx, dy, steps=14):
  page.mouse.move(x, y)
  page.wait_for_timeout(80)
  page.mouse.down()
  # One move per frame, as a hand would: WebKit otherwise delivers every step inside
  # a single frame and the layout never gets a tick while the node is held.
  for i in range(1, steps + 1):
    page.mouse.move(x + dx * i / steps, y + dy * i / steps)
    page.wait_for_timeout(16)
  page.mouse.up()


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
  free = [k for k, n in after.items() if not n["pinned"]]
  # Pinned nodes stay exactly where they were dropped.
  check("pin holds", math.dist((after[a]["x"], after[a]["y"]), (pin_a["x"], pin_a["y"])) < 0.01,
        f"{a} moved {math.dist((after[a]['x'], after[a]['y']), (pin_a['x'], pin_a['y'])):.2f}")
  # The cloud of free nodes stays where it was; forceCenter used to push it away from the pins.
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
  near = {t for s_, t in links if s_ == a} | {s_ for s_, t in links if t == a}
  move = lambda k: math.dist((before[k]["x"], before[k]["y"]), (after[k]["x"], after[k]["y"]))
  others = sorted(move(k) for k in before if k != a and k not in near)
  median = others[len(others) // 2]
  check("far nodes stay", median < 1, f"median move of non-neighbours {median:.1f}")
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
    page.locator(".peers button").first.click()
  page.wait_for_timeout(1500)
  after = probe.nodes()
  check("no layout change on select", max_move(before, after) < 0.5, f"moved {max_move(before, after):.2f}")
  page.locator(".peers button").first.click()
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
  page.mouse.move(cx, cy)
  for _ in range(8):
    page.mouse.wheel(0, -400)
    page.wait_for_timeout(60)
  page.wait_for_timeout(400)
  nodes = probe.nodes()
  off = [k for k in nodes if not probe.on_screen(k, 60)]
  check("zoom pushed nodes off screen", off, "nothing off screen after zooming in")
  target = off[0]
  page.keyboard.press("Control+k")
  page.get_by_role("combobox", name="명령과 노드 검색").fill(nodes[target]["label"])
  page.keyboard.press("Enter")
  page.wait_for_timeout(900)
  check("selected node on screen", probe.on_screen(target, 30), f"{target} at {probe.nodes()[target]['sx']:.0f},{probe.nodes()[target]['sy']:.0f}")
  return f"panned to {target}"


def sc_home(page, vp):
  """However far the user wandered, the home button restores the first screen."""
  probe = open_app(page)
  start = focus_text(page)
  page.get_by_role("combobox", name="탐색 범위").select_option("ego")
  for i in range(3):
    page.locator(".peers button").nth(i).click()
    page.wait_for_timeout(300)
  page.get_by_role("combobox", name="레이아웃").select_option("circle")
  box = probe.canvas_box()
  page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
  for _ in range(6):
    page.mouse.wheel(0, -500)
  check("wandered", focus_text(page) != start)
  page.get_by_role("button", name="처음 화면").click()
  expect(page.get_by_test_id("focus")).to_have_text(start)
  expect(page.get_by_role("combobox", name="탐색 범위")).to_have_value("all")
  expect(page.get_by_role("combobox", name="레이아웃")).to_have_value("force")
  probe.settle()
  page.wait_for_timeout(500)
  frac = probe.uncovered_fraction()
  check("whole graph visible and uncovered after home", frac == 1, f"{frac:.0%} visible")
  expect(page.get_by_role("button", name="이전 노드")).to_be_disabled()
  # The keyboard shortcut does the same.
  page.locator(".peers button").first.click()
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
  page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
  for _ in range(6):
    page.mouse.wheel(0, -500)
  page.wait_for_timeout(300)
  for i in (0, 1, 2):
    page.locator(".peers button").nth(i).click()
    probe.settle()
    page.wait_for_timeout(450)
    frac = probe.uncovered_fraction()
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
  page.mouse.move(box["x"] + box["width"] * 0.3, box["y"] + box["height"] * 0.4)
  for _ in range(15):
    if probe.visible_fraction() < 0.7:
      break
    page.mouse.wheel(0, -500)
    page.wait_for_timeout(120)
  check("view is lost", probe.visible_fraction() < 1, f"{probe.visible_fraction():.0%} still visible")
  page.get_by_role("button", name="화면 맞춤").click()
  page.wait_for_timeout(700)
  frac = probe.uncovered_fraction()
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
    nodes = probe.settle(timeout=14)
    page.wait_for_timeout(500)
    frac = probe.uncovered_fraction()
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


SCENARIOS = {f.__name__[3:]: f for f in [sc_share_link, sc_ai_sign_in_gate, sc_pin_drift, sc_drag_does_not_shake, sc_select_keeps_layout,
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
      drag(page, x, y, dx, dy); page.wait_for_timeout(50)
      # In a dense cluster the drag may grab a node drawn on top of k: the one that was
      # really moved is the one now under the release point.
      box, nodes = probe.canvas_box(), probe.nodes()
      moved = min(nodes, key=lambda i: math.dist((box["x"] + nodes[i]["sx"], box["y"] + nodes[i]["sy"]), (x + dx, y + dy)))
      if nodes[moved]["pinned"]: pins[moved] = nodes[moved]
      return f"drag {moved}"
  def act_peer():
    b = page.locator(".peers button")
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
    box = probe.canvas_box(); page.mouse.move(box["x"] + rnd.random() * box["width"], box["y"] + 60 + rnd.random() * (box["height"] - 120))
    page.mouse.wheel(0, rnd.choice([-1, 1]) * rnd.randint(100, 600)); return "zoom"
  def act_pan():
    box = probe.canvas_box()
    x, y = box["x"] + 8, box["y"] + box["height"] - 8
    drag(page, x, y, rnd.randint(-100, 100), rnd.randint(-100, 100)); return "pan"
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
    if args.trace in nodes:
      t = nodes[args.trace]
      print(f"  {step:3d} {name:24s} {args.trace} x={t['x']:8.2f} y={t['y']:8.2f} pinned={t['pinned']} record={pins.get(args.trace, {}).get('x')}", flush=True)
    elif args.trace:
      print(f"  {step:3d} {name:24s} {args.trace} not shown", flush=True)
    ctx = f"step {step} ({' > '.join(log[-6:])})"
    check("finite positions", all(math.isfinite(n["x"]) and math.isfinite(n["y"]) for n in nodes.values()), ctx)
    focus = focus_text(page)
    check("focus shown", focus.strip(), ctx)
    if name in ("fit", "home"):
      probe.settle(timeout=12)
      page.wait_for_timeout(500)
      frac = probe.uncovered_fraction()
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
  launch = {"chromium": lambda: pw.chromium.launch(executable_path="/usr/bin/microsoft-edge", headless=True),
            "webkit": lambda: pw.webkit.launch(headless=True), "firefox": lambda: pw.firefox.launch(headless=True)}[engine_name]
  try:
    browser = launch()
  except Exception as e:
    # The build this Playwright expects may not be downloaded yet; a newer one often speaks the same protocol.
    exe = {"webkit": "pw_run.sh", "firefox": "firefox/firefox"}.get(engine_name)
    builds = sorted(Path.home().glob(f".cache/ms-playwright/{engine_name}-*/{exe}"), key=lambda q: int(q.parts[-2 if exe == "pw_run.sh" else -3].split("-")[1])) if exe else []
    if not builds:
      raise
    print(f"note: {engine_name}: {str(e).splitlines()[0][:120]}; using {builds[-1]}", flush=True)
    browser = getattr(pw, engine_name).launch(executable_path=str(builds[-1]), headless=True)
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
      ctx = browser.new_context(viewport={"width": w, "height": h}, has_touch=False)
      page = ctx.new_page()
      page.route(ANALYTICS, lambda r: r.abort())
      page.route("**/api/**", lambda r: r.fulfill(status=503, body="{}"))
      errors = []
      page.on("pageerror", lambda e: errors.append(str(e)))
      label = f"{engine_name}/{vp}/{name}"
      try:
        note = monkey(page, vp, args.monkey, args.seed + zlib.crc32(vp.encode()) % 1000) if fn is None else fn(page, vp)
        check("no page errors", not errors, "; ".join(errors[:3]))
        results.append(f"PASS {label}: {note}")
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
print(f"\n{len(results)} passed, {len(failures)} failed")
for f in failures:
  print(f)
sys.exit(1 if failures else 0)
