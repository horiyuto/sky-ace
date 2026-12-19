import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game, DT, PLAYER, LOCKON, DAMAGE } from '../src/game.js';
import { STAGES } from '../src/stage.js';
import { createEnemy, spawnShot } from '../src/enemies.js';
import { createAutopilot } from '../src/autopilot.js';

// スクリプト・障害物・アイテムのない練習用ステージ
const EMPTY = { ...STAGES[0], script: [], obstacles: [], items: [], bossAt: 1e9 };

function run(g, sec, input = {}) {
  const n = Math.round(sec / DT);
  for (let i = 0; i < n && !g.ended; i++) g.step(DT, typeof input === 'function' ? input(g) : input);
}

function drone(g, rel, x = 0, y = 46, extra = {}) {
  return g.addEnemy(createEnemy(g, { kind: 'drone', rel, x, y, enter: 0, ...extra }));
}

function events(g) {
  return g.drainEvents();
}

test('自機は奥へ自動で進み、上に倒すと上へ、左に倒すと左へ動いて範囲内に収まる', () => {
  const g = new Game({ stage: EMPTY });
  const p = g.player;
  const y0 = p.y;
  run(g, 0.5, { y: 1 });
  assert.ok(p.y > y0 + 10, `y: ${p.y}`);
  run(g, 3, { y: 1, x: -1 });
  assert.equal(p.y, PLAYER.maxY);
  assert.equal(p.x, PLAYER.minX);
  run(g, 3, { y: -1, x: 1 });
  assert.equal(p.y, PLAYER.minY);
  assert.equal(p.x, PLAYER.maxX);
  assert.ok(Math.abs(p.s - EMPTY.railSpeed * g.time) < 1e-6);
});

test('照準の少し横にいる敵にも弾が吸い寄せられて当たり、照準から大きく外れた敵には当たらない', () => {
  const g = new Game({ stage: EMPTY });
  const near = drone(g, 320, 12);
  const far = drone(g, 320, -58, 46);
  run(g, 1.2, { fire: true });
  assert.equal(near.alive, false);
  assert.equal(far.alive, true);
  assert.equal(g.kills, 1);
  assert.ok(g.shotsHit >= 1 && g.shotsHit <= g.shotsFired);
});

test('続けて撃墜するとチェインが伸びて得点が倍増し、間が空くと途切れる', () => {
  const g = new Game({ stage: EMPTY });
  drone(g, 200);
  drone(g, 260);
  drone(g, 320);
  run(g, 1.5, { fire: true });
  const kills = events(g).filter((e) => e.type === 'kill');
  assert.deepEqual(kills.map((k) => k.chain), [1, 2, 3]);
  assert.equal(g.score, 100 * 1 + 100 * 2 + 100 * 3);
  run(g, 3);
  drone(g, 200);
  run(g, 1, { fire: true });
  assert.equal(events(g).find((e) => e.type === 'kill').chain, 1);
});

test('ロール中は迫る敵弾を弾き、ロールしなければ被弾する。ロール直後は連続で出せない', () => {
  const shoot = (g) => spawnShot(g, { s: g.player.s + 120, x: g.player.x, y: g.player.y }, [-1, 0, 0], 170);
  const hit = new Game({ stage: EMPTY });
  shoot(hit);
  run(hit, 1.2);
  assert.equal(hit.player.shield, PLAYER.maxShield - 7);

  const dodge = new Game({ stage: EMPTY });
  shoot(dodge);
  const rel = () => dodge.enemyShots[0].s - dodge.player.s;
  while (dodge.enemyShots.length && rel() > 14) dodge.step(DT, {});
  run(dodge, 1, (g) => ({ roll: g.player.roll.t < 0 && g.player.roll.cd === 0 && g.time < 1 }));
  assert.equal(dodge.player.shield, PLAYER.maxShield);
  assert.ok(events(dodge).some((e) => e.type === 'deflect'));

  const g = new Game({ stage: EMPTY });
  g.step(DT, { roll: true });
  run(g, 0.6);
  assert.equal(g.player.roll.t, -1);
  assert.ok(g.player.roll.cd > 0);
  g.step(DT, { roll: true });
  assert.equal(g.player.roll.t, -1, 'クールダウン中はロールしない');
});

