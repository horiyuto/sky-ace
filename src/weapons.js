// 武装: 機銃弾・ミサイル（リード追尾）・ロックオン
import { Vector3 } from 'three';
import { clamp } from './util.js';
import { forwardOf } from './flight.js';

export const GUN = {
  speed: 1100,
  life: 1.4,
  interval: 1 / 14,
  playerDamage: 7,
  enemyDamage: 1.2,
  playerRadius: 11, // プレイヤーの弾は当たりやすく
  enemyRadius: 6,
};

export const MISSILE = {
  maxSpeed: 560,
  accel: 380,
  life: 7.5,
  turnRate: 2.35, // rad/s
  seekerCone: 0.95, // これ以上目標が外れると追尾を失う
  fuse: 14,
  playerDamage: 110,
  enemyDamage: 20,
  enemyTurnRate: 1.2,
  enemySeekerCone: 0.8,
  lead: 0.9, // 目標の未来位置をどこまで先読みするか
  enemyLead: 0.45, // 敵ミサイルは先読みが甘く、タイミング良く旋回すれば振り切れる
};

export const LOCK = {
  range: 2600,
  cone: 0.42, // rad（約24度）
  time: 0.55,
  autoSwitchDelay: 0.6,
};

const _a = new Vector3();
const _b = new Vector3();
const _c = new Vector3();
const _d = new Vector3();

// 線分 p0→p1 と点 c の最短距離の二乗
export function segPointDist2(p0, p1, c) {
  const ab = _a.subVectors(p1, p0);
  const ac = _b.subVectors(c, p0);
  const len2 = ab.lengthSq();
  const t = len2 > 0 ? clamp(ac.dot(ab) / len2, 0, 1) : 0;
  return _c.copy(p0).addScaledVector(ab, t).distanceToSquared(c);
}

export function createBullet(shooter, spread, rng) {
  const fwd = forwardOf(shooter, new Vector3());
  if (spread) {
    fwd.x += (rng() - 0.5) * spread;
    fwd.y += (rng() - 0.5) * spread;
    fwd.z += (rng() - 0.5) * spread;
    fwd.normalize();
  }
  const pos = shooter.pos.clone().addScaledVector(fwd, 12);
  const vel = fwd.multiplyScalar(GUN.speed).add(shooter.vel);
  return { pos, prev: pos.clone(), vel, life: GUN.life, team: shooter.team, owner: shooter, dead: false };
}

export function createMissile(shooter, target, side = 1) {
  const fwd = forwardOf(shooter, new Vector3());
  const right = new Vector3(1, 0, 0).applyQuaternion(shooter.quat);
  const down = new Vector3(0, -1, 0).applyQuaternion(shooter.quat);
  const pos = shooter.pos.clone().addScaledVector(right, 3.2 * side).addScaledVector(down, 1.2);
  const isPlayer = shooter.team === 'blue';
  return {
    id: Math.random(),
    pos,
    prev: pos.clone(),
    dir: fwd,
    speed: shooter.speed,
    target: target || null,
    tracking: !!target,
    team: shooter.team,
    owner: shooter,
    life: MISSILE.life,
    age: 0,
    turnRate: isPlayer ? MISSILE.turnRate : MISSILE.enemyTurnRate,
    seekerCone: isPlayer ? MISSILE.seekerCone : MISSILE.enemySeekerCone,
    lead: isPlayer ? MISSILE.lead : MISSILE.enemyLead,
    damage: isPlayer ? MISSILE.playerDamage : MISSILE.enemyDamage,
    dead: false,
    result: null, // 'hit' | 'miss' | 'ground' | 'expired'
  };
}

