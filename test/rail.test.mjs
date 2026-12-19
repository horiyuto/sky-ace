import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { createRail } from '../src/rail.js';
import { createStageTerrain } from '../src/terrain.js';
import { STAGES } from '../src/stage.js';
import { PLAYER } from '../src/game.js';

test('レール座標の左右オフセットは進行方向と直交し、距離が保たれる', () => {
  const rail = createRail(STAGES[0].rail);
  const f = rail.frame(3333);
  for (const s of [0, 1500, 3333, 9000]) {
    rail.frame(s, f);
    const center = rail.toWorld(s, 0, 40);
    const side = rail.toWorld(s, 25, 40);
    const off = new Vector3().subVectors(side, center);
    assert.ok(Math.abs(off.length() - 25) < 1e-6);
    assert.ok(Math.abs(off.dot(f.fwd)) < 1e-6);
    assert.ok(Math.abs(f.fwd.length() - 1) < 1e-9 && f.fwd.z < 0, '奥(-Z)へ進む');
  }
});

for (const stage of STAGES) {
  test(`${stage.title}: 自機の通り道に地形が出っ張らない`, () => {
    const terrain = createStageTerrain(stage);
    let max = -Infinity;
    for (let s = -500; s <= stage.bossAt + 9000; s += 25) {
      for (let x = -72; x <= 72; x += 8) max = Math.max(max, terrain.heightAt(s, x));
    }
    assert.ok(max < PLAYER.minY - 4, `max height in corridor: ${max}`);
  });
}
