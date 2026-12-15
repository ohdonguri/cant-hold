// Test the actual Vite bundle against a stand-in for the native Toss host.
// An ephemeral signing key keeps CI independent of the operator's private key.
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright';
import { issueCode } from './toss-recovery.mjs';

const root = fileURLToPath(new URL('../toss/', import.meta.url));
const { build } = createRequire(root + 'package.json')('vite');
const keys = generateKeyPairSync('ec', {namedCurve:'prime256v1'});
const sdk = [
  'export const TossAds = {initialize:{isSupported:()=>false}};',
  'export const loadFullScreenAd = {isSupported:()=>false}, showFullScreenAd = {};',
  'export const User = { getAnonymousKey: async () => ({type:"HASH", hash:"simulated-device"}) };',
  'export const Storage = { getItem: async k=>sessionStorage.getItem(k),',
  '  setItem: async (k,v)=>sessionStorage.setItem(k,v) };',
].join('\n');
const built = await build({
  root, logLevel: 'error', publicDir: false, build: {write:false},
  plugins: [{
    name: 'test-toss-host', enforce: 'pre',
    resolveId(id) {
      if (id === '@apps-in-toss/web-framework') return '\0sdk';
      if (id.endsWith('recovery-public.json')) return '\0verify-key';
    },
    load(id) {
      if (id === '\0sdk') return sdk;
      if (id === '\0verify-key') return 'export default ' + JSON.stringify(keys.publicKey.export({format:'jwk'}));
    },
  }],
});
const files = new Map(built.output.map(x=>['/'+x.fileName, x.code ?? x.source]));
const engine = process.env.WEBKIT_BIN ? webkit : chromium;
const browser = await engine.launch({executablePath:process.env.WEBKIT_BIN});
try {
  for (const [width,height] of [[320,568],[390,844]]) {
    const page = await browser.newPage({viewport:{width,height}, hasTouch:true, isMobile:true});
    page.setDefaultTimeout(4500);
    const errors = [];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*', r=>{
      const file = new URL(r.request().url()).pathname;
      if (!files.has(file)) return r.abort();
      const contentType = file.endsWith('.js') ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html';
      return r.fulfill({body:files.get(file),contentType:contentType+'; charset=utf-8'});
    });
    await page.goto('https://canthold.example/index.html');
    async function enter() {
      await page.locator('#ebIntro').tap();
      await page.locator('#ebIntro').waitFor({state:'detached'});
      await page.waitForFunction(()=>!document.querySelector('#c').inert);
      assert.deepEqual(errors,[]);
    }
    await enter();
    const y = await page.evaluate(()=>view.top+106);
    const dialog = page.getByRole('dialog',{name:'진행 기록 복구'});
    for(let i=0;i<6;i++) await page.touchscreen.tap(42,y);
    assert.equal(await dialog.count(),0);
    await page.touchscreen.tap(42,y);
    await dialog.waitFor();
    const field = page.getByLabel('복구 ID',{exact:true});
    await page.waitForFunction(()=>document.querySelector('dialog[open] input')?.value.length>=16);
    const id = (await field.inputValue()).replaceAll('-','');
    const code = issueCode(keys.privateKey,id,15);
    const input = page.getByLabel('복구 코드',{exact:true});
    await input.fill('15');
    await dialog.getByRole('button',{name:'코드 확인'}).click();
    assert.equal(await page.evaluate(()=>saveBundle().unlocked),1);
    await input.fill(code);
    await dialog.getByRole('button',{name:'코드 확인'}).click();
    await dialog.getByRole('button',{name:'15스테이지까지 복구'}).waitFor();
    const bounds=await dialog.boundingBox();
    assert(bounds.y >= y-106 && bounds.y+bounds.height <=height);
    assert(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth));
    if(process.env.SHOTS) await page.screenshot({path:process.env.SHOTS+'/recovery-'+width+'.png'});
    await dialog.getByRole('button',{name:'15스테이지까지 복구'}).click();
    await dialog.getByText(/복구했습니다/).waitFor();
    await dialog.getByRole('button',{name:'닫기'}).click();
    await dialog.waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>saveBundle().unlocked),16);
    // Evict only the WebView copy. A reload should read the native backup.
    await page.evaluate(()=>localStorage.removeItem('cant-hold-progress'));
    await page.reload();
    await enter();
    assert.equal(await page.evaluate(()=>saveBundle().unlocked),16);
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('cant-hold-progress')).cleared.filter(Boolean).length),15);
    await page.evaluate(()=>{pickStage(15); state.deckPick=allowedKinds().slice(0,3);startRun();rushWave();endWave()});
    await page.waitForFunction(()=>JSON.parse(sessionStorage.getItem('cant-hold-progress'))?.run?.stage===15);
    assert.deepEqual(errors,[]);
    console.log(engine.name(),width,height,'OK');
    await page.close();
  }
} finally { await browser.close(); }
