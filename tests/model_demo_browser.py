"""In-memory ModelDemo build and loopback UI test; no App changes or external calls.

Run: netless python3 tests/model_demo_browser.py
"""
import json
from pathlib import Path
import select
import subprocess
from playwright.sync_api import sync_playwright, expect

HARNESS = r"""
import {build,transformWithEsbuild} from 'vite';
import tailwindcss from '@tailwindcss/vite';
import http from 'node:http';
const entry='virtual:model-test';
const source=`
  import React,{useState} from 'react';
  import {createRoot} from 'react-dom/client';
  import ModelDemo from ${JSON.stringify(process.cwd()+'/src/ModelDemo.jsx')};
  import graph,{run} from ${JSON.stringify(process.cwd()+'/src/datasets/model-example.js')};
  import ${JSON.stringify(process.cwd()+'/src/index.css')};
  window.fixture={graph,run};
  function Harness(){
    const [other,setOther]=useState(false),[selected,setSelected]=useState('');
    return <><div style={{padding:8,display:'flex',gap:12}}><button onClick={()=>setOther(v=>!v)}>Other graph</button><output data-testid="selected">{selected}</output></div>
      <ModelDemo g={other?{...graph,edges:graph.edges.slice(1)}:graph} onSelect={setSelected}/></>;
  }
  createRoot(document.getElementById('root')).render(<Harness/>);
`;
const result=await build({configFile:false,logLevel:'silent',esbuild:{jsx:'automatic'},
  plugins:[tailwindcss(),{name:'model-test',resolveId:id=>id===entry?'\0'+entry:null,
    load:id=>id==='\0'+entry?source:null,
    transform:(code,id)=>id==='\0'+entry?transformWithEsbuild(code,'model-test.jsx',{jsx:'automatic',loader:'jsx'}):null}],
  build:{write:false,minify:false,cssCodeSplit:false,rollupOptions:{input:entry}}});
const output=Array.isArray(result)?result[0].output:result.output;
const js=output.find(asset=>asset.type==='chunk').code;
const css=output.filter(asset=>asset.type==='asset'&&asset.fileName.endsWith('.css')).map(asset=>asset.source).join('\n');
// Serve emitted fonts so overflow checks measure the shipped typefaces, not system fallbacks.
const assets=new Map(output.filter(asset=>asset.type==='asset'&&!asset.fileName.endsWith('.css')).map(asset=>['/'+asset.fileName,asset.source]));
const server=http.createServer((req,res)=>{
  if(req.url==='/bundle.js'){res.setHeader('Content-Type','application/javascript');res.end(js);}
  else if(req.url==='/bundle.css'){res.setHeader('Content-Type','text/css');res.end(css);}
  else if(assets.has(req.url)){res.setHeader('Content-Type',req.url.endsWith('.woff2')?'font/woff2':'application/octet-stream');res.end(assets.get(req.url));}
  else if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/bundle.css"><div id="root"></div><script type="module" src="/bundle.js"></script>');}
  else{res.statusCode=404;res.end();}
});
server.listen(0,'127.0.0.1',()=>console.log(JSON.stringify({url:'http://127.0.0.1:'+server.address().port+'/'})));
"""


def check_width(page):
  assert page.evaluate("() => [...document.querySelectorAll('body *')].every(e=>{const r=e.getBoundingClientRect();if(!r.width||(r.left>=-1&&r.right<=innerWidth+1))return true;for(let a=e.parentElement;a&&a!==document.body;a=a.parentElement){if(getComputedStyle(a).overflowX!=='visible'){const q=a.getBoundingClientRect();return q.left>=-1&&q.right<=innerWidth+1}}return false})"), 'page overflow'
  assert page.locator('.model-demo').evaluate('e=>e.scrollWidth<=e.clientWidth'), 'view overflow'
  controls = page.locator('.model-controls').evaluate("""e=>[...e.children].map(x=>{
    const r=x.getBoundingClientRect();return {x:r.x,y:r.y,r:r.right,b:r.bottom}})""")
  for i, a in enumerate(controls):
    for b in controls[i + 1:]:
      assert not (a['x'] < b['r'] and b['x'] < a['r'] and a['y'] < b['b'] and b['y'] < a['b']), 'overlapping controls'


