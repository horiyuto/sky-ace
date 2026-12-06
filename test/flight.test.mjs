import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { createPlane, stepFlight, rightOf, PROFILES } from '../src/flight.js';

const DT = 1 / 60;
const level = () => createPlane({ kind: 'player', team: 'blue', pos: new Vector3(0, 2000, 0), dir: new Vector3(0, 0, -1) });

function fly(p, c, sec) {
  for (let t = 0; t < sec; t += DT) stepFlight(p, c, DT);
}

test('機首上げ入力で上昇し、機首下げ入力で降下する', () => {
  const up = level();
  fly(up, { pitch: 1 }, 1.5);
  assert.ok(up.pos.y > 2050, `climb: ${up.pos.y}`);
  assert.ok(up.vel.y > 0);

  const down = level();
  fly(down, { pitch: -1 }, 1.5);
  assert.ok(down.pos.y < 1950, `dive: ${down.pos.y}`);
  assert.ok(down.vel.y < 0);
});

test('右ロール入力で右翼が下がる', () => {
  const p = level();
  fly(p, { roll: 1 }, 0.4);
  assert.ok(rightOf(p).y < -0.2, `right wing y: ${rightOf(p).y}`);
});

test('操縦補助はロール入力がないとき機体を水平に戻す', () => {
  const p = level();
  fly(p, { roll: 1 }, 0.3);
  const banked = Math.abs(rightOf(p).y);
  fly(p, { assist: true }, 4);
  assert.ok(Math.abs(rightOf(p).y) < banked * 0.3, `${rightOf(p).y} vs ${banked}`);
});

test('速度は機体性能の範囲に収まり、ブーストで加速する', () => {
  const prof = PROFILES.player;
  const p = level();
  fly(p, { boost: true }, 6);
  assert.ok(p.speed > prof.cruise + 60, `boost speed: ${p.speed}`);

  const q = level();
  const inputs = [{ pitch: 1, brake: true }, { pitch: -1, boost: true }, { roll: 1, pitch: 1 }, {}];
  for (let i = 0; i < 1200; i++) {
    stepFlight(q, inputs[Math.floor(i / 90) % inputs.length], DT);
    assert.ok(q.speed >= prof.minSpeed && q.speed <= prof.boostSpeed + 90, `speed out of range: ${q.speed}`);
  }
});
