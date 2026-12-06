// アーケード飛行モデル: 失速なし、ピッチ/ロール/ヨーと加速・減速のみ
import { Vector3, Quaternion, Matrix4 } from 'three';
import { clamp } from './util.js';

export const FWD = new Vector3(0, 0, -1);
export const UP = new Vector3(0, 1, 0);
export const RIGHT = new Vector3(1, 0, 0);

export const PROFILES = {
  player: { pitchRate: 1.2, rollRate: 3.3, yawRate: 0.42, minSpeed: 85, cruise: 200, boostSpeed: 340, maxHp: 100, response: 7 },
  fighter: { pitchRate: 0.95, rollRate: 2.6, yawRate: 0.35, minSpeed: 85, cruise: 190, boostSpeed: 300, maxHp: 100, response: 5 },
  ace: { pitchRate: 1.15, rollRate: 3.1, yawRate: 0.4, minSpeed: 85, cruise: 210, boostSpeed: 335, maxHp: 260, response: 7 },
};

let nextId = 1;

export function createPlane({ kind = 'fighter', team = 'red', pos, dir, speed, name = '' } = {}) {
  const profile = PROFILES[kind] || PROFILES.fighter;
  const quat = new Quaternion();
  const d = (dir ? dir.clone() : FWD.clone()).normalize();
  quat.setFromUnitVectors(FWD, d);
  // 機体を水平に戻す（setFromUnitVectors は任意のロールを含みうる）
  levelRoll(quat);
  return {
    id: nextId++,
    kind,
    team,
    name,
    profile,
    pos: pos ? pos.clone() : new Vector3(),
    quat,
    vel: d.clone().multiplyScalar(speed ?? profile.cruise),
    speed: speed ?? profile.cruise,
    rates: new Vector3(), // x: pitch, y: yaw, z: roll（rad/s）
    hp: profile.maxHp,
    maxHp: profile.maxHp,
    alive: true,
    removed: false,
    wreck: null,
    g: 1,
    boost: false,
    brake: false,
    lastHitBy: null,
  };
}

const _q = new Quaternion();
const _v = new Vector3();
const _r = new Vector3();
const _u = new Vector3();
const _axisX = new Vector3(1, 0, 0);
const _axisY = new Vector3(0, 1, 0);
const _axisZ = new Vector3(0, 0, 1);
const _m = new Matrix4();

function levelRoll(quat) {
  const fwd = _v.copy(FWD).applyQuaternion(quat);
  if (Math.abs(fwd.y) > 0.99) return;
  const right = _r.copy(fwd).cross(UP).normalize();
  const up = _u.copy(right).cross(fwd).normalize();
  // ローカル基底: X=右, Y=上, Z=後ろ
  _m.makeBasis(right, up, fwd.negate());
  quat.setFromRotationMatrix(_m);
}

export function forwardOf(p, out = new Vector3()) { return out.copy(FWD).applyQuaternion(p.quat); }
export function upOf(p, out = new Vector3()) { return out.copy(UP).applyQuaternion(p.quat); }
export function rightOf(p, out = new Vector3()) { return out.copy(RIGHT).applyQuaternion(p.quat); }

/**
 * controls: { pitch, roll, yaw: -1..1（+ で機首上げ / 右ロール / 右ヨー）, boost, brake, assist }
 */
