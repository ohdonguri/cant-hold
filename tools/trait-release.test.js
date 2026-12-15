const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./sim');

function battle(...kinds) {
  const g = load();
  g.pickStage(0);
  g.state.deckPick = [...new Set([...kinds, ...g.KIND_KEYS])].slice(0, 3);
  g.startRun();
  for (const kind of kinds) g.summon(kind);
  assert.deepEqual(g.state.towers.map(t => t.kind), kinds);
  return g;
}

// Keep HP much higher than one ordinary hit, even at seven stars.
function target(g, tower, hp = 120000, kind = 'grunt') {
  g.spawnEnemy(kind);
  return Object.assign(g.state.enemies.at(-1), {
    x: tower.gx, y: tower.gy, maxHp: 1000000, hp,
  });
}

for (const kind of ['shredder', 'eroder', 'frost', 'mortar', 'marksman', 'arc']) {
  test(kind + ' executes non-elites at 12% HP before the hit, never above', () => {
    const g = battle(kind);
    const t = Object.assign(g.state.towers[0], { star: 7, t7: 'execute' });
    const e = target(g, t, 120001);
    g.damage(e, 2, 'pure', t);
    assert.equal(e.dead, false);
    assert.equal(e.hp, 119999);
    g.damage(e, 1, 'pure', t);
    assert.equal(e.dead, true);

    const exact = target(g, t);
    g.damage(exact, 1, g.KINDS[kind].dmgType, t);
    assert.equal(exact.dead, true);
    const elite = target(g, t, 100000, 'elite');
    g.damage(elite, 1, 'pure', t);
    assert.equal(elite.dead, false);
    assert.equal(elite.hp, 99999);
  });
}

test('frost field and erosion burn can both execute on a damage tick', () => {
  for (const kind of ['frost', 'eroder']) {
    const g = battle(kind);
    const t = Object.assign(g.state.towers[0], {
      star: 7, b3: 'B', b5: 'B2', t7: 'execute', cd: 10,
    });
    const e = target(g, t);
    g.fireTower(t, 1 / 60);
    assert.equal(e.dead, true, kind);
  }
});

test('overlapping damage gives one kill, one mint payment and one corpse', () => {
  const g = battle('arc', 'mint');
  const [arc, mint] = g.state.towers;
  Object.assign(arc, { star: 7, b3: 'B', b5: 'B1', t7: 'execute' });
  Object.assign(mint, { star: 3, b3: 'B' });
  const e = target(g, mint);
  const gold = g.state.gold;
  g.damage(e, 1, 'magic', arc);
  assert.equal(e.dead, true);
  g.damage(e, 2000000, 'magic', arc);
  assert.equal(arc.arcKills, 1);
  assert.equal(g.state.gold - gold, mint.star);
  assert.equal(g.aliveCorpses(), 1);
});

test('marksman B1 keeps its own 18% threshold, elite exclusion and beam', () => {
  for (const [hp, kind, dead] of [[180000,'grunt',true], [180001,'grunt',false], [100000,'elite',false]]) {
    const g = battle('marksman');
    const t = Object.assign(g.state.towers[0], { star: 5, b3: 'B', b5: 'B1' });
    const e = target(g, t, hp, kind);
    g.fireTower(t, 1 / 60);
    assert.equal(e.dead, dead, kind + ' at ' + hp);
    assert.equal(g.state.beams.length, 1);
  }
});

test('a mint never executes and only offers the two usable traits at seven stars', () => {
  const g = battle('mint', 'marksman');
  const [mint, marksman] = g.state.towers;
  Object.assign(mint, { star: 7, b3: 'A', b5: 'A2', t7: 'execute' });
  const e = target(g, mint);
  g.damage(e, 1, 'pure', mint);
  assert.equal(e.dead, false);
  mint.t7 = null;
  g.openChoice(mint, 7);
  assert.deepEqual([...g.state.choice.options].sort(), ['crystal', 'engrave']);
  g.applyChoice('engrave');
  assert.equal(mint.t7, 'engrave');
  // The shared guide lists every trait. Only the mint's actual roll is restricted.
  assert.equal(new Set(g.TRAIT_KEYS).size, 7);
  marksman.star = 7;
  g.openChoice(marksman, 7);
  assert.equal(new Set(g.state.choice.options).size, 3);
});

