// 20탄을 깬 뒤 쓰는 관측소 빌드 세 가지. 일반 유저의 승률 추정치는 아니다.
// 골드는 게임에서만 벌고, 준비 단계마다 여섯 후보에서 자리를 골라 합성한다.
const { load, summonSpots } = require('./sim');
const assert = require('node:assert/strict');

const plans = [
  { name: '보조', deck: ['marksman', 'shredder', 'frost'],
    next: i => i < 4 ? 'marksman' : i < 8 ? 'shredder' : i < 12 ? 'frost' : 'marksman' },
  { name: '조폐', deck: ['marksman', 'mint', 'shredder'],
    next: i => i >= 16 && i < 32 ? 'mint' : 'marksman' },
  { name: '집중', deck: ['marksman', 'shredder', 'mint'], next: () => 'marksman' },
];
const branches = { marksman: 'B2', shredder: 'A1', frost: 'B1', mint: 'A2' };
const traits = ['resonance', 'overclock', 'engrave', 'collector', 'execute', 'stalwart', 'crystal'];

function rng(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

// 평균 커버와 가장 덜 닿는 길을 함께 본다. 조폐소는 좋은 공격 자리를 피한다.
function placement(g, random, cache) {
  function value(kind, gx, gy, size) {
    const key = [kind, gx, gy, size].join('/');
    if (cache.has(key)) return cache.get(key);
    const t = { kind, gx, gy, star: size === 2 ? 5 : 1, b3: branches[kind][0] };
    const range = g.towerRange(t);
    const lengths = g.lanes.map((lane, i) => {
      let covered = 0;
      for (let d = 0; d < lane.len; d += 0.5) {
        if (g.distTo(t, g.posAt(d, i)) <= range) covered += 0.5;
      }
      return covered;
    });
    const sum = lengths.reduce((a, b) => a + b, 0);
    const score = kind === 'mint' ? -sum : sum / lengths.length + 0.8 * Math.min(...lengths);
    cache.set(key, score);
    return score;
  }
  function pick(spots, kind, size) {
    let best = -Infinity, result;
    for (let i = 0; i < Math.min(6, spots.length); i++) {
      const spot = spots[Math.floor(random() * spots.length)];
      const gx = spot.gx ?? spot[0], gy = spot.gy ?? spot[1];
      const score = value(kind, gx, gy, size);
      if (score > best) { best = score; result = { gx, gy }; }
    }
    return result;
  }
  return { value, pick };
}

function play(stage, plan, seed, fps, cache) {
  const original = Math.random;
  Math.random = rng(seed);
  try {
    const g = load(), s = g.state;
    g.loadStage(stage - 1);
    s.phase = 'deck';
    s.deckPick = plan.deck.slice();
    g.startRun();
    assert.equal(s.phase, 'build');
    const { value, pick } = placement(g, rng(seed ^ 0xf5df54a), cache);

    function mergeOne() {
      for (let i = 0; i < s.towers.length; i++) {
        for (let j = i + 1; j < s.towers.length; j++) {
          let a = s.towers[i], b = s.towers[j];
          if (!g.canMerge(a, b) || (!g.mergeIsFree() && s.gold < g.mergeCost(a.star))) continue;
          let at;
          if (g.mergeResultSize(a) === 2) {
            at = pick(g.mergeSpots(a, b, 2), a.kind, 2);
            if (!at) continue;
          } else if (value(a.kind, a.gx, a.gy, 1) > value(b.kind, b.gx, b.gy, 1)) {
            [a, b] = [b, a];
          }
          assert.ok(g.mergeTowers(a, b, at));
          while (s.choice) {
            const c = s.choice, branch = branches[a.kind];
            const choice = c.mode === 'inherit' ? 0 : c.tier === 3 ? branch[0]
              : c.tier === 5 ? branch : traits.find(k => c.options.includes(k));
            assert.ok(c.options.includes(choice));
            g.applyChoice(choice);
          }
          return true;
        }
      }
      return false;
    }

    let count = 0;
    for (let frame = 0; frame < 4000 * fps; frame++) {
      if (s.phase === 'over' || s.phase === 'clear') return s.phase === 'clear';
      if (s.phase === 'build') {
        for (;;) {
          if (mergeOne()) continue;
          if (s.gold < g.summonCost()) break;
          const kind = plan.next(count), at = pick(summonSpots(g), kind, 1);
          if (!at) break;
          const before = s.towers.length;
          g.summon(kind, at.gx, at.gy);
          assert.equal(s.towers.length, before + 1);
          assert.equal(s.towers.at(-1).kind, kind);
          count++;
        }
        g.rushWave();
      }
      g.update(1 / fps);
    }
    throw Error('전투 종료 시간 초과 S' + stage);
  } finally { Math.random = original; }
}

const lateStages = [21, 22, 23, 24, 25];

function measure(stage, pairs = 50) {
  assert.ok(lateStages.includes(stage));
  const cache = new Map();
  return plans.map(plan => {
    let count = 0;
    for (let i = 0; i < pairs; i++) {
      const seed30 = (Math.imul(0x9e3779b9, i + 1) + 567801) >>> 0;
      const seed60 = (Math.imul(0x9e3779b9, i + 77) + 9522176) >>> 0;
      if (play(stage, plan, seed30, 30, cache)) count++;
      if (play(stage, plan, seed60, 60, cache)) count++;
    }
    return count;
  });
}

if (require.main === module) {
  const stages = process.argv.length > 2 ? process.argv.slice(2).map(Number) : lateStages;
  for (const stage of stages) {
    const wins = measure(stage);
    const total = wins.reduce((a, b) => a + b, 0);
    console.log('S' + stage, plans.map((p, i) => p.name + ' ' + wins[i] + '/100').join(' · '),
      '전체', total + '/300', (total / 3).toFixed(1) + '%');
    if (total < 270) process.exitCode = 1;
  }
}

module.exports = { lateStages, measure };
