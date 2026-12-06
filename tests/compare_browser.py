"""Isolated Compare harness: in-memory Vite build, loopback only, no App edits.

Run: netless python3 tests/compare_browser.py [--shots /absolute/path]
Requires the same Python Playwright + Edge setup as browser_smoke.py.
"""
import argparse
import json
from pathlib import Path
import select
import subprocess
from playwright.sync_api import sync_playwright, expect

HARNESS = r"""
import {build} from 'vite';
import http from 'node:http';
const entry = 'virtual:compare-test';
const source = `
  import React, {useState} from 'react';
  import {createRoot} from 'react-dom/client';
  import Compare from ${JSON.stringify(process.cwd() + '/src/Compare.jsx')};
  import {supply, citations} from ${JSON.stringify(process.cwd() + '/src/datasets/synthetic.js')};
  import ${JSON.stringify(process.cwd() + '/src/tokens.css')};
  import ${JSON.stringify(process.cwd() + '/src/style.css')};
  const fixtures = {supply, citations, undirected: {...supply, directed:false}, empty: {...supply, nodes:[], edges:[]}};
  function Harness() {
    const [key, choose] = useState('supply'), [selected, select] = useState('');
    return <><div style={{padding:8,display:'flex',flexWrap:'wrap',gap:12}}>
      {Object.keys(fixtures).map(key=><button key={key} onClick={()=>choose(key)}>{key} fixture</button>)}
      <output data-testid="selected">{selected}</output>
    </div><Compare g={fixtures[key]} onSelect={select}/></>;
  }
  createRoot(document.getElementById('root')).render(<Harness/>);
`;
const result = await build({
  configFile:false, logLevel:'silent', esbuild:{jsx:'automatic'},
  plugins:[{name:'compare-test',resolveId:id=>id===entry?'\0'+entry:null,
    load:id=>id==='\0'+entry?source:null,transform:(code,id)=>id==='\0'+entry?
      import('vite').then(({transformWithEsbuild})=>transformWithEsbuild(code,'compare-test.jsx',{jsx:'automatic',loader:'jsx'})):null}],
  build:{write:false, minify:false, cssCodeSplit:false, rollupOptions:{input:entry}}
});
const output = Array.isArray(result) ? result[0].output : result.output;
const js = output.find(asset=>asset.type==='chunk').code;
const css = output.filter(asset=>asset.type==='asset'&&asset.fileName.endsWith('.css')).map(asset=>asset.source).join('\n');
// Serve emitted fonts so overflow checks measure the shipped typefaces, not system fallbacks.
const assets = new Map(output.filter(asset=>asset.type==='asset'&&!asset.fileName.endsWith('.css')).map(asset=>['/'+asset.fileName,asset.source]));
const server = http.createServer((req,res)=>{
  if(req.url==='/bundle.js'){res.setHeader('Content-Type','application/javascript');res.end(js);}
  else if(req.url==='/bundle.css'){res.setHeader('Content-Type','text/css');res.end(css);}
  else if(assets.has(req.url)){res.setHeader('Content-Type',req.url.endsWith('.woff2')?'font/woff2':'application/octet-stream');res.end(assets.get(req.url));}
  else if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/bundle.css"><div id="root"></div><script type="module" src="/bundle.js"></script>');}
  else {res.statusCode=404;res.end();}
});
server.listen(0,'127.0.0.1',()=>console.log(JSON.stringify({url:'http://127.0.0.1:'+server.address().port+'/'})));
"""


def check_width(page):
  assert page.evaluate("() => [...document.querySelectorAll('body *')].every(e=>{const r=e.getBoundingClientRect();if(!r.width||(r.left>=-1&&r.right<=innerWidth+1))return true;for(let a=e.parentElement;a&&a!==document.body;a=a.parentElement){if(getComputedStyle(a).overflowX!=='visible'){const q=a.getBoundingClientRect();return q.left>=-1&&q.right<=innerWidth+1}}return false})"), "page overflow"
  assert page.locator('.compare-view').evaluate("e=>e.scrollWidth<=e.clientWidth"), "view overflow"
  assert page.locator('.compare-node').evaluate_all("es=>es.every(e=>e.scrollWidth<=e.clientWidth)"), "node overflow"
  controls = page.locator('.compare-controls').evaluate("""e=>[...e.children].map(x=>{
    const r=x.getBoundingClientRect();return {x:r.x,y:r.y,r:r.right,b:r.bottom}})""")
  for i, a in enumerate(controls):
    for b in controls[i + 1:]:
      assert not (a['x'] < b['r'] and b['x'] < a['r'] and a['y'] < b['b'] and b['y'] < a['b']), "controls overlap"