test('mint A2 pays exactly the shown sale price, including when selling itself', () => {
  const g = battle('mint', 'marksman');
  const [mint, marksman] = g.state.towers;
  Object.assign(mint, { star: 5, b3: 'A', b5: 'A2' });
  for (const t of [marksman, mint]) {
    g.state.selected = t.id;
    g.render();
    const sale = g.buttons.find(b => b.label().startsWith('판매'));
    assert.ok(sale);
    const shown = Number(sale.label().match(/(\d+)G/)[1]);
    if (t === marksman) assert.equal(shown, 10);
    const before = g.state.gold;
    g.tap(sale.x + sale.w / 2, sale.y + sale.h / 2);
    assert.equal(g.state.towers.includes(t), false);
    assert.equal(g.state.gold - before, shown);
  }
});

test('erosion B range and mortar B1 stun agree with the guide', () => {
  const g = battle('eroder', 'mortar');
  const [eroder, mortar] = g.state.towers;
  const base = g.towerRange(eroder);
  Object.assign(eroder, { star: 3, b3: 'B', cd: 10 });
  assert.equal(g.towerRange(eroder), base * 0.85);
  assert.match(g.BRANCH.eroder.B.desc, /(?:[-−]\s*15%|15%\s*감소)/);

  Object.assign(mortar, { star: 5, b3: 'B', b5: 'B1', cd: 10 });
  g.rushWave();
  const e = target(g, mortar);
  g.state.shells.push({
    t: 0, tt: 0, tower: mortar.id, tx: e.x + 0.5, ty: e.y + 0.5, dmg: 1, radius: 1,
  });
  g.update(1 / 6000);
  assert.ok(Math.abs(e.stun - 0.3) < 0.001);
  assert.match(g.BRANCH.mortar.B1.desc, /0\.3\s*초/);
});

function crystalRun() {
  const g = battle('mint');
  const t = Object.assign(g.state.towers[0], { star:7, b3:'A', b5:'A2', t7:'crystal' });
  g.state.selected = t.id;
  g.state.essence = 0;
  g.render();
  return {g,t};
}
function press(g, rect) {
  assert.ok(rect);
  g.tap(rect.x + rect.w / 2, rect.y + rect.h / 2);
  g.render();
}
const findAction = (g, text) => g.buttons.find(b => b.label().includes(text));
const path = t => [t.b3, t.b5, t.t7];

test('crystal changes both branches together without changing the trait or costing essence', () => {
  const {g,t} = crystalRun();
  const gold = g.state.gold;
  const original = path(t);
  press(g,findAction(g,'3·5성 무료'));
  assert.deepEqual(g.state.choice.options,['A','B']);
  press(g,g.choiceRects()[1]);
  assert.deepEqual(g.state.choice.options,['B1','B2']);
  assert.deepEqual(path(t),original);
  const midway = g.snapshotRun();
  assert.deepEqual(path(midway.towers[0]),original);
  assert.ok(g.mergeIsFree());
  press(g,g.choiceRects()[0]);
  assert.deepEqual(path(t),['B','B1','crystal']);
  assert.equal(g.state.choice,null);
  assert.equal(g.mergeIsFree(),false);
  assert.equal(g.state.gold,gold);
  assert.equal(g.state.essence,0);
  const saved = g.snapshotRun();
  assert.equal(g.restoreRun(midway),true);
  assert.deepEqual(path(g.state.towers[0]),original);
  assert.equal(g.restoreRun(saved),true);
  assert.deepEqual(path(g.state.towers[0]),['B','B1','crystal']);
});

test('crystal cancels cleanly and only grants free changes during preparation', () => {
  const {g,t} = crystalRun();
  const original = path(t);
  press(g,findAction(g,'3·5성 무료'));
  press(g,g.choiceRects()[1]);
  g.key('Escape'); g.nav.flush();
  assert.equal(g.state.choice,null);
  assert.deepEqual(path(t),original);
  assert.equal(g.state.phase,'build');
  g.rushWave(); g.render();
  const free = findAction(g,'3·5성 무료');
  assert.equal(free.enabled(),false);
  press(g,free);
  assert.equal(g.state.choice,null);
  assert.deepEqual(path(t),original);
});

test('paid 7-star reroll remains separate from the free crystal branch change', () => {
  const {g,t} = crystalRun();
  assert.equal(findAction(g,'7성 정수 1').enabled(),false);
  g.state.essence=1;
  press(g,findAction(g,'7성 정수 1'));
  assert.equal(g.state.choice.tier,7);
  assert.equal(g.state.essence,0);
  g.applyChoice('engrave');
  assert.deepEqual(path(t),['A','A2','engrave']);
  g.render();
  assert.equal(findAction(g,'3·5성 무료'),undefined);
});