/** ミサイルを1ステップ進める。命中した場合は目標を返す */
export function stepMissile(m, dt, groundAt) {
  m.age += dt;
  m.life -= dt;
  m.prev.copy(m.pos);
  m.speed = Math.min(MISSILE.maxSpeed, m.speed + MISSILE.accel * dt);
  const t = m.target;
  if (m.tracking && t && t.alive) {
    const los = _d.subVectors(t.pos, m.pos);
    const dist = los.length();
    const closing = Math.max(150, m.speed - t.vel.dot(los) / Math.max(dist, 1));
    const tgo = clamp(dist / closing, 0, 3);
    const aim = _a.copy(t.pos).addScaledVector(t.vel, tgo * m.lead).sub(m.pos).normalize();
    const offBore = Math.acos(clamp(m.dir.dot(los.normalize()), -1, 1));
    if (m.age > 0.25 && offBore > m.seekerCone) {
      m.tracking = false;
      m.result = 'miss';
    } else if (m.age > 0.12) {
      const ang = Math.acos(clamp(m.dir.dot(aim), -1, 1));
      const maxTurn = m.turnRate * dt;
      if (ang > 1e-5) {
        const f = Math.min(1, maxTurn / ang);
        m.dir.lerp(aim, f).normalize();
      }
    }
  } else if (m.tracking) {
    m.tracking = false;
  }
  m.pos.addScaledVector(m.dir, m.speed * dt);

  if (t && t.alive && (m.tracking || m.age < 0.3)) {
    if (segPointDist2(m.prev, m.pos, t.pos) < MISSILE.fuse * MISSILE.fuse) {
      m.dead = true;
      m.result = 'hit';
      return t;
    }
  }
  if (m.pos.y < groundAt(m.pos.x, m.pos.z)) {
    m.dead = true;
    m.result = 'ground';
  } else if (m.life <= 0) {
    m.dead = true;
    m.result = m.result || 'expired';
  }
  return null;
}

/** 機首方向とのなす角と距離 */
export function aspect(from, to, out = {}) {
  const v = _d.subVectors(to.pos, from.pos);
  out.dist = v.length();
  const fwd = forwardOf(from, _c);
  out.angle = Math.acos(clamp(fwd.dot(v) / Math.max(out.dist, 1e-6), -1, 1));
  return out;
}

const _asp = {};
function targetScore(player, e) {
  aspect(player, e, _asp);
  return _asp.angle * 1.6 + _asp.dist / 3000;
}

export function createTargeting() {
  return { target: null, progress: 0, locked: false, outTimer: 0, lockedNew: false };
}

export function pickTarget(player, enemies) {
  let best = null, bestScore = Infinity;
  for (const e of enemies) {
    if (!e.alive) continue;
    const s = targetScore(player, e);
    if (s < bestScore) { bestScore = s; best = e; }
  }
  return best;
}

export function switchTarget(st, player, enemies) {
  const alive = enemies.filter((e) => e.alive).sort((a, b) => targetScore(player, a) - targetScore(player, b));
  if (!alive.length) { st.target = null; return; }
  const idx = alive.indexOf(st.target);
  st.target = alive[(idx + 1) % alive.length];
  st.progress = 0;
  st.locked = false;
}

export function inLockCone(player, e) {
  aspect(player, e, _asp);
  return _asp.dist < LOCK.range && _asp.angle < LOCK.cone;
}

export function updateTargeting(st, player, enemies, dt) {
  st.lockedNew = false;
  if (!st.target || !st.target.alive) {
    st.target = pickTarget(player, enemies);
    st.progress = 0;
    st.locked = false;
  }
  if (!st.target) return st;
  const inCone = inLockCone(player, st.target);
  // 補助: 今の目標がコーン外で、別の敵がコーン内にいれば自動で切り替える
  if (!inCone) {
    st.outTimer += dt;
    if (st.outTimer > LOCK.autoSwitchDelay) {
      const cand = enemies.find((e) => e.alive && e !== st.target && inLockCone(player, e));
      if (cand) { st.target = cand; st.progress = 0; st.locked = false; st.outTimer = 0; return st; }
    }
  } else {
    st.outTimer = 0;
  }
  if (inCone) st.progress = Math.min(1, st.progress + dt / LOCK.time);
  else st.progress = Math.max(0, st.progress - dt * 2.5);
  const was = st.locked;
  st.locked = st.progress >= 1;
  st.lockedNew = st.locked && !was;
  return st;
}

/** 機銃の見越し点（HUDのガンレティクル用） */
export function gunLead(shooter, target, out = new Vector3()) {
  const dist = shooter.pos.distanceTo(target.pos);
  const tof = dist / (GUN.speed + shooter.speed * 0.5);
  return out.copy(target.pos).addScaledVector(target.vel, tof).addScaledVector(shooter.vel, -tof);
}