test('MSL長押しで照準内の敵を複数ロックし、離すと誘導ミサイルでまとめて撃墜してボーナス', () => {
  const g = new Game({ stage: EMPTY });
  const targets = [drone(g, 420, -14, 40), drone(g, 430, 0, 52), drone(g, 440, 14, 40)];
  run(g, 0.5, { lock: true });
  assert.equal(g.locks.length, 3);
  g.step(DT, {});
  assert.equal(g.missiles.length, 3);

  // 発射後しばらくはロックできない
  const later = drone(g, 400, 30, 60);
  run(g, 0.3, { lock: true });
  assert.equal(g.locks.length, 0);
  assert.ok(g.missileCd > 0 && LOCKON.cooldown > 0.3);

  run(g, 2.2);
  assert.ok(targets.every((e) => !e.alive));
  assert.equal(later.alive, true);
  const multi = events(g).find((e) => e.type === 'multi');
  assert.deepEqual([multi.count, multi.bonus], [3, 900]);
});

test('障害物にぶつかると一度だけシールドが減って押し出され、ゲートの穴を抜ければ無傷', () => {
  const pillar = new Game({ stage: { ...EMPTY, obstacles: [{ type: 'pillar', s: 150, x: 0, r: 12, top: 200 }] } });
  run(pillar, 3);
  assert.equal(pillar.player.shield, PLAYER.maxShield - DAMAGE.crash);
  assert.equal(events(pillar).filter((e) => e.type === 'crash').length, 1);
  assert.ok(Math.abs(pillar.player.x) > 5, '横へ押し出される');

  const gate = (gx, gy) => new Game({ stage: { ...EMPTY, obstacles: [{ type: 'gate', s: 150, gx, gy, gw: 46, gh: 34, d: 8 }] } });
  const through = gate(0, 46);
  run(through, 3);
  assert.equal(through.player.shield, PLAYER.maxShield);
  const wall = gate(40, 75);
  run(wall, 3);
  assert.equal(wall.player.shield, PLAYER.maxShield - DAMAGE.crash);
});

test('修理アイテムでシールドが回復し、パワーアップで弾が2連になる', () => {
  const g = new Game({ stage: { ...EMPTY, items: [{ s: 100, kind: 'repair', x: 0, y: 46 }, { s: 200, kind: 'power', x: 0, y: 46 }] } });
  g.player.shield = 50;
  run(g, 2.5);
  assert.equal(g.player.shield, 80);
  assert.equal(g.player.power, 2);
  g.step(DT, { fire: true });
  assert.equal(g.shots.length, 2);
});

test('撃墜した敵が落としたアイテムは、自機の横に離れていても置いていかれず寄ってきて取れる', () => {
  const g = new Game({ stage: EMPTY });
  g.player.shield = 40;
  const e = drone(g, 20, 35, 70, { drop: 'repair' });
  g.killEnemy(e, 'shot');
  events(g);
  run(g, 3);
  assert.equal(g.player.shield, 70);
  assert.ok(events(g).some((ev) => ev.type === 'item' && ev.kind === 'repair'));
});
test('シールドが尽きると失敗になり、ボス戦からの再開はボスの直前から始まる', () => {
  const g = new Game({ stage: STAGES[0] });
  g.hurt(999, 'shot');
  assert.equal(g.phase, 'failed');
  run(g, 4);
  assert.equal(g.result.success, false);
  assert.equal(g.result.reason, 'シールドが尽きた');
  assert.equal(g.result.rank, '-');

  const b = new Game({ stage: STAGES[0], fromBoss: true });
  assert.equal(b.player.s, STAGES[0].bossAt - 450);
  assert.ok(events(b).some((e) => e.type === 'notice' && e.id === 'checkpoint'));
  run(b, 4);
  assert.equal(b.enemies.length, 0, 'ボスより前の敵は出ない');
  run(b, 1);
  assert.equal(b.phase, 'boss');
  assert.ok(b.boss.parts.length >= 4);
});

for (const stage of STAGES) {
  test(`${stage.title}: 狙って動けば最後までクリアでき、動かずに撃つだけでは撃墜される`, () => {
    const g = new Game({ seed: 1, stage, autopilot: createAutopilot() });
    run(g, 400);
    const r = g.result;
    assert.ok(r, 'ステージが終わる');
    assert.equal(r.success, true);
    assert.equal(r.reachedBoss, true);
    assert.ok(r.kills >= r.total * 0.9, `${r.kills}/${r.total}`);
    assert.ok(['S', 'A', 'B', 'C'].includes(r.rank));
    assert.ok(r.time > 100 && r.time < 240, `time: ${r.time}`);

    const idle = new Game({ seed: 1, stage, autopilot: () => ({ fire: true }) });
    run(idle, 400);
    assert.equal(idle.result.success, false);
    assert.equal(idle.result.reachedBoss, false);
  });
}

test('同じシードなら同じ結果になる（再挑戦の再現性）', () => {
  const play = () => {
    const g = new Game({ seed: 5, stage: STAGES[1], autopilot: createAutopilot({ skill: 0.6 }) });
    run(g, 400);
    return g.result;
  };
  assert.deepEqual(play(), play());
});
