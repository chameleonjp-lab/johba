import {test, expect} from '@playwright/test';
import {readFileSync, mkdirSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

const origin = 'https://johba.test';
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const threeRoot = new URL('../node_modules/three/build/', import.meta.url);
const instrument = `\nwindow.shareCapture={get phase(){return racePhase},get state(){const h=raceState?.horses[raceState.playerIndex];const p=h?worldPos(raceState.startS+h.progress,h.laneF):null;const angle=h?headingAngle(raceState.startS+h.progress):0;return {horses:raceState?.horses.length,phase:racePhase,frames:frameCount,elapsed:raceState?.elapsed,cameraDistance:p?Math.hypot(camera.position.x-p[0],camera.position.z-p[2]):null,followError:p?Math.hypot(camera.position.x-(p[0]-Math.sin(angle)*8),camera.position.z-(p[2]-Math.cos(angle)*8)):null}},
  captureAfterRenderedFrames(){
    // A shared runner may throttle requestAnimationFrame while another browser is active.
    // Drive the original loop at 60 Hz within one task, and sample actual rendered frames,
    // not repeated wall-clock reads of the same frame. Runtime/game sources stay unchanged.
    const schedule=window.requestAnimationFrame;
    const samples=[];
    let settled=0;
    window.requestAnimationFrame=()=>0;
    try {
      for(let i=0;i<40 && racePhase==='running';i++){
        gameLoop(lastTime+1000/60);
        const sample=this.state;
        samples.push(sample);
        settled=Number.isFinite(sample.followError)&&sample.followError<3?settled+1:0;
        if(settled===3)return {png:renderer.domElement.toDataURL('image/png'),state:sample,samples,settled};
      }
      return {png:null,state:this.state,samples,settled};
    }finally{
      window.requestAnimationFrame=schedule;
      lastTime=performance.now();
    }
  }};\n`;

test('anonymous real race renderer capture without external communication', async ({browser}, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'One fixed renderer source; visible share regression covers both engines separately.');
  const context = await browser.newContext({viewport:{width:1200,height:630},deviceScaleFactor:1,serviceWorkers:'block'});
  const unexpected = [], errors = [];
  await context.routeWebSocket('**/*', ws => { unexpected.push('websocket'); ws.close(); });
  await context.route('**/*', route => {
    const request=route.request(), url=new URL(request.url());
    if(!['GET','HEAD'].includes(request.method())){unexpected.push(request.method()+' '+url.pathname);return route.abort();}
    if(url.origin===origin && url.pathname==='/')return route.fulfill({contentType:'text/html',body:html.replace("  import * as THREE from 'three';", "  import * as THREE from 'three';"+instrument)});
    if(url.origin==='https://cdn.jsdelivr.net' && ['/npm/three@0.184.0/build/three.module.js','/npm/three@0.184.0/build/three.core.js'].includes(url.pathname))return route.fulfill({headers:{'access-control-allow-origin':'*'},contentType:'text/javascript',body:readFileSync(new URL(url.pathname.split('/').pop(),threeRoot))});
    if(url.origin===origin && url.pathname==='/favicon.ico')return route.fulfill({status:204});
    unexpected.push(request.method()+' '+url.origin+url.pathname);return route.abort();
  });
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{localStorage.setItem('johba_language','ja');localStorage.setItem('johba_sound','off');localStorage.setItem('johba_volume','0');localStorage.setItem('johba_hint_done','1');});
  await page.goto(origin);await page.waitForFunction(()=>window.shareCapture);await expect(page.locator('#splash')).toHaveCount(0);
  await expect(page.locator('#playerName')).toHaveValue('');
  await page.locator('#btnStart').click();await page.locator('#btnGoEntries').click();
  for(let i=0;i<3;i++)await page.locator('#check_'+i).click();
  await page.locator('#btnApply').click();await expect(page.locator('#btnGoGate')).toBeVisible({timeout:20000});await page.locator('#btnGoGate').click();
  await expect.poll(()=>page.evaluate(()=>shareCapture.phase),{timeout:15000}).toBe('running');
  const frame=await page.evaluate(()=>shareCapture.captureAfterRenderedFrames());
  const cameraSamples=frame.samples;
  expect(frame.settled,JSON.stringify(cameraSamples)).toBe(3);
  expect(cameraSamples.slice(-3).map(s=>s.frames)).toEqual([frame.state.frames-2,frame.state.frames-1,frame.state.frames]);
  expect(frame.state.horses).toBe(12);expect(frame.state.phase).toBe('running');
  const bytes=Buffer.from(frame.png.split(',')[1],'base64');expect(bytes.length).toBeGreaterThan(10000);
  mkdirSync('test-results/share-capture',{recursive:true});writeFileSync('test-results/share-capture/johba-real-race.png',bytes);
  writeFileSync('test-results/share-capture/receipt.json',JSON.stringify({source:'actual race renderer; no renderer/score/name modifications',viewport:{width:1200,height:630},state:frame.state,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),cameraSamples,externalRequests:unexpected,pageErrors:errors},null,2));
  // Presentation-only HTML layers the unchanged renderer pixels with a truthful title.
  expect(unexpected).toEqual([]);expect(errors).toEqual([]);
  await page.close();
  const composition=await context.newPage();composition.on('pageerror',e=>errors.push(e.message));
  await composition.setContent(`<html lang="ja"><meta charset="utf-8"><style>
    *{box-sizing:border-box}html,body{margin:0;width:1200px;height:630px;overflow:hidden;background:#082b20}
    img{position:absolute;inset:0;width:1200px;height:630px;object-fit:contain}
    .shade{position:absolute;inset:0;background:linear-gradient(90deg,rgba(3,25,21,.92),rgba(3,25,21,.58) 31%,transparent 63%)}
    .title{position:absolute;left:54px;top:54px;color:#fff;font-family:Arial,'Noto Sans CJK JP',sans-serif}
    .eyebrow{font-size:24px;letter-spacing:9px;color:#b8ebd5;font-weight:700}h1{font-size:92px;line-height:1.2;margin:18px 0 20px;font-weight:900;letter-spacing:3px}
    .subtitle{font-size:28px;font-weight:700;letter-spacing:2px;margin:0}.caption{position:absolute;left:58px;bottom:48px;color:#fff;font:700 24px Arial,'Noto Sans CJK JP',sans-serif}
    </style><img alt="実際のジョーバの競馬場と馬" src="${frame.png}"><div class="shade"></div><div class="title"><div class="eyebrow">JOHBA</div><h1>ジョーバ</h1><p class="subtitle">騎手視点3D競馬</p></div><div class="caption">12頭のレースで、1着を目指せ。</div></html>`);
  await composition.locator('img').evaluate(image=>image.decode());await composition.evaluate(()=>document.fonts.ready);
  await composition.screenshot({path:'test-results/share-capture/johba-social-card.png'});
  expect(unexpected).toEqual([]);expect(errors).toEqual([]);await context.close();
});