def run(page, url, width):
  errors = []
  page.on('pageerror', lambda error: errors.append(str(error)))
  page.goto(url, wait_until='networkidle')
  # The harness must serve the shipped fonts; otherwise overflow checks measure fallbacks.
  assert page.evaluate("""async () => { await document.fonts.load('600 16px "Pretendard Variable"', '가A');
    return [...document.fonts].some(f => f.family.includes('Pretendard') && f.status === 'loaded') }"""), 'Pretendard not served'
  # The harness must render with the real design tokens, not unresolved var() fallbacks.
  assert page.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()"), 'design tokens not loaded'
  expect(page.locator('.model-status')).to_contain_text('후보 쌍 158개, 40개 표시')
  expect(page.locator('.model-disclosure')).to_contain_text('원점수는 확률이 아닙니다')
  expect(page.locator('.model-metrics tbody tr')).to_have_count(2)
  expect(page.locator('.model-metrics')).to_contain_text('0.7779')
  page.get_by_role('button', name='40개 더 보기').click()
  expect(page.locator('.model-status')).to_contain_text('80개 표시')
  page.get_by_role('combobox', name='예측 끝점').select_option('n01')
  count = page.evaluate("fixture.run.evaluation_pairs.filter(p=>[p.source,p.target].includes('n01')).length")
  expect(page.locator('.model-predictions tbody tr')).to_have_count(count)
  page.get_by_role('combobox', name='평가 레이블 필터').select_option('1')
  # all() passes on zero rows, so pin the row count to the fixture first.
  positives = page.evaluate("fixture.run.evaluation_pairs.filter(p=>[p.source,p.target].includes('n01')&&p.evaluation_label===1).length")
  assert positives > 0
  expect(page.locator('.model-predictions tbody tr')).to_have_count(min(positives, 40))
  labels = page.locator('.model-eval').all_text_contents()
  assert len(labels) == min(positives, 40) and all('합성 양성' in text for text in labels), labels
  page.get_by_role('combobox', name='점수 정렬').select_option('score_1layer')
  page.get_by_role('combobox', name='예측 끝점').select_option('')
  page.get_by_role('combobox', name='평가 레이블 필터').select_option('all')
  expect(page.locator('.model-predictions tbody tr')).to_have_count(40)
  shown = [float(t) for t in page.locator('.model-predictions tbody tr td:nth-child(2) .model-score > span:last-child').all_text_contents()]
  top = page.evaluate("Math.max(...fixture.run.evaluation_pairs.map(p=>p.score_1layer))")
  assert len(shown) == 40 and shown == sorted(shown, reverse=True), shown
  assert abs(shown[0] - top) <= abs(top) * 1e-3, (shown[0], top)
  first = page.locator('.model-pair button').first
  name = first.inner_text()
  first.click()
  expect(page.get_by_test_id('selected')).to_have_text('n' + name.split()[-1])
  page.locator('.model-provenance summary').click()
  expect(page.locator('.model-provenance')).to_contain_text('8f24f696b755ba30')
  check_width(page)
  assert len(page.screenshot(full_page=True)) > 10000
  page.locator('.model-demo').evaluate('(e,width)=>e.style.width=width+"px"', min(340, width - 28))
  check_width(page)
  page.locator('.model-demo').evaluate("e=>e.style.width=''")
  file = page.locator('input[type=file]')
  file.set_input_files({'name': 'invalid.csv', 'mimeType': 'text/csv', 'buffer': b'source,target,score_1layer,score_2layer,run_id\nunknown,n01,1,2,x'})
  expect(page.get_by_role('alert')).to_contain_text('match graph node IDs')
  expect(page.locator('.model-metrics')).to_be_visible()
  pairs = page.evaluate('fixture.run.evaluation_pairs.slice(0,2)')
  csv = 'source,target,score_1layer,score_2layer,run_id\n' + '\n'.join(f"{p['source']},{p['target']},10.5,-3.25,external-demo" for p in pairs)
  file.set_input_files({'name': 'external.csv', 'mimeType': 'text/csv', 'buffer': csv.encode()})
  expect(page.locator('.model-imported')).to_contain_text('학습과 구조 미검증')
  expect(page.locator('.model-metrics')).to_have_count(0)
  expect(page.locator('.model-status')).to_contain_text('후보 쌍 2개, 2개 표시, 가져온 점수')
  expect(page.locator('.model-eval').first).to_have_text('미제공')
  expect(page.locator('.model-score').first).to_contain_text('10.50')
  assert page.evaluate('fixture.graph.edges.length') == 83
  with page.expect_download() as download:
    page.get_by_role('button', name='예측 CSV 내려받기', exact=True).click()
  assert download.value.suggested_filename == 'predictions.csv'
  page.get_by_role('button', name='내장 점수 복원', exact=True).click()
  expect(page.locator('.model-metrics tbody tr')).to_have_count(2)
  expect(page.locator('.model-status')).to_contain_text('후보 쌍 158개')
  page.get_by_role('button', name='Other graph', exact=True).click()
  expect(page.locator('.model-error')).to_contain_text('맞지 않습니다')
  expect(page.locator('.model-metrics')).to_have_count(0)
  expect(page.locator('.model-predictions tbody tr')).to_have_count(0)
  assert not errors, errors


server = subprocess.Popen(['node', '--input-type=module', '-e', HARNESS],
                          cwd=Path(__file__).resolve().parents[1], stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, text=True)
try:
  assert select.select([server.stdout], [], [], 45)[0], 'harness startup timed out'
  line = server.stdout.readline()
  assert line, server.stderr.read()
  url = json.loads(line)['url']
  with sync_playwright() as p:
    browser = p.chromium.launch(executable_path='/usr/bin/microsoft-edge', headless=True)
    try:
      for width in [1440, 900, 390, 320]:
        page = browser.new_page(viewport={'width': width, 'height': 900}, accept_downloads=True)
        try:
          run(page, url, width)
          print(f'PASS ModelDemo scores, filters, selection, import/export/restore, provenance and overflow: {width}px')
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
