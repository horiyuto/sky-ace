import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tiltAngles, tiltToControls, stickToControls, keysToControls, loadSettings } from '../src/input.js';

const DEG = Math.PI / 180;
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

// 横持ち(画面回転90°)で画面を40°寝かせて構えたときの端末値は beta=0, gamma=-50
test('横持ちの構え角を画面基準の前後・左右の傾きに変換する', () => {
  const a = tiltAngles(0, -50, 90);
  near(a.pitch, 40 * DEG);
  near(a.roll, 0);
  const b = tiltAngles(0, 50, 270);
  near(b.pitch, 40 * DEG);
  near(b.roll, 0);
});

test('傾き: 画面の上側を奥へ倒すと下へ、手前に起こすと上へ、右側を下げると右へ動く', () => {
  const neutral = 40 * DEG;
  assert.ok(tiltToControls(0, -30, 90, neutral).y < -0.3);
  assert.ok(tiltToControls(0, -70, 90, neutral).y > 0.3);
  assert.ok(tiltToControls(0, -30, 90, neutral, { invert: true }).y > 0.3);
  assert.equal(tiltToControls(0, -50, 90, neutral).y, 0);
  assert.ok(tiltToControls(15, -50, 90, neutral).x > 0.2);
  assert.ok(tiltToControls(-15, -50, 90, neutral).x < -0.2);
  assert.ok(tiltToControls(-15, 50, 270, neutral).x > 0.2);
  assert.equal(tiltToControls(1, -50, 90, neutral).x, 0, 'deadzone');
  assert.equal(Math.abs(tiltToControls(60, -50, 90, neutral).x), 1);
});

test('スティック: 倒した方向へそのまま動き（上で上へ）、不感帯と上限があり、反転もできる', () => {
  const R = 60;
  assert.ok(stickToControls(0, -40, R).y > 0.3, '上に倒すと上へ');
  assert.ok(stickToControls(0, 40, R).y < -0.3);
  assert.ok(stickToControls(40, 0, R).x > 0.3);
  assert.ok(stickToControls(-40, 0, R).x < -0.3);
  assert.deepEqual([stickToControls(2, -2, R).y, stickToControls(2, -2, R).x].map(Math.abs), [0, 0]);
  near(stickToControls(0, -500, R).y, 1);
  assert.ok(stickToControls(0, -40, R, { invert: true }).y < -0.3);
});

test('キーボード: W/↑で上、A/←で左、Space で射撃、F で長押しロック', () => {
  const keys = (...k) => new Set(k);
  assert.deepEqual(keysToControls(keys('KeyW', 'KeyA')), { x: -1, y: 1, fire: false, lock: false });
  assert.deepEqual(keysToControls(keys('ArrowDown', 'ArrowRight', 'Space', 'KeyF')), { x: 1, y: -1, fire: true, lock: true });
  assert.equal(keysToControls(keys('KeyW'), { invert: true }).y, -1);
  assert.equal(keysToControls(keys('KeyA', 'KeyD')).x, 0);
});

test('設定は壊れた値を既定値に戻し、PC では自動連射が既定でオフ', () => {
  const storage = (value) => () => ({ getItem: () => value });
  const s = loadSettings(storage('{"mode":"fly","invert":"yes","quality":"ultra","musicVolume":"high","autoFire":true}'));
  assert.deepEqual(s, { mode: 'stick', invert: false, autoFire: true, quality: 'auto', sound: true, musicVolume: 'high', isTouch: false });
  assert.equal(loadSettings(storage(null)).autoFire, false);
  assert.equal(loadSettings(storage('not json')).mode, 'stick');
});
