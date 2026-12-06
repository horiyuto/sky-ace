// 敵AI: 交戦・離脱・回避・防御機動・地形回避
import { Vector3 } from 'three';
import { clamp } from './util.js';
import { forwardOf, rightOf, steerToward, UP } from './flight.js';
import { GUN } from './weapons.js';

export const AREA_RADIUS = 10000;

export function createBrain(rng, skill = 0.5) {
  return {
    skill,
    state: 'engage',
    timer: 0,
    stateTime: rng.range(12, 22),
    jinkSide: rng.sign(),
    jinkTimer: 0,
    gunBurst: 0,
    gunCooldown: rng.range(1, 3),
    missileCooldown: rng.range(6, 12) * (1.3 - skill * 0.5),
    extendDir: new Vector3(),
    orbitSide: rng.sign(),
    altPref: rng.range(900, 2200),
  };
}

const _to = new Vector3();
const _des = new Vector3();
const _fwd = new Vector3();
const _tmp = new Vector3();
const _lead = new Vector3();

function setState(b, s, time) {
  b.state = s;
  b.timer = 0;
  b.stateTime = time;
}

/** ctx: { target, missiles, terrain, rng, shared: { missileCooldown } } */
export function aiStep(me, b, ctx, dt) {
  const out = { pitch: 0, roll: 0, yaw: 0, boost: false, brake: false, fireGun: false, fireMissile: false };
  const target = ctx.target;
  const rng = ctx.rng;
  b.timer += dt;
  b.gunCooldown -= dt;
  b.missileCooldown -= dt;
  const fwd = forwardOf(me, _fwd);
  const targetAlive = target && target.alive;

  // 1) 自分を狙うミサイルを察知したら回避
  const notice = 700 + 1500 * b.skill;
  let threat = null, threatDist = Infinity;
  for (const m of ctx.missiles) {
    if (m.dead || m.target !== me || !m.tracking) continue;
    const d = m.pos.distanceTo(me.pos);
    if (d < notice && d < threatDist) { threat = m; threatDist = d; }
  }
  if (threat && b.state !== 'evade') {
    setState(b, 'evade', rng.range(2.5, 4));
    b.jinkSide = rng.sign();
    b.hardBreak = rng.next() < 0.35 + 0.65 * b.skill;
    b.breakSide = 0;
  }

  // 2) 後ろに付かれたら防御機動
  if (targetAlive && (b.state === 'engage' || b.state === 'patrol')) {
    _to.subVectors(me.pos, target.pos);
    const d = _to.length();
    const tf = forwardOf(target, _tmp);
    if (d < 900 && tf.dot(_to) / d > 0.85 && rng.next() < dt * (0.6 + b.skill)) {
      setState(b, 'defend', rng.range(2.5, 4.5));
      b.jinkSide = rng.sign();
    }
  }

  switch (b.state) {
    case 'evade': {
      if (threat) {
        // ミサイルに対して直角方向へ、近い側にブレイク（少しミサイル側へ切り込む）
        _to.subVectors(threat.pos, me.pos).normalize();
        _des.crossVectors(_to, UP);
        if (_des.dot(fwd) < 0) _des.negate();
        _des.addScaledVector(_to, 0.25);
        _des.y = threat.pos.y > me.pos.y ? -0.3 : 0.3;
        _des.normalize();
      } else {
        _des.copy(fwd);
      }
      out.boost = true;
      if (b.timer > b.stateTime && !threat) setState(b, 'engage', rng.range(10, 20));
      break;
    }
    case 'defend': {
      b.jinkTimer -= dt;
      if (b.jinkTimer <= 0) { b.jinkSide *= -1; b.jinkTimer = rng.range(1.2, 2.2); }
      _des.crossVectors(fwd, UP).multiplyScalar(b.jinkSide).addScaledVector(fwd, 0.4);
      _des.y = rng.next() < 0.5 ? 0.25 : -0.1;
      _des.normalize();
      out.boost = true;
      if (b.timer > b.stateTime) setState(b, 'engage', rng.range(10, 20));
      break;
    }
    case 'extend': {
      _des.copy(b.extendDir);
      out.boost = true;
      if (b.timer > b.stateTime) setState(b, 'engage', rng.range(10, 20));
      break;
    }
    case 'patrol': {
      if (!targetAlive) { _des.copy(fwd); break; }
      // 目標の周囲を旋回しつつ距離を保つ
      _to.subVectors(target.pos, me.pos);
      const d = _to.length();
      _to.y = 0;
      _to.normalize();
      _des.crossVectors(_to, UP).multiplyScalar(b.orbitSide);
      _des.addScaledVector(_to, clamp((d - 2200) / 1500, -1, 1));
      _des.y = clamp((target.pos.y + (b.altPref - 1500) * 0.5 - me.pos.y) / 2000, -0.4, 0.4);
      _des.normalize();
      if (b.timer > b.stateTime) setState(b, 'engage', rng.range(12, 22));
      break;
    }
    default: {
      // engage: 見越し追尾
      if (!targetAlive) { _des.copy(fwd); break; }
      _to.subVectors(target.pos, me.pos);
      const d = _to.length();
      const tof = clamp(d / GUN.speed, 0, 2);
      _lead.copy(target.pos).addScaledVector(target.vel, tof * (0.6 + 0.4 * b.skill));
      _des.subVectors(_lead, me.pos).normalize();
      const toDir = _tmp.copy(_to).divideScalar(Math.max(d, 1));
      const angTo = Math.acos(clamp(fwd.dot(toDir), -1, 1));
      // 真正面ですれ違ったら一旦離脱して仕切り直す
      if (d < 350 && angTo > 1.6) {
        setState(b, 'extend', rng.range(2.5, 4.5));
        b.extendDir.copy(fwd).setY(clamp(fwd.y + rng.range(-0.15, 0.25), -0.3, 0.4)).normalize();
      }
      if (d > 2600) out.boost = true;
      else if (d < 500 && angTo < 0.5 && me.speed > target.speed + 20) out.brake = true;

      // 機銃
      const aimErr = Math.acos(clamp(fwd.dot(_des), -1, 1));
      if (b.gunBurst > 0) {
        b.gunBurst -= dt;
        out.fireGun = d < 1000;
      } else if (d < 750 && aimErr < 0.05 + (1 - b.skill) * 0.03 && b.gunCooldown <= 0) {
        b.gunBurst = rng.range(0.5, 1.1);
        b.gunCooldown = rng.range(2, 4);
      }
      // ミサイル
      if (d > 900 && d < 2300 && angTo < 0.3 && b.missileCooldown <= 0 && ctx.shared.missileCooldown <= 0) {
        out.fireMissile = true;
        b.missileCooldown = rng.range(11, 17) * (1.25 - b.skill * 0.4);
        ctx.shared.missileCooldown = rng.range(7, 11);
      }
      if (b.timer > b.stateTime && b.skill < 0.85) setState(b, 'patrol', rng.range(6, 11));
      break;
    }
  }

  // 3) 作戦空域の外に出たら戻る
  const r = Math.hypot(me.pos.x, me.pos.z);
  if (r > AREA_RADIUS * 0.85) {
    _tmp.set(-me.pos.x, 0, -me.pos.z).normalize();
    _des.lerp(_tmp, clamp((r - AREA_RADIUS * 0.85) / 1500, 0, 1)).normalize();
  }
  // 高度制限（上空に逃げすぎない）
  if (me.pos.y > 5500 && _des.y > 0) _des.y *= 0.2;

  // 4) 地形回避（最優先）
  const look = clamp(me.speed * 3.5, 400, 1400);
  _tmp.copy(me.pos).addScaledVector(fwd, look);
  const g1 = ctx.terrain.groundAt(_tmp.x, _tmp.z);
  _tmp.copy(me.pos).addScaledVector(fwd, look * 0.5);
  const g2 = ctx.terrain.groundAt(_tmp.x, _tmp.z);
  const g0 = ctx.terrain.groundAt(me.pos.x, me.pos.z);
  const clearance = me.pos.y + fwd.y * look - Math.max(g1, g2, g0);
  if (clearance < 350 || me.pos.y - g0 < 250) {
    _des.copy(fwd).setY(0).normalize();
    _des.y = 0.8;
    _des.normalize();
    out.fireGun = false;
  } else if (b.state === 'evade' && threat && b.hardBreak && threatDist < 450 + 300 * b.skill) {
    // 着弾直前: ミサイル側へ深くバンクして最大Gで引き続ける
    steerToward(me, _des, out, 0.75 + b.skill * 0.4);
    _to.subVectors(threat.pos, me.pos);
    const right = rightOf(me, _tmp);
    if (!b.breakSide) b.breakSide = Math.sign(right.dot(_to)) || 1;
    const side = b.breakSide;
    const upY = _lead.set(0, 1, 0).applyQuaternion(me.quat).y;
    const bank = Math.atan2(-right.y * side, upY); // ミサイル側への傾き
    out.roll = clamp((1.25 - bank) * 2.5, -1, 1) * side;
    out.pitch = 1;
    out.yaw = 0;
    return out;
  }

  steerToward(me, _des, out, 0.75 + b.skill * 0.4);
  return out;
}
