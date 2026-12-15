const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./sim');

function tap(g, r) {
  g.render();
  g.tap(r.x + r.w / 2, r.y + r.h / 2);
}
function start() {
  const g = load();
  tap(g, g.resumeRect());
  tap(g, g.recommendRect());
  tap(g, g.deckStartRect());
  assert.equal(g.state.phase, 'build');
  return g;
}

test('20 clears focus stage 21 and the action opens a legal deck there', () => {
  const g = load();
  g.applyBundle({v:3, unlocked:20, best:[], cleared:Array(20).fill(true)});
  g.render();
  const r = g.stageCardRects()[20], m = g.stageListMetrics();
  assert.ok(r.y >= m.top && r.y + r.h <= m.tailTop);
  assert.ok(g.draws.text.includes('클리어'));
  tap(g, g.resumeRect());
  assert.equal(g.state.stage, 20);
  assert.equal(g.state.phase, 'deck');
  tap(g, g.recommendRect());
  assert.deepEqual(g.state.deckPick, ['marksman','shredder','frost']);
});
test('all 25 recommendations and build hints respect the map and the deck', () => {
  const g = load();
  for (let stage = 0; stage < g.STAGES.length; stage++) {
    g.loadStage(stage);
    const deck = g.suggestedDeck();
    assert.equal(new Set(deck).size, g.CFG.DECK_SIZE);
    assert.ok(deck.every(k => g.kindAllowed(k)));
    assert.ok(deck.some(k => g.KINDS[k].group === 'attack'));
    for (const k of deck) {
      const {cells, pick} = g.buildOptions(k);
      assert.ok(pick && cells.length);
      assert.equal(pick.score, Math.max(...cells.map(c => c.score)));
      assert.ok(cells.every(({gx,gy}) => g.canPlace(gx,gy,1,g.occupancy())));
    }
  }
});
test('quick placement spends once, cancels and coexists with radial placement', () => {
  const g = start(), [slot] = g.dockRects();
  const gold = g.state.gold, cost = g.summonCost();
  tap(g, slot);
  const point = () => {
    const {gx,gy} = g.buildOptions(slot.k).pick;
    const {x,y} = g.cellToPx(gx+.5,gy+.5);
    return [x,y];
  };
  const target = point();
  g.tap(...target);
  assert.equal(g.state.towers[0].kind, slot.k);
  assert.equal(g.state.gold, gold-cost);
  tap(g, slot);
  g.tap(...target);
  assert.equal(g.state.towers.length, 1);
  assert.equal(g.state.gold, gold-cost);
  g.key('Escape');
  g.nav.flush();
  assert.equal(g.state.paused, false);
  g.tap(...point());
  assert.equal(g.state.picker.mode, 'summon');
  g.key('Escape');
  g.nav.flush();
  g.state.gold = 0;
  tap(g, slot);
  assert.match(g.state.toast.text, /골드 부족/);
  assert.equal(g.state.towers.length, 1);
});
test('forecast opens the requested enemy wave, pauses combat and resumes normally', () => {
  const g = start();
  g.rushWave();
  const r = g.forecastRects()[1];
  tap(g, r);
  assert.equal(g.state.paused, true);
  g.update(.5);
  assert.equal(g.state.waveT, 0);
  g.draws.reset();
  g.render();
  assert.ok(g.draws.text.includes('군집  × 38'));
  tap(g, g.pauseLayout().resume);
  g.update(.1);
  assert.ok(g.state.waveT > 0);
});
test('safe-area layouts keep the actions visible, separated, and reachable', () => {
  const g = start();
  for (const [w,h] of [[320,436],[320,544],[375,535],[390,712],[390,820],[526,820]]) {
    Object.assign(g.view,{w,h});
    const p = g.pauseLayout(), res = g.resultRects();
    const cards = g.deckCardRects(), start = g.deckStartRect();
    assert.equal(cards.length, 7);
    const rects = [...cards, g.deckBackRect(), start, g.recommendRect()];
    for (const r of [...rects,...p.buttons,...p.tabs,...p.waves,p.resume,res.back,res.action,...g.dockRects()]) {
      assert.ok(r.x >= 0 && r.y >= 0 && r.x+r.w <= w+.01 && r.y+r.h <= h+.01);
      assert.ok(r.h >= 34);
    }
    for (const [i,r] of rects.entries()) for (const s of rects.slice(i+1)) {
      assert.ok(r.y+r.h <= s.y || r.x+r.w <= s.x || s.y+s.h <= r.y || s.x+s.w <= r.x);
    }
    assert.ok(p.waves[0].y + p.waves[0].h < p.bottom);
    assert.ok(res.back.x+res.back.w < res.action.x);
  }
});
test('a loss retries the same deck with no leftover units or false unlock', () => {
  const g = start();
  const deck = g.state.deck.slice();
  g.summon(deck[0]); g.rushWave();
  g.state.phase = 'over';
  tap(g, g.resultRects().action);
  assert.equal(g.state.stage, 0);
  assert.deepEqual(g.state.deck, deck);
  assert.equal(g.state.towers.length, 0);
  assert.equal(g.state.gold, g.CFG.START_GOLD);
  assert.equal(g.state.wave, 0);
  assert.equal(g.state.phase, 'build');
  assert.equal(g.stageUnlocked(1), false);
});
test('a win opens the next deck and the last stage cannot go past 25', () => {
  const g = start();
  g.state.wave = g.CFG.WAVE_MAX;
  g.endWave();
  tap(g, g.resultRects().action);
  assert.equal(g.state.stage, 1);
  assert.equal(g.state.phase, 'deck');
  g.applyBundle({v:3, unlocked:25, best:[], cleared:Array(24).fill(true)});
  g.pickStage(24); g.state.deckPick=g.suggestedDeck(); g.startRun();
  g.state.wave=g.CFG.WAVE_MAX;
  g.endWave();
  tap(g, g.resultRects().action);
  assert.equal(g.state.stage, 24);
  assert.equal(g.state.phase, 'build');
  assert.equal(g.saveBundle().unlocked, 25);
});

test('only explicit confirmation can replace an unfinished run, leaving clears intact', () => {
  const g = start();
  g.applyBundle({v:3, unlocked:2, cleared:[true], best:[20]});
  g.state.wave = 4;
  g.summon(g.state.deck[0]);
  g.exitRun();
  g.draws.reset();
  g.render();
  assert.ok(g.draws.text.some(line => line.includes('4 웨이브 완료')));
  const saved = g.saveBundle().run;
  assert.equal(saved.wave, 4);
  assert.equal(saved.towers.length, 1);
  g.pickStage(1);
  tap(g, g.recommendRect());
  tap(g, g.deckStartRect());
  assert.equal(g.state.phase,'deck');
  tap(g, g.replaceRunLayout().cancel);
  assert.deepEqual(g.saveBundle().run, saved);
  tap(g, g.deckStartRect());
  g.key('Escape');
  g.nav.flush();
  assert.equal(g.state.phase,'deck');
  assert.deepEqual(g.saveBundle().run, saved);
  tap(g, g.deckStartRect());
  tap(g, g.replaceRunLayout().accept);
  assert.equal(g.state.phase,'build');
  assert.equal(g.state.stage,1);
  assert.equal(g.saveBundle().run, null);
  assert.equal(g.saveBundle().cleared[0], true);
  g.exitRun();
  g.draws.reset();
  g.render();
  assert.ok(g.draws.text.some(line => line.includes('배치 준비')));
  assert.ok(g.draws.text.every(line => !line.includes('0 웨이브 완료')));
});
