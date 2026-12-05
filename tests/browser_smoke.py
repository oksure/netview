"""Run against a local build or a deployed dev Worker; paid inference is opt-in."""
import argparse
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ap = argparse.ArgumentParser()
ap.add_argument("url")
ap.add_argument("--ai", action="store_true")
ap.add_argument("--shots", type=Path)
args = ap.parse_args()
with sync_playwright() as p:
  browser = p.chromium.launch(executable_path="/usr/bin/microsoft-edge", headless=True)
  for mobile in (False, True):
    page = browser.new_page(viewport={"width": 390 if mobile else 1440, "height": 850})
    errors, posts = [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("request", lambda r: posts.append((r.url, r.post_data)) if r.method == "POST" else None)
    page.goto(args.url, wait_until="networkidle", timeout=25000)
    expect(page.get_by_test_id("focus")).to_have_text("Orbit Studio")
    canvas = page.locator("canvas").first
    expect(canvas).to_be_visible()
    page.wait_for_function("""() => {const c=document.querySelector('canvas'); if(!c?.width) return false;
      const a=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
      let n=0; for(let i=0;i<a.length;i+=4) if(a[i+3]>180 && a[i+1]-a[i]>20 && ++n>50)return true; return false}""")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    if args.shots:
      args.shots.mkdir(exist_ok=True, parents=True)
      page.screenshot(path=str(args.shots / ("mobile.png" if mobile else "desktop.png")))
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
    page.locator(".peers").get_by_role("button", name="Beta secret").click()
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
      expect(page.locator('article h4')).to_contain_text("이웃 1개 / 엣지 2개")
      expect(page.locator('article')).to_contain_text("#3")
      page.locator('article summary').click()
      expect(page.locator('article li')).to_have_count(2)
      expect(page.locator('article li').last).to_contain_text("produces")
      assert len(posts)==1 and all('secret' not in str(body) for _,body in posts)
    assert not errors, errors
    print("mobile" if mobile else "desktop","PASS")
    page.close()
  browser.close()
