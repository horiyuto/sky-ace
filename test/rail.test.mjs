import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { createRail } from '../src/rail.js';
import { createStageTerrain } from '../src/terrain.js';
import { STAGES } from '../src/stage.js';
import { PLAYER } from '../src/game.js';
import { terrainColumns, terrainIndex, TERRAIN_DETAIL } from '../src/render/terrainmesh.js';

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

test('地形メッシュは崖の立ち上がる範囲を細かく分割し、1チャンクの頂点数は16bitインデックスに収まる', () => {
  for (const detail of Object.keys(TERRAIN_DETAIL)) {
    const xs = terrainColumns(detail);
    assert.ok(xs.includes(0), `${detail}: 中心の列がある`);
    for (let i = 0; i < xs.length; i++) assert.ok(Math.abs(xs[i] + xs[xs.length - 1 - i]) < 1e-9, `${detail}: 左右対称`);
    for (let i = 1; i < xs.length; i++) assert.ok(xs[i] > xs[i - 1], `${detail}: 単調増加`);
    assert.ok(xs.length * TERRAIN_DETAIL[detail].rows < 65536, `${detail}: 頂点数`);
  }
  // 崖（レール中心から 70〜680m）の横方向の間隔。以前は約45m間隔で角ばって見えた
  const maxGap = (detail) => {
    const xs = terrainColumns(detail);
    let gap = 0;
    for (let i = 1; i < xs.length; i++) if (xs[i - 1] >= 70 && xs[i] <= 680) gap = Math.max(gap, xs[i] - xs[i - 1]);
    return gap;
  };
  assert.ok(maxGap('high') <= 6, `high: ${maxGap('high')}`);
  assert.ok(maxGap('medium') <= 10, `medium: ${maxGap('medium')}`);
});

test('遠くの地形を間引いても、面の向きがそろい、穴やすき間がない', () => {
  for (const detail of Object.keys(TERRAIN_DETAIL)) {
    const rows = TERRAIN_DETAIL[detail].rows, cols = terrainColumns(detail).length;
    const { index, ranges } = terrainIndex(rows, cols);
    assert.equal(ranges[0].count, (rows - 1) * (cols - 1) * 6, `${detail}: いちばん近くは間引かない`);
    for (let l = 1; l < ranges.length; l++) assert.ok(ranges[l].count < ranges[l - 1].count, `${detail} L${l}: 遠いほど三角形が少ない ${ranges[l].count} / ${ranges[l - 1].count}`);
    if (detail === 'high') assert.ok(ranges[2].count < ranges[0].count / 8, `high: 最も遠い詳細度は大きく減らす ${ranges[2].count} / ${ranges[0].count}`);
    for (const { start, count } of ranges) {
      let area = 0;
      const edges = new Set();
      for (let t = start; t < start + count; t += 3) {
        const v = [index[t], index[t + 1], index[t + 2]].map((k) => [k % cols, Math.floor(k / cols)]);
        const a = (v[1][0] - v[0][0]) * (v[2][1] - v[0][1]) - (v[2][0] - v[0][0]) * (v[1][1] - v[0][1]);
        assert.ok(a > 0, `${detail}: 裏返った三角形がない`);
        area += a / 2;
        for (let e = 0; e < 3; e++) {
          const p = v[e], q = v[(e + 1) % 3];
          if (p[1] === q[1] && Math.abs(p[0] - q[0]) === 1) edges.add(`${p[1]}:${Math.min(p[0], q[0])}`);
        }
      }
      assert.equal(area, (rows - 1) * (cols - 1), `${detail}: チャンク全体をすき間なく覆う`);
      // 隣のチャンクと接する最初と最後の行は、どの詳細度でも全部の列を通る
      for (const r of [0, rows - 1]) for (let i = 0; i < cols - 1; i++) assert.ok(edges.has(`${r}:${i}`), `${detail}: 行${r} 列${i}`);
    }
  }
});
