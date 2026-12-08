"""Run against a local build or a deployed dev Worker; paid inference is opt-in."""
import argparse, os, sys
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
import re
ANALYTICS = re.compile(r'^https://(static\.cloudflareinsights\.com|umami\.hwpark\.net)/')

ap = argparse.ArgumentParser()
ap.add_argument("url")
ap.add_argument("--ai", action="store_true")
ap.add_argument("--state", type=Path, help="Playwright storage state of a browser signed in to the site; --ai needs it, since AI questions are for signed-in accounts")
ap.add_argument("--shots", type=Path)
args = ap.parse_args()
if args.ai and not (args.state and args.state.is_file()):
  sys.exit("--ai needs --state FILE: the storage state of a browser signed in to the site")

def require_signed_in(page):
  """--state must still hold a live session (sessions last one hour); stop with a clear message if not."""
  account = page.evaluate("() => fetch('/api/cloud/status', {cache: 'no-store'}).then(r => r.json()).then(s => s.account)")
  if not account:
    sys.exit("--state is not signed in any more (sessions last one hour): sign in again and export a fresh state")


with sync_playwright() as p:
  browser = p.chromium.launch(headless=True, **({"executable_path": os.environ["BROWSER_PATH"]} if os.environ.get("BROWSER_PATH") else {}))
  for mobile in (False, True):
    signed = args.ai and not mobile
    context = browser.new_context(viewport={"width": 390 if mobile else 1440, "height": 850}, storage_state=str(args.state) if signed else None)
    page = context.new_page()
    page.route(ANALYTICS, lambda r: r.abort())  # keep QA runs out of the visit counts and POST checks
    errors, posts = [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("request", lambda r: posts.append((r.url, r.post_data)) if r.method == "POST" else None)
    page.goto(args.url, wait_until="networkidle", timeout=25000)
    if signed:
      require_signed_in(page)
    expect(page.get_by_test_id("focus")).to_have_text("Valjean")
    catalog = page.get_by_role("combobox",name="데이터셋 선택")
    expect(catalog).to_have_value("lesmis")
    expect(page.locator(".legend")).to_contain_text("77개 노드, 254개 엣지")
    # Every legend colour counts: Les Miserables nodes are split across computed communities.
    rgb = page.evaluate("[...document.querySelectorAll('.legend .swatch')].map(e=>[...getComputedStyle(e).backgroundColor.matchAll(/\\d+/g)].slice(0,3).map(Number))")
    assert len(rgb) == 6, rgb
    canvas = page.locator("canvas").first
    expect(canvas).to_be_visible()
    page.wait_for_function("""() => {const c=document.querySelector('canvas'); if(!c?.width) return false;
      const a=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
      let n=0; for(let i=0;i<a.length;i+=4) if(a[i+3]>180 && a[i+1]-a[i]>20 && ++n>50)return true; return false}""")
    assert page.evaluate("() => [...document.querySelectorAll('body *')].every(e=>{const r=e.getBoundingClientRect();if(!r.width||(r.left>=-1&&r.right<=innerWidth+1))return true;for(let a=e.parentElement;a&&a!==document.body;a=a.parentElement){if(getComputedStyle(a).overflowX!=='visible'){const q=a.getBoundingClientRect();return q.left>=-1&&q.right<=innerWidth+1}}return false})")
    # Count distinct foreground runs, rather than accepting one node at a canvas edge.
    page.wait_for_function("""(colors) => {const c=document.querySelector('canvas'), w=c.width,h=c.height;
      const d=c.getContext('2d').getImageData(0,0,w,h).data; let runs=0;
      for(let y=0;y<h;y+=3){let last=false;for(let x=0;x<w;x++){
        const i=4*(y*w+x), dot=d[i+3]>220 && colors.some(([R,G,B])=>d[i]===R && d[i+1]===G && d[i+2]===B);
        if(dot&&!last)runs++;last=dot;
      }}return runs>24}""", arg=rgb, timeout=2000)
    if args.shots:
      args.shots.mkdir(exist_ok=True, parents=True)
      page.screenshot(path=str(args.shots / ("mobile.png" if mobile else "desktop.png")))
    mode = page.get_by_role("combobox",name="레이아웃")
    if not mobile:
      # A palette jump must record the current view, so going back restores it.
      mode.select_option("circle")
      page.keyboard.press("Control+k")
      page.get_by_role("combobox",name="명령과 노드 검색").fill("Myriel")
      page.keyboard.press("Enter")
      expect(page.get_by_test_id("focus")).to_have_text("Myriel")
      mode.select_option("force")
      # Shortcuts follow the physical key, so they work while a Hangul IME is active.
      labels = page.get_by_role("button",name="노드 이름 표시")
      before = labels.get_attribute("aria-pressed")
      page.evaluate("window.dispatchEvent(new KeyboardEvent('keydown',{key:'ㅣ',code:'KeyL',bubbles:true}))")
      expect(labels).not_to_have_attribute("aria-pressed", before)
      page.evaluate("window.dispatchEvent(new KeyboardEvent('keydown',{key:'ㅣ',code:'KeyL',bubbles:true}))")
      expect(labels).to_have_attribute("aria-pressed", before)
      page.get_by_role("button",name="이전 노드").click()
      expect(page.get_by_test_id("focus")).to_have_text("Valjean")
      expect(mode).to_have_value("circle")
      mode.select_option("force")
    scope = page.get_by_role("combobox",name="탐색 범위")
    pin = page.get_by_role("button",name="선택 노드 핀 전환")
    clear = page.get_by_role("button",name="모든 핀 해제")
    freeze = page.get_by_role("button",name="배치 정지")
    pin.click()
    expect(clear).to_have_text("1")
    page.locator(".peers [data-peer]").first.click()
    expect(clear).to_have_text("1")
    scope.select_option("ego")
    page.get_by_role("button",name="이전 노드").click()
    expect(page.get_by_test_id("focus")).to_have_text("Valjean")
    expect(clear).to_have_text("1")
    freeze.click()
    expect(freeze).to_have_attribute("aria-pressed","true")
    clear.click()
    expect(clear).to_be_disabled()
    if not mobile:
      # A real pointer drag (not the toolbar) should pin the node it lands on.
      page.mouse.move(0,0)
      page.wait_for_timeout(500)
      pixel = canvas.evaluate("""(c,colors)=>{const w=c.width,h=c.height,d=c.getContext('2d').getImageData(0,0,w,h).data;
        const ok=(x,y)=>{const i=4*(y*w+x);return d[i+3]>230&&colors.some(([R,G,B])=>d[i]===R&&d[i+1]===G&&d[i+2]===B)};
        let best=0,out=null; for(let y=12;y<h-12;y++)for(let x=12;x<w-12;x++){if(!ok(x,y))continue;
          let r=1;while(r<=10&&ok(x-r,y)&&ok(x+r,y)&&ok(x,y-r)&&ok(x,y+r))r++;
          if(r>best){best=r;out=[x*c.clientWidth/w,y*c.clientHeight/h]}}
        return out}""", rgb)
      assert pixel, "no visible node to drag"
      box=canvas.bounding_box()
      x,y=box["x"]+pixel[0],box["y"]+pixel[1]
      page.mouse.move(x,y)
      page.wait_for_timeout(120)
      page.mouse.down()
      page.mouse.move(x+18,y+13,steps=12)
      page.mouse.up()
      expect(clear).to_have_text("1")
      clear.click()
    freeze.click()
    mode.select_option("circle")
    expect(freeze).to_be_disabled()
    page.get_by_role("button",name="화면 맞춤").click()
    page.get_by_role("button",name="노드 이름 표시").click()
    catalog.select_option("karate")
    expect(page.locator(".legend")).to_contain_text("34개 노드, 78개 엣지")
    catalog.select_option("davis")
    expect(page.locator(".legend")).to_contain_text("32개 노드, 89개 엣지")
    mode.select_option("columns")
    expect(mode).to_have_value("columns")
    expect(page.locator(".legend")).to_contain_text("Event")
    page.get_by_role("button", name="CSV 열기").click()
    dialog = page.get_by_role("dialog")
    files = ["id,label,type,region\n001,Alpha secret,Studio,서울\n002,Beta secret,Artist,Paris\n003,Isolated secret,Artist,Seoul",
             "source,target,relation\n001,002,collaborates\n001,002,produces"]
    for i, data in enumerate(files):
      dialog.locator('input[type="file"]').nth(i).set_input_files(
        {"name": f"sample{i}.csv", "mimeType":"text/csv", "buffer":data.encode()})
    dialog.get_by_role("switch").check()
    dialog.locator('button[type="submit"]').click()
    focus = page.get_by_test_id("focus")
    expect(focus).to_have_text("Alpha secret")
    page.locator(".peers").get_by_role("button", name="Beta secret", exact=True).click()
    expect(focus).to_have_text("Beta secret")
    page.get_by_role("button",name="이전 노드").click()
    expect(focus).to_have_text("Alpha secret")
    page.get_by_role("button",name="관계 표").click()
    expect(page.locator('tbody tr')).to_have_count(2)
    assert not posts, posts
    if args.ai and not mobile:
      q="이 노드에서 나가는 연결을 보여줘"
      page.get_by_role("textbox",name="AI 질문").fill(q)
      with page.expect_response(lambda r:r.url.endswith("/api/ask"),timeout=45000) as resp:
        page.get_by_role("button",name="질문 보내기").click()
      print("live planner:",resp.value.status,resp.value.json())
      assert resp.value.json()=={"op":"outgoing"}
      generation=resp.value.headers.get("x-netview-generation","")
      assert generation.startswith("gen-"), "missing upstream generation receipt"
      print("generation:",generation)
      expect(page.locator('article h4')).to_contain_text("이웃 1개 / 엣지 2개")
      expect(page.locator('article')).to_contain_text("#3")
      page.locator('article summary').click()
      expect(page.locator('article li')).to_have_count(2)
      expect(page.locator('article li').last).to_contain_text("produces")
      assert len(posts)==1 and all('secret' not in str(body) for _,body in posts)
    assert not errors, errors
    catalog.select_option("orbit")
    expect(page.get_by_test_id("focus")).to_have_text("Orbit Studio")
    catalog.select_option("local")
    expect(page.get_by_test_id("focus")).to_have_text("Alpha secret")
    print("mobile" if mobile else "desktop","PASS")
    page.close()
  browser.close()