export function stepFlight(p, c, dt) {
  const prof = p.profile;
  const eff = clamp((p.speed - 40) / 130, 0.4, 1);
  let roll = clamp(c.roll || 0, -1, 1);
  const pitch = clamp(c.pitch || 0, -1, 1);
  const yaw = clamp(c.yaw || 0, -1, 1);

  // 操縦補助: ロール入力が無いときは緩やかに水平へ戻す
  if (c.assist && Math.abs(roll) < 0.08) {
    const r = rightOf(p, _r);
    const u = upOf(p, _u);
    if (u.y > 0.15) roll += clamp(r.y * 1.6, -0.45, 0.45);
  }

  const tPitch = pitch * prof.pitchRate * eff * (c.brake ? 1.2 : 1);
  const tYaw = yaw * prof.yawRate * eff;
  const tRoll = roll * prof.rollRate;
  const k = 1 - Math.exp(-dt * prof.response);
  p.rates.x += (tPitch - p.rates.x) * k;
  p.rates.y += (tYaw - p.rates.y) * k;
  p.rates.z += (tRoll - p.rates.z) * Math.min(1, k * 1.5);

  _q.setFromAxisAngle(_axisX, p.rates.x * dt);
  p.quat.multiply(_q);
  _q.setFromAxisAngle(_axisY, -p.rates.y * dt);
  p.quat.multiply(_q);
  _q.setFromAxisAngle(_axisZ, -p.rates.z * dt);
  p.quat.multiply(_q);
  p.quat.normalize();

  const fwd = forwardOf(p, _v);
  p.boost = !!c.boost;
  p.brake = !!c.brake && !c.boost;
  const target = p.boost ? prof.boostSpeed : p.brake ? prof.minSpeed + 25 : prof.cruise;
  const rate = p.boost ? 0.45 : p.brake ? 0.9 : 0.3;
  p.speed += (target - p.speed) * (1 - Math.exp(-rate * dt));
  p.speed -= 9.8 * fwd.y * dt * 0.85; // 上昇で減速・降下で加速
  p.speed -= Math.abs(p.rates.x) * 10 * dt * (p.speed / 200); // 旋回による減速
  p.speed = clamp(p.speed, prof.minSpeed, prof.boostSpeed + 90);

  p.vel.copy(fwd).multiplyScalar(p.speed);
  p.pos.addScaledVector(p.vel, dt);
  p.g = 1 + (p.speed * Math.abs(p.rates.x)) / 9.8 * 0.24; // 表示用にアーケード旋回率を実機相当のGへ換算
}

// 撃墜後の残骸: きりもみしながら落下
export function stepWreck(p, dt) {
  const w = p.wreck;
  w.t += dt;
  p.vel.y -= 9.8 * dt * 1.6;
  p.vel.multiplyScalar(1 - 0.15 * dt);
  p.pos.addScaledVector(p.vel, dt);
  _q.setFromAxisAngle(_axisZ, w.spin * dt);
  p.quat.multiply(_q);
  _q.setFromAxisAngle(_axisX, -0.6 * dt);
  p.quat.multiply(_q);
  p.quat.normalize();
}

const _l = new Vector3();
const _wu = new Vector3();
const _inv = new Quaternion();

/**
 * 目標方向へ向けるための操縦入力を作る（バンク＆プル）
 * out.offAngle に機首と目標方向のなす角を入れて返す
 */
export function steerToward(p, desiredDir, out = {}, aggress = 1) {
  _inv.copy(p.quat).invert();
  const l = _l.copy(desiredDir).normalize().applyQuaternion(_inv);
  const off = Math.acos(clamp(-l.z, -1, 1));
  out.offAngle = off;
  if (off < 0.14) {
    const wu = _wu.copy(UP).applyQuaternion(_inv);
    out.pitch = clamp(l.y * 7 * aggress, -1, 1);
    out.yaw = clamp(l.x * 7, -1, 1);
    out.roll = clamp(wu.x * 1.5 + l.x * 4, -1, 1);
  } else {
    const rollErr = Math.atan2(l.x, l.y);
    if (Math.abs(rollErr) > 2.5 && off < 0.5) {
      // 目標が少し下: 押し込みで合わせる
      out.roll = clamp(-l.x * 3, -1, 1);
      out.pitch = clamp(l.y * 4, -1, 0);
    } else {
      out.roll = clamp(rollErr * 2.6, -1, 1);
      out.pitch = clamp(off * 2.2 * aggress, 0, 1) * clamp(1.25 - Math.abs(rollErr) / 1.1, 0, 1);
    }
    out.yaw = clamp(l.x * 2, -1, 1) * 0.5;
  }
  return out;
}
