"""Time a synthetic 1k/5k import and reject oversize input without network writes."""
import sys
from time import perf_counter
from playwright.sync_api import sync_playwright, expect
import re
ANALYTICS = re.compile(r'^https://(static\.cloudflareinsights\.com|umami\.hwpark\.net)/')

with sync_playwright() as pw:
  browser=pw.chromium.launch(executable_path='/usr/bin/microsoft-edge',headless=True)
  page=browser.new_page(viewport={'width':1440,'height':900})
  page.route(ANALYTICS, lambda r: r.abort())  # keep QA runs out of the visit counts and POST checks
  sends=[]
  page.on('request',lambda r:sends.append((r.method,r.url)) if r.method not in ('GET','HEAD','OPTIONS') else None)
  page.goto(sys.argv[1],wait_until='networkidle')
  def file(label, data):
    return {'name':label+'.csv','mimeType':'text/csv','buffer':data.encode()}
  ns='id,label\n'+'\n'.join(f'n{i},Node {i}' for i in range(1000))
  es='source,target\n'+'\n'.join(f'n{i},n{(i+j)%1000}' for i in range(1000) for j in range(1,6))
  page.get_by_role('button',name='CSV 열기').click()
  dialog=page.get_by_role('dialog')
  nodes,edges=dialog.locator('input[type=file]').all()
  start=perf_counter()
  nodes.set_input_files(file('nodes',ns))
  edges.set_input_files(file('edges',es))
  dialog.locator('button[type=submit]').click()
  expect(page.get_by_test_id('focus')).to_have_text('Node 0')
  page.locator('.peers').get_by_role('button',name='Node 1',exact=True).click()
  expect(page.get_by_test_id('focus')).to_have_text('Node 1')
  elapsed=perf_counter()-start
  assert elapsed<3, f'import to first navigation: {elapsed:.2f}s'
  page.get_by_role('button',name='CSV 열기').click()
  edges=dialog.locator('input[type=file]').nth(1)
  edges.set_input_files(file('oversize','source,target\n'+'a,b\n'*50000))
  expect(dialog.get_by_role('alert')).to_be_visible()
  expect(dialog.locator('button[type=submit]')).to_be_disabled()
  dialog.locator('button[type=button]').last.click()
  expect(page.get_by_test_id('focus')).to_have_text('Node 1')
  assert not sends, sends
  print(f'1,000 nodes / 5,000 edges to first navigation: {elapsed:.2f}s; 50,000-edge file rejected; no writes')
  browser.close()
