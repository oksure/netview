"""Exercise file replay across browser contexts. --ai uses one live inference; without it a fixed
plan stands in for the model, so the saved answer and its offline recompute are still covered."""
import argparse
import sys
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import expect, sync_playwright
import re
ANALYTICS = re.compile(r'^https://(static\.cloudflareinsights\.com|umami\.hwpark\.net)/')

parser = argparse.ArgumentParser()
parser.add_argument('url')
parser.add_argument('--ai', action='store_true')
parser.add_argument('--state', type=Path, help='Playwright storage state of a browser signed in to the site; --ai needs it, since AI questions are for signed-in accounts')
args = parser.parse_args()
if args.ai and not (args.state and args.state.is_file()):
  sys.exit('--ai needs --state FILE: the storage state of a browser signed in to the site')

base = args.url.rstrip('/')
PLAN = {'op':'incoming','yearFilter':{'target':'peer','operator':'gte','year':2020}}
def require_signed_in(page):
  """--state must still hold a live session (sessions last one hour); stop with a clear message if not."""
  account = page.evaluate("() => fetch('/api/cloud/status', {cache: 'no-store'}).then(r => r.json()).then(s => s.account)")
  if not account:
    sys.exit("--state is not signed in any more (sessions last one hour): sign in again and export a fresh state")


