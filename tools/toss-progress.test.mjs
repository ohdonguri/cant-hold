import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { webcrypto, generateKeyPairSync } from 'node:crypto';
import { createRequire } from 'node:module';
const { load } = createRequire(import.meta.url)('./sim.js');

const html = readFileSync(new URL('../toss/index.html', import.meta.url), 'utf8');
const source = html.slice(html.indexOf('const SAVE_KEY ='), html.indexOf('// ── 스테이지 선택'));
const stages = load().STAGES;
const KEY = 'cant-hold-progress';
const bundle = (n, run = null) => JSON.stringify({
  v: 3, unlocked: n + 1, best: [20, 17], run,
  cleared: Array.from({ length: 20 }, (_, i) => i < n),
});

function store(raw = null) {
  return {
    raw, readsFail: false, writesFail: false,
    getItem(k) {
      assert.equal(k, KEY);
      if (this.readsFail) throw Error('unavailable');
      return this.raw;
    },
    setItem(k, value) {
      assert.equal(k, KEY);
      if (this.writesFail) throw Error('full');
      this.raw = value;
    },
  };
}

async function boot(local, native, timeout = 100) {
  const context = { STAGES: stages, localStorage: local };
  const game = runInNewContext(source + '\n;typeof tossGame === "undefined" ? null : tossGame', context);
  assert.ok(game, 'Toss must route persistence to both stores');
  const { createProgress } = await import('../toss/progress.js');
  const progress = createProgress(game, local, native, KEY, timeout);
  await progress.load();
  return { game, progress };
}

test('opening a blank game never writes an empty save, or a lower one after a read error', async () => {
  const local = store(bundle(15)), native = store();
  local.readsFail = true;
  const { game, progress } = await boot(local, native);
  assert.equal(native.raw, null);
  await progress.save();
  assert.equal(JSON.parse(local.raw).unlocked, 16);
  local.readsFail = false;
  await progress.save();
  assert.equal(game.current().unlocked, 16);
  assert.equal(JSON.parse(native.raw).unlocked, 16);
});

test('a 20-stage legacy clear opens 21, survives a wiped WebView and merges an independent best', async () => {
  const local = store(bundle(20)), native = store();
  await boot(local, native);
  assert.equal(JSON.parse(native.raw).unlocked, 21);
  local.raw = null;
  const { game } = await boot(local, native);
  assert.equal(game.current().unlocked, 21);
  assert.equal(JSON.parse(local.raw).cleared.filter(Boolean).length, 20);
  local.raw = JSON.stringify({ v: 3, unlocked: 2, best: [1, 24], cleared: [true] });
  await boot(local, native);
  assert.equal(JSON.parse(native.raw).best[1], 24);
  assert.equal(JSON.parse(local.raw).unlocked, 21);
});

test('a broken record or a future format survives the other store being loaded and saved', async () => {
  for (const invalid of ['{', '{}', 'null', '{"v":4,"unlocked":25}', '{"v":3,"cleared":"?"}']) {
    const local = store(invalid), native = store(bundle(5));
    const { game, progress } = await boot(local, native);
    assert.equal(game.current().unlocked, 6);
    const result = await progress.save();
    assert.equal(result.local, false);
    assert.equal(result.native, true);
    assert.equal(local.raw, invalid);
  }
});

test('a native read failure never replaces a good backup with a first-wave save', async () => {
  const local = store(), native = store(bundle(19));
  native.readsFail = true;
  const { game, progress } = await boot(local, native);
  game.apply(JSON.parse(bundle(1)));
  await progress.save();
  assert.equal(JSON.parse(native.raw).unlocked, 20);
  native.readsFail = false;
  await progress.save();
  assert.equal(game.current().unlocked, 20);
  assert.equal(JSON.parse(local.raw).unlocked, 20);
});

test('serialized writes cannot resurrect a finished run', async () => {
  const run = {stage: 2, wave: 10, deck: [], towers: []};
  const local = store(bundle(2, run)), native = store();
  const { game, progress } = await boot(local, native);
  const write = native.setItem.bind(native);
  let pending = 0, peak = 0;
  native.setItem = async (...args) => {
    peak = Math.max(peak, ++pending);
    await new Promise(r => setTimeout(r, 10));
    write(...args); --pending;
  };
  const first = progress.save();
  game.apply(JSON.parse(bundle(3)));
  const second = progress.save();
  assert.equal(JSON.parse(local.raw).unlocked, 4);
  await Promise.all([first, second]);
  assert.equal(peak, 1);
  assert.equal(JSON.parse(native.raw).unlocked, 4);
  assert.equal(JSON.parse(native.raw).run, null);
  assert.equal((await boot(local, native)).game.current().run, null);
});

