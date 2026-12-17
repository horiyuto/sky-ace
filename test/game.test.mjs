import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { Game, DT, OUT_OF_AREA_LIMIT } from '../src/game.js';
import { createTerrain } from '../src/terrain.js';
import { DUSK, rankFor } from '../src/mission.js';

const terrain = createTerrain({ seed: 7 });

function runUntilEnd(g, maxTime = 700, input = {}) {
  while (!g.ended && g.time < maxTime) g.step(DT, input);
  return g.result;
}

test('自動操縦で全機撃墜するとミッション成功になる', () => {
  const g = new Game({ seed: 1, terrain, autopilot: true, invulnerable: true });
  const r = runUntilEnd(g);
  assert.ok(r, 'mission should end');
  assert.equal(r.success, true);
  assert.equal(r.kills, r.total);
  assert.equal(r.total, 8);
  assert.ok(['S', 'A', 'B', 'C'].includes(r.rank));
  assert.ok(r.score > 0);
  assert.ok(r.missilesUsed > 0);
});

test('薄暮迎撃は3波を完了して成功し、再挑戦は最初の2機から始まる', () => {
  const g = new Game({ seed: 1, terrain, mission: DUSK, autopilot: true, invulnerable: true });
  const result = runUntilEnd(g);
  assert.equal(result.success, true);
  assert.deepEqual(g.waveSpawned.map(w => w.length), [2, 3, 3]);
  assert.equal(result.kills, 8);
  assert.ok(result.time < 420);
  g.reset();
  assert.equal(g.enemies.length, 2);
  assert.equal(g.waveIndex, 0);
  assert.equal(g.kills, 0);
});

test('撃墜されるとミッション失敗になり、結果が出る', () => {
  const g = new Game({ seed: 2, terrain });
  g.step(DT, {});
  g.damage(g.player, 999, null, 'missile');
  g.step(DT, {});
  assert.equal(g.phase, 'failed');
  assert.equal(g.ended, false, 'result waits for the end timer');
  const r = runUntilEnd(g, 10);
  assert.equal(r.success, false);
  assert.equal(r.reason, '撃墜された');
  assert.equal(r.rank, '-');
  const types = [];
  for (const e of g.drainEvents()) types.push(e.type);
  assert.ok(types.includes('result'));
});

test('作戦空域を離れ続けると失敗になる', () => {
  const g = new Game({ seed: 3, terrain, invulnerable: true });
  g.player.pos.set(12500, 3000, 0);
  const r = runUntilEnd(g, OUT_OF_AREA_LIMIT + 5);
  assert.ok(r, 'mission should end');
  assert.equal(r.success, false);
  assert.equal(r.reason, '作戦空域から離脱した');
});

test('同じシードなら同じ結果になる（再挑戦の再現性）', () => {
  const a = runUntilEnd(new Game({ seed: 5, terrain, autopilot: true, invulnerable: true }));
  const b = runUntilEnd(new Game({ seed: 5, terrain, autopilot: true, invulnerable: true }));
  assert.deepEqual(a, b);
});

test('ミサイル発射で残弾が減る', () => {
  const g = new Game({ seed: 4, terrain });
  const before = g.weapons.missiles;
  g.requestMissile();
  g.step(DT, {});
  assert.equal(g.weapons.missiles, before - 1);
  assert.ok(g.missiles.some((m) => m.team === 'blue'));
});

test('ランクは失敗時に付かない', () => {
  assert.equal(rankFor(99999, false), '-');
  assert.equal(rankFor(13000, true), 'S');
  assert.equal(rankFor(0, true), 'C');
});

test('プレイヤーは機首方向へ飛び始める', () => {
  const g = new Game({ seed: 1, terrain });
  const start = g.player.pos.clone();
  for (let i = 0; i < 60; i++) g.step(DT, {});
  const moved = new Vector3().subVectors(g.player.pos, start);
  assert.ok(moved.z < -150, `moved: ${moved.z}`);
});
