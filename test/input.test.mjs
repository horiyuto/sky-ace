import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tiltAngles, tiltToControls, stickToControls } from '../src/input.js';

const DEG = Math.PI / 180;
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

// 横持ち(画面回転90°)で画面を40°寝かせて構えたときの端末値は beta=0, gamma=-50
test('横持ちの構え角を画面基準のピッチ・ロールに変換する', () => {
  const a = tiltAngles(0, -50, 90);
  near(a.pitch, 40 * DEG);
  near(a.roll, 0);
  const b = tiltAngles(0, 50, 270);
  near(b.pitch, 40 * DEG);
  near(b.roll, 0);
});

test('傾き: 画面の上側を奥へ倒すと機首下げ、手前に起こすと機首上げ', () => {
  const neutral = 40 * DEG;
  assert.ok(tiltToControls(0, -30, 90, neutral).pitch < -0.3);
  assert.ok(tiltToControls(0, -70, 90, neutral).pitch > 0.3);
  assert.ok(tiltToControls(0, -30, 90, neutral, { invert: true }).pitch > 0.3);
  assert.equal(tiltToControls(0, -50, 90, neutral).pitch, 0);
});

test('傾き: 画面の右側を下げると右ロール（両方の横向き）', () => {
  const neutral = 40 * DEG;
  assert.ok(tiltToControls(15, -50, 90, neutral).roll > 0.2);
  assert.ok(tiltToControls(-15, -50, 90, neutral).roll < -0.2);
  assert.ok(tiltToControls(-15, 50, 270, neutral).roll > 0.2);
  assert.equal(tiltToControls(1, -50, 90, neutral).roll, 0, 'deadzone');
  assert.equal(Math.abs(tiltToControls(60, -50, 90, neutral).roll), 1);
});

test('スティック: 下に引くと機首上げ、右で右ロール、不感帯と上限がある', () => {
  const R = 60;
  assert.ok(stickToControls(0, 40, R).pitch > 0.3);
  assert.ok(stickToControls(0, -40, R).pitch < -0.3);
  assert.ok(stickToControls(40, 0, R).roll > 0.3);
  assert.deepEqual([stickToControls(2, -2, R).pitch, stickToControls(2, -2, R).roll].map(Math.abs), [0, 0]);
  near(stickToControls(0, 500, R).pitch, 1);
  assert.ok(stickToControls(0, 40, R, { invert: true }).pitch < -0.3);
});