test('repair is cumulative, keeps the existing run and is idempotent after a relaunch', async () => {
  const run = {stage: 3, wave: 5, deck: [], towers: []};
  const local = store(bundle(3, run)), native = store();
  const { progress } = await boot(local, native);
  await progress.restore(15);
  await progress.restore(4);
  await progress.restore(15);
  const { game } = await boot(local, native);
  const result = game.current();
  assert.equal(result.cleared.filter(Boolean).length, 15);
  assert.equal(result.unlocked, 16);
  assert.equal(result.run.wave, 5);
  assert.equal(result.best[1], 17);
  await progress.restore(stages.length);
  assert.equal(JSON.parse(native.raw).unlocked, stages.length);
  for (const broken of [0, 1.5, stages.length+1, NaN]) await assert.rejects(progress.restore(broken));
});

test('write failures do not produce a false recovery success and can be retried', async () => {
  const local = store(), native = store();
  local.writesFail = native.writesFail = true;
  const { progress } = await boot(local, native);
  const result = await progress.restore(7);
  assert.equal(result.local || result.native, false);
  native.writesFail = false;
  assert.equal((await progress.restore(7)).native, true);
  assert.equal(JSON.parse(native.raw).unlocked, 8);
});

test('a hanging bridge cannot pause startup or overwrite a backup without reading it', async () => {
  const local = store('4'), native = store(bundle(15));
  native.getItem = () => new Promise(() => {});
  const { game, progress } = await boot(local, native, 15);
  assert.equal(game.current().unlocked, 4);
  await progress.save();
  assert.equal(JSON.parse(native.raw).unlocked, 16);
});

test('only seven taps within three seconds activate recovery', async () => {
  const { recoveryGesture } = await import('../toss/recovery.js');
  const tap = recoveryGesture();
  for (let i=0; i<6; ++i) assert.equal(tap(35,106,i*200), false);
  assert.equal(tap(35,106,4000), false);
  assert.equal(tap(35,180,4050), false);
  for (let i=0; i<6; ++i) assert.equal(tap(35,106,4100+i*200), false);
  assert.equal(tap(35,106,5300), true);
  assert.equal(tap(35,106,5400), false);
});

test('developer codes bind the player, stage, key and expiration', async () => {
  const { verifyCode, recoveryId } = await import('../toss/recovery.js');
  const { issueCode } = await import('./toss-recovery.mjs');
  const keys = generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const pub = keys.publicKey.export({format:'jwk'});
  const id = await recoveryId('alice');
  const now = 1800000000000;
  const code = issueCode(keys.privateKey,id,15,now);
  assert.equal(await verifyCode(code,id,pub,25,now),15);
  for (const [candidate, player, limit, when] of [
    [code,await recoveryId('bob'),25,now], [code, id,14,now],
    [code,id,25,now + 8*86400000], [code.replace('.15.', '.16.'), id,25,now],
    [code.slice(0,-10), id,25,now], ['15',id,25,now],
  ]) await assert.rejects(verifyCode(candidate,player,pub,limit,when));
  const other = await webcrypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
  await assert.rejects(verifyCode(code,id,await webcrypto.subtle.exportKey('jwk',other.publicKey),25,now));
});

test('failed persistence leaves the last real progress visible until a retry succeeds', async () => {
  const local = store(bundle(6)), native = store(bundle(6));
  const { game, progress } = await boot(local, native);
  local.writesFail = native.writesFail = true;
  const result = await progress.restore(18);
  assert.equal(result.local || result.native, false);
  assert.equal(game.current().unlocked, 7);
  native.writesFail = false;
  assert.equal((await progress.restore(18)).native, true);
  assert.equal(game.current().unlocked, 19);
});

test('an older backup with a run cannot undo a later clear on restart', async () => {
  const late = {stage: 2, wave: 7, towers: [], deck: []};
  const local = store(bundle(2,late)), native = store();
  const {game,progress} = await boot(local,native);
  native.writesFail = true;
  game.apply(JSON.parse(bundle(3)));
  const result = await progress.save();
  assert.equal(result.local, true);
  assert.equal(result.native, false);
  native.writesFail = false;
  const fresh = await boot(local,native);
  assert.equal(fresh.game.current().run,null);
  assert.equal(JSON.parse(native.raw).run,null);
  assert.equal(fresh.game.current().unlocked,4);
});

test('a hung write does not keep a second write queued forever, or allow overlapping native writes', async () => {
  const local = store(), native = store();
  let count = 0;
  native.setItem = () => { ++count; return new Promise(()=>{}); };
  const {progress} = await boot(local,native,10);
  assert.equal((await progress.restore(9)).native,false);
  assert.equal((await progress.restore(12)).local,true);
  assert.equal(JSON.parse(local.raw).unlocked,13);
  assert.equal(count,1);
});
