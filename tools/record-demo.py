"""Record an opt-in walkthrough of public teaching data. With --state, one real AI question."""
import argparse
import re
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright, expect
ANALYTICS = re.compile(r'^https://(static\.cloudflareinsights\.com|umami\.hwpark\.net)/')

parser = argparse.ArgumentParser()
parser.add_argument("url")
parser.add_argument("output", type=Path)
parser.add_argument("--state", type=Path, help="Playwright storage state of a browser signed in to the site; without it the AI question is left out, since AI questions are for signed-in accounts")
args = parser.parse_args()
if args.output.exists():
  parser.error("Choose a new output path.")
if args.state and not args.state.is_file():
  parser.error("--state must name an existing storage state file.")
with TemporaryDirectory() as temp, sync_playwright() as pw:
  browser = pw.chromium.launch(executable_path="/usr/bin/microsoft-edge", headless=True)
  context = browser.new_context(viewport={"width":1440,"height":900},
      record_video_dir=temp,record_video_size={"width":1440,"height":900},
      storage_state=str(args.state) if args.state else None)
  page = context.new_page()
  page.route(ANALYTICS, lambda r: r.abort())  # keep recordings out of the visit counts
  def caption(text):
    page.evaluate("""s=>{let e=document.getElementById('walkthrough-caption');if(!e){
      e=document.createElement('aside');e.id='walkthrough-caption';
      e.style.cssText='position:fixed;bottom:18px;left:50%;transform:translateX(-50%);z-index:10000;width:max-content;max-width:80vw;padding:7px 15px;background:#142c27;color:white;pointer-events:none;font:16px/1.45 system-ui;';
      document.body.append(e)}e.textContent=s}""",text)
  page.goto(args.url,wait_until="networkidle")
  signed = bool(args.state)
  if signed and not page.evaluate("() => fetch('/api/cloud/status', {cache: 'no-store'}).then(r => r.json()).then(s => s.account)"):
    sys.exit("--state is not signed in any more (sessions last one hour): sign in again and export a fresh state")
  caption("1. 인물 하나를 선택해 레미제라블의 연결을 따라갑니다.")
  page.wait_for_timeout(3000)
  page.get_by_role("combobox",name="탐색 범위").select_option("ego")
  page.wait_for_timeout(1500)
  page.locator(".peers button").first.click()
  page.wait_for_timeout(2200)
  page.get_by_role("button",name="이전 노드").click()
  page.get_by_role("combobox",name="데이터셋 선택").select_option("citations")
  if signed:
    caption("2. 인용망 예제에서 연도를 지정해 질문합니다.")
    q="이 논문을 인용한 논문 중 2020년 이후 것은?"
    page.get_by_role("textbox",name="AI 질문").fill(q)
    page.wait_for_timeout(2800)
    page.get_by_role("button",name="질문 보내기").click()
    expect(page.locator("article")).to_contain_text("Mapping supplier ties",timeout=45000)
    if page.locator("article summary").count():
      page.locator("article summary").click()
    caption("논문 1편. 답을 만든 인용 관계와 원자료 행을 확인합니다.")
    page.wait_for_timeout(4000)
  else:
    caption("2. 인용망 예제로 옮겨 갑니다.")
    page.wait_for_timeout(2800)
  page.get_by_role("button",name="세션 및 내보내기").click()
  caption("3. 저장·내보내기는 내 기기에서 이루어집니다.")
  page.get_by_role("button",name="현재 세션 저장").click()
  expect(page.locator(".sessionStatus")).to_contain_text("저장했습니다")
  page.wait_for_timeout(2800)
  page.get_by_role("button",name="세션 메뉴 닫기").click()
  page.get_by_role("combobox",name="데이터셋 선택").select_option("supply")
  page.get_by_role("button",name="두 기업 비교").click()
  caption("4. 합성 공급망에서 두 기업의 직접 공급처와 공통 공급처를 구분합니다.")
  page.wait_for_timeout(3000)
  page.get_by_role("button",name="2단계 이내").click()
  caption("두 단계까지 넓히면 간접 경로로 이어진 Forge Metals가 나타납니다.")
  expect(page.locator(".compare-view")).to_contain_text("Forge Metals")
  page.wait_for_timeout(3500)
  page.get_by_role("button",name="세션 및 내보내기").click()
  page.get_by_role("button",name="저장된 세션 열기").click()
  if signed:
    expect(page.locator("article")).to_contain_text("Mapping supplier ties")
    page.get_by_role("button",name="AI 없이 다시 계산").click()
    caption("5. 원래 질문과 근거가 돌아왔습니다. 모델 호출 없이 다시 계산합니다.")
  else:
    expect(page.get_by_role("combobox",name="데이터셋 선택")).to_have_value("citations")
    caption("5. 저장한 세션이 그대로 돌아왔습니다.")
  page.wait_for_timeout(3200)
  video=page.video
  context.close()
  browser.close()
  subprocess.run(["ffmpeg","-nostdin","-v","error","-i",str(video.path()),"-c:v","libx264",
    "-crf","24","-pix_fmt","yuv420p","-movflags","+faststart",str(args.output)],check=True)