def run(page, url, width, shots):
  errors = []
  page.on('pageerror', lambda error: errors.append(str(error)))
  page.goto(url, wait_until='networkidle')
  # The harness must serve the shipped fonts; otherwise overflow checks measure fallbacks.
  assert page.evaluate("""async () => { await document.fonts.load('600 16px "Pretendard Variable"', '가A');
    return [...document.fonts].some(f => f.family.includes('Pretendard') && f.status === 'loaded') }"""), 'Pretendard not served'
  # The harness must render with the real design tokens, not unresolved var() fallbacks.
  assert page.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()"), 'design tokens not loaded'
  status = page.locator('.compare-status')
  expect(status).to_have_text('A만 1, 공통 1, B만 1, 3개 노드')
  expect(page.locator('.compare-synthetic')).to_be_visible()
  expect(page.get_by_role('combobox', name='노드 A')).to_have_value('atlas')
  expect(page.get_by_role('combobox', name='노드 B')).to_have_value('beacon')
  expect(page.locator('.compare-common .compare-node-heading')).to_contain_text('Delta Chips')
  page.get_by_role('button', name='2단계 이내', exact=True).click()
  expect(status).to_have_text('A만 2, 공통 3, B만 2, 7개 노드')
  forge = page.locator('.compare-common .compare-node').filter(has=page.get_by_role('button', name='Forge Metals', exact=True))
  forge.locator('summary').click()
  expect(forge.locator('.compare-evidence')).to_have_count(2)
  expect(forge.locator('.compare-records').first).to_contain_text('엣지 #6 Forge Metals → Cobalt Cells')
  expect(forge.locator('.compare-records').first).to_contain_text('엣지 #2 Cobalt Cells → Atlas Mobility')
  expect(forge.locator('.compare-records').nth(1)).to_contain_text('엣지 #7 Forge Metals → Echo Displays')
  expect(forge.locator('.compare-records').nth(1)).to_contain_text('synthetic-supply-v1 / S4')
  forge.locator('.compare-node-heading button').click()
  expect(page.get_by_test_id('selected')).to_have_text('forge')
  check_width(page)
  if shots:
    shots.mkdir(exist_ok=True, parents=True)
    page.screenshot(path=str(shots / f'compare-{width}.png'), full_page=True)
  # Exercise a narrow workspace even when the browser itself is wide.
  page.locator('.compare-view').evaluate('(e,width)=>e.style.width=width+"px"', min(340, width - 28))
  check_width(page)
  assert page.locator('.compare-lanes').evaluate("e=>getComputedStyle(e).gridTemplateColumns.split(' ').length") == 1
  page.locator('.compare-view').evaluate("e=>e.style.width=''")
  page.get_by_role('combobox', name='비교 방향').select_option('downstream')
  expect(status).to_have_text('A만 1, 공통 2, B만 1, 4개 노드')
  page.get_by_role('button', name='1단계', exact=True).click()
  expect(status).to_have_text('A만 1, 공통 1, B만 1, 3개 노드')
  page.get_by_role('combobox', name='노드 A').select_option('delta')
  expect(status).to_have_text('A만 1, 공통 0, B만 2, 3개 노드')
  page.get_by_role('button', name='A와 B 바꾸기', exact=True).click()
  expect(page.get_by_role('combobox', name='노드 A')).to_have_value('beacon')
  expect(page.get_by_role('combobox', name='노드 B')).to_have_value('delta')
  page.get_by_role('button', name='citations fixture', exact=True).click()
  expect(page.get_by_role('combobox', name='노드 A')).to_have_value('p17')
  expect(page.get_by_role('combobox', name='노드 B')).to_have_value('p18')
  expect(page.get_by_role('combobox', name='비교 방향')).to_have_value('upstream')
  expect(status).to_have_text('A만 1, 공통 1, B만 1, 3개 노드')
  page.get_by_role('button', name='undirected fixture', exact=True).click()
  expect(page.get_by_role('combobox', name='비교 방향')).to_be_disabled()
  expect(page.get_by_role('combobox', name='비교 방향')).to_have_value('undirected')
  page.get_by_role('button', name='empty fixture', exact=True).click()
  expect(page.locator('.compare-view').get_by_role('status')).to_contain_text('두 개 이상')
  assert not errors, errors


ap = argparse.ArgumentParser()
ap.add_argument('--shots', type=Path)
args = ap.parse_args()
root = Path(__file__).resolve().parents[1]
server = subprocess.Popen(['node', '--input-type=module', '-e', HARNESS], cwd=root,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
  assert select.select([server.stdout], [], [], 45)[0], 'harness startup timed out'
  line = server.stdout.readline()
  assert line, server.stderr.read()
  url = json.loads(line)['url']
  with sync_playwright() as p:
    browser = p.chromium.launch(executable_path='/usr/bin/microsoft-edge', headless=True)
    try:
      for width in [1440, 900, 390, 320]:
        page = browser.new_page(viewport={'width': width, 'height': 900})
        try:
          run(page, url, width, args.shots)
          print(f'PASS Compare controls, evidence, callback, reset and overflow: {width}px')
        finally:
          page.close()
    finally:
      browser.close()
finally:
  server.terminate()
  try:
    server.communicate(timeout=5)
  except subprocess.TimeoutExpired:
    server.kill()
    server.communicate()