with sync_playwright() as pw, TemporaryDirectory() as tmp:
  browser = pw.chromium.launch(executable_path='/usr/bin/microsoft-edge', headless=True)
  context = browser.new_context(viewport={'width':1440, 'height':900}, storage_state=str(args.state) if args.ai else None)
  page = context.new_page()
  page.route(ANALYTICS, lambda r: r.abort())  # keep QA runs out of the visit counts and POST checks
  failures, posts = [], []
  page.on('pageerror', lambda e: failures.append(str(e)))
  page.on('request', lambda r: posts.append((r.url,r.post_data)) if r.method=='POST' else None)
  if not args.ai:
    # No model and no account: the cloud module reads as off, and /api/ask answers with the plan
    # the live model returns for this question. The page still computes the answer and evidence.
    page.route(base+'/api/cloud/status', lambda r: r.fulfill(json={'enabled':False}))
    page.route(base+'/api/ask', lambda r: r.fulfill(json=PLAN, headers={'Cache-Control':'no-store'}))
  page.goto(base+'/#sample=citations&node=p17&scope=ego', wait_until='networkidle')
  if args.ai:
    require_signed_in(page)
  focus = page.get_by_test_id('focus')
  expect(focus).to_have_text('Flow foundations')
  page.get_by_role('button',name='이웃 펼치기: A graph methods survey').click()
  expect(focus).to_have_text('Flow foundations')
  expect(page.get_by_role('button',name='이웃 펼치기: A graph methods survey')).to_have_attribute('aria-pressed','true')
  page.get_by_role('button',name='선택 노드 핀 전환').click()
  expect(page.get_by_role('button',name='모든 핀 해제')).to_have_text('1')
  question='이 논문을 인용한 논문 중 2020년 이후 것은?'
  page.get_by_role('textbox',name='AI 질문').fill(question)
  with page.expect_response(lambda r:r.url.endswith('/api/ask'),timeout=45000) as result:
    page.get_by_role('button',name='질문 보내기').click()
  actual=result.value.json()
  if args.ai:
    print('production year-filter plan:', actual)
    assert result.value.headers.get('x-netview-generation','').startswith('gen-')
  assert actual==PLAN, actual
  expect(page.locator('article')).to_contain_text('Mapping supplier ties')
  expect(page.locator('article')).to_contain_text('#4')
  page.get_by_role('checkbox',name='AI 허용').uncheck()
  assert [u for u,_ in posts]==[base+'/api/ask'], posts
  page.get_by_role('button',name='세션 및 내보내기').click()
  page.get_by_role('button',name='현재 세션 저장').click()
  expect(page.locator('.sessionStatus')).to_contain_text('저장했습니다')
  def download(label,name):
    with page.expect_download(timeout=8000) as event:
      page.get_by_role('button',name=label,exact=True).click()
    path=Path(tmp,name)
    event.value.save_as(path)
    return path
  replay=download('리플레이 JSON','saved.json')
  saved=json.loads(replay.read_text())
  assert saved['view']['path'][-1]=='p17'
  assert 'p19' in saved['view']['expanded'] and saved['sourceKey']=='citations'
  assert saved['view']['aiAllowed'] is False and saved['view']['layout']['camera']['k']>0
  assert any(n['id']=='p17' and n['pinned'] for n in saved['view']['layout']['nodes'])
  answers=dict(saved['view']['answers'])
  assert answers['p17']['q']==question and answers['p17']['plan']==PLAN, answers
  assert 'Mapping supplier ties' in answers['p17']['body'] and answers['p17']['rowIds'], answers['p17']
  camera=saved['view']['layout']['camera']
  png=download('현재 화면 PNG','graph.png')
  assert png.read_bytes()[:8]==b'\x89PNG\r\n\x1a\n'
  # SessionMenu must pass the theme background, so the export is never a transparent PNG.
  bg=page.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim()")
  from PIL import Image
  with Image.open(png) as im:
    corner=im.convert('RGBA').getpixel((1,1))
  # The CSS minifier may shorten #ffffff to #fff; compare full six-digit forms.
  full=bg.lower() if len(bg)!=4 else '#'+''.join(c*2 for c in bg[1:].lower())
  assert corner[3]==255 and '#%02x%02x%02x'%corner[:3]==full, (corner,bg)
  assert 'p17' in download('엣지 CSV','edges.csv').read_text()
  page.reload(wait_until='networkidle')
  page.get_by_role('button',name='세션 및 내보내기').click()
  page.get_by_role('button',name='저장된 세션 열기').click()
  expect(page.get_by_role('button',name='모든 핀 해제')).to_have_text('1')
  expect(page.locator('article')).to_contain_text('Mapping supplier ties')
  phone=browser.new_page(viewport={'width':390,'height':844})
  phone.route(ANALYTICS, lambda r: r.abort())
  phone.on('pageerror', lambda e: failures.append(str(e)))
  phone.on('request',lambda r: posts.append((r.url,r.post_data)) if r.method=='POST' else None)
  phone.goto(base,wait_until='networkidle')
  phone.get_by_role('button',name='세션 및 내보내기').click()
  phone.get_by_label('리플레이 JSON 파일').set_input_files(replay)
  expect(phone.get_by_test_id('focus')).to_have_text('Flow foundations')
  expect(phone.get_by_role('button',name='모든 핀 해제')).to_have_text('1')
  expect(phone.get_by_role('checkbox',name='AI 허용')).not_to_be_checked()
  expect(phone.get_by_role('button',name='이웃 펼치기: A graph methods survey')).to_have_attribute('aria-pressed','true')
  # The saved camera comes back as it was on the desktop, not a fresh fit to the phone screen.
  # Wait for the saved camera itself, not just for an idle probe that may predate the restore.
  phone.wait_for_function("""(c) => { const g=window.__netviewGraph; const r=g?.camera();
    return r && !g.animating() && Math.abs(r.k-c.k)<1e-6*c.k && Math.abs(r.x-c.x)<0.5 && Math.abs(r.y-c.y)<0.5; }""", arg=camera, timeout=10000)
  restored=phone.evaluate("() => window.__netviewGraph.camera()")
  assert abs(restored['k']-camera['k'])<1e-6*camera['k'] and abs(restored['x']-camera['x'])<0.5 and abs(restored['y']-camera['y'])<0.5, (restored,camera)
  # The saved question and answer come back without any request, and recompute stays offline.
  expect(phone.locator('article')).to_contain_text(question)
  expect(phone.locator('article')).to_contain_text('Mapping supplier ties')
  phone.get_by_role('button',name='AI 없이 다시 계산').click()
  expect(phone.get_by_role('status')).to_contain_text('같은 데이터와 조건으로 다시 계산했습니다.')
  expect(phone.locator('article')).to_contain_text('Mapping supplier ties')
  expect(phone.locator('article')).to_contain_text('#4')
  phone.get_by_role('combobox',name='데이터셋 선택').select_option('supply')
  phone.get_by_role('button',name='두 기업 비교').click()
  phone.get_by_role('button',name='2단계 이내').click()
  expect(phone.locator('.compare-view')).to_contain_text('Forge Metals')
  assert phone.evaluate("() => [...document.querySelectorAll('body *')].every(e=>{const r=e.getBoundingClientRect();if(!r.width||(r.left>=-1&&r.right<=innerWidth+1))return true;for(let a=e.parentElement;a&&a!==document.body;a=a.parentElement){if(getComputedStyle(a).overflowX!=='visible'){const q=a.getBoundingClientRect();return q.left>=-1&&q.right<=innerWidth+1}}return false})")
  phone.get_by_role('combobox',name='데이터셋 선택').select_option('model')
  phone.get_by_role('button',name='모델 비교').click()
  expect(phone.get_by_role('heading',name='GCN 링크 예측',exact=True)).to_be_visible()
  expect(phone.locator('.model-status')).to_contain_text('후보 쌍')
  expect(phone.locator('.model-predictions tbody tr').first).to_be_visible()
  assert phone.evaluate("() => [...document.querySelectorAll('body *')].every(e=>{const r=e.getBoundingClientRect();if(!r.width||(r.left>=-1&&r.right<=innerWidth+1))return true;for(let a=e.parentElement;a&&a!==document.body;a=a.parentElement){if(getComputedStyle(a).overflowX!=='visible'){const q=a.getBoundingClientRect();return q.left>=-1&&q.right<=innerWidth+1}}return false})")
  assert len(posts)==1 and not failures, (posts,failures)
  print('sample link, expansion, answered question, session, PNG/CSV, independent mobile replay with camera and offline recompute, and comparison PASS')
  browser.close()
