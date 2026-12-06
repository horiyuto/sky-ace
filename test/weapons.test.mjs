import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { createPlane, stepFlight } from '../src/flight.js';
import { createMissile, stepMissile, createTargeting, updateTargeting, LOCK } from '../src/weapons.js';

const DT = 1 / 60;
const ground = () => -1000;
const player = () => createPlane({ kind: 'player', team: 'blue', pos: new Vector3(0, 2000, 0), dir: new Vector3(0, 0, -1) });

function runMissile(m, target, sec = 8) {
  for (let t = 0; t < sec && !m.dead; t += DT) {
    stepFlight(target, {}, DT);
    const hit = stepMissile(m, DT, ground);
    if (hit) return hit;
  }
  return null;
}

test('ロックしたミサイルは横切る非機動目標に命中する', () => {
  const shooter = player();
  const target = createPlane({ pos: new Vector3(-400, 2000, -1600), dir: new Vector3(1, 0, 0) });
  const m = createMissile(shooter, target);
  assert.equal(runMissile(m, target), target);
  assert.equal(m.result, 'hit');
});

test('目標なしのミサイルは追尾せず期限切れになる', () => {
  const shooter = player();
  const target = createPlane({ pos: new Vector3(3000, 2000, 0), dir: new Vector3(1, 0, 0) });
  const m = createMissile(shooter, null);
  assert.equal(runMissile(m, target), null);
  assert.equal(m.result, 'expired');
});

test('前方の敵は一定時間でロックオンし、範囲外ではロックしない', () => {
  const p = player();
  const near = createPlane({ pos: new Vector3(0, 2000, -1500), dir: new Vector3(0, 0, -1) });
  const st = createTargeting();
  updateTargeting(st, p, [near], DT);
  assert.equal(st.target, near);
  assert.equal(st.locked, false);
  for (let t = 0; t < LOCK.time + 0.1; t += DT) updateTargeting(st, p, [near], DT);
  assert.equal(st.locked, true);

  const far = createPlane({ pos: new Vector3(0, 2000, -(LOCK.range + 500)), dir: new Vector3(0, 0, -1) });
  const st2 = createTargeting();
  for (let t = 0; t < 2; t += DT) updateTargeting(st2, p, [far], DT);
  assert.equal(st2.target, far);
  assert.equal(st2.locked, false);
});
