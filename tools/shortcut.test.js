const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./sim');

// 입구 좌표로 식별해야 레인 순서가 바뀌어도 엉뚱한 길에 보정이 걸린 것을 잡는다.
const shortcuts = {
  21: { x: -1, y: 10, length: 17, speed: 0.60 },
  23: { x: 11, y: 10, length: 19, speed: 0.85 },
};

test('21·23탄의 짧은 길에서만 체력과 속도를 보정하고 서리 감속을 별도로 적용한다', () => {
  const g = load();
  const seen = new Set();
  g.state.wave = 30;
  for (const kind of Object.keys(g.ENEMY)) {
    g.loadStage(0);
    g.spawnEnemy(kind);
    const speed = g.enemySpeed(g.state.enemies.pop());
    for (const [i, stage] of g.STAGES.entries()) {
      g.loadStage(i);
      const entry = shortcuts[i + 1];
      const baseHp = g.ENEMY[kind].hp * g.waveHp(g.state.wave) * stage.hpMult;
      for (let lane = 0; lane < g.lanes.length; lane++) {
        g.spawnEnemy(kind);
        const enemy = g.state.enemies.pop();
        assert.equal(enemy.lane, lane);
        const adjusted = entry && enemy.x === entry.x && enemy.y === entry.y;
        if (adjusted) {
          assert.equal(g.laneLen(lane), entry.length);
          seen.add(i + 1);
        }
        const label = 'S' + (i + 1) + ' lane ' + lane + ' ' + kind;
        assert.equal(enemy.hp, baseHp * (adjusted ? 0.5 : 1), label);
        assert.equal(enemy.maxHp, enemy.hp, label);
        const expected = speed * (adjusted ? entry.speed : 1);
        assert.ok(Math.abs(g.enemySpeed(enemy) - expected) < 1e-10, label);
        enemy.slowAmt = 0.55;
        assert.ok(Math.abs(g.enemySpeed(enemy) - expected * 0.45) < 1e-10, label);
      }
    }
  }
  assert.deepEqual([...seen], [21, 23]);
});
