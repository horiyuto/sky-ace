// 敵: 種類ごとの性能、動き（レール座標）、射撃パターン、中ボス・ボス
import { clamp, smoothstep } from './util.js';

export const KINDS = {
  drone: { hp: 2, radius: 5.5, score: 100, contact: 10 },
  fighter: { hp: 5, radius: 7.5, score: 250, contact: 14 },
  turret: { hp: 4, radius: 6.5, score: 150, contact: 12 },
  mine: { hp: 2, radius: 5.5, score: 50, contact: 16 },
  heavy: { hp: 130, radius: 16, score: 3000, contact: 20, big: true },
  pod: { hp: 40, radius: 7.5, score: 600, big: true },
  core: { hp: 160, radius: 10, score: 6000, big: true },
  rocket: { hp: 1, radius: 3.5, score: 30, contact: 12 },
};

export const ENEMY_SHOT = { radius: 1.8, damage: 7, life: 7 };

const ease = (t) => smoothstep(0, 1, t);

/**
 * def: { kind, rel | abs, x, y, x1, y1, enter, hold, stay, vs, ax, wx, ay, wy, ph, fire, drop }
 * hold を指定すると自機との相対距離を保つ（追い越してくる・前方で滞空する）。
 * 指定しなければ vs（ワールドでの前進速度。0 で静止、負で自機へ向かってくる）で動く。
 */
export function createEnemy(game, def) {
  const k = KINDS[def.kind];
  const p = game.player;
  const hold = def.hold ?? null;
  const rel0 = def.rel ?? 800;
  const s0 = def.abs ?? p.s + rel0;
  const e = {
    id: game.nextId++,
    kind: def.kind,
    hp: def.hp ?? k.hp,
    maxHp: def.hp ?? k.hp,
    radius: k.radius,
    score: k.score,
    contact: k.contact || 0,
    big: !!k.big,
    alive: true,
    removed: false,
    escaped: false,
    t: 0,
    entered: hold === null || rel0 > 0,
    hold,
    rel0,
    s0,
    vs: def.vs ?? 0,
    enter: def.enter ?? 2.5,
    stay: def.stay ?? Infinity,
    x0: def.x ?? 0,
    y0: def.y ?? 46,
    x1: def.x1 ?? def.x ?? 0,
    y1: def.y1 ?? def.y ?? 46,
    ax: def.ax || 0,
    wx: def.wx ?? 1.5,
    ay: def.ay || 0,
    wy: def.wy ?? 1.2,
    ph: def.ph || 0,
    s: s0,
    x: def.x ?? 0,
    y: def.y ?? 46,
    vS: 0,
    vx: 0,
    vy: 0,
    fire: (Array.isArray(def.fire) ? def.fire : def.fire ? [def.fire] : []).map((f) => ({ ...f, timer: f.first ?? 1.2 })),
    drop: def.drop || null,
    shielded: false,
    boss: null,
    os: 0,
    ox: 0,
    oy: 0,
    hitFlash: 0,
  };
  return e;
}

/** 位置の更新（ボスの部位と誘導弾は別処理） */
export function moveEnemy(game, e, dt) {
  const p = game.player;
  const ps = e.s, px = e.x, py = e.y;
  e.t += dt;
  const u = e.enter > 0 ? ease(Math.min(1, e.t / e.enter)) : 1;
  let x = e.x0 + (e.x1 - e.x0) * u + e.ax * Math.sin(e.wx * e.t + e.ph);
  let y = e.y0 + (e.y1 - e.y0) * u + e.ay * Math.sin(e.wy * e.t + e.ph * 0.7);
  if (e.hold !== null) {
    let rel = e.rel0 + (e.hold - e.rel0) * u;
    const leaveT = e.t - e.enter - e.stay;
    if (leaveT > 0) {
      rel += leaveT * leaveT * 70;
      y += leaveT * leaveT * 26;
    }
    e.s = p.s + rel;
    if (rel > 20) e.entered = true;
    if (leaveT > 0 && (rel > 1500 || y > 320)) {
      e.removed = true;
      e.escaped = true;
    }
  } else {
    e.s = e.s0 + e.vs * e.t;
  }
  e.x = x;
  e.y = y;
  if (dt > 0) {
    e.vS = (e.s - ps) / dt;
    e.vx = (e.x - px) / dt;
    e.vy = (e.y - py) / dt;
  }
}

/** 誘導弾（ボスのロケット）: 自機を追うが旋回は遅く、撃ち落とせる */
export function moveRocket(game, e, dt) {
  const p = game.player;
  e.t += dt;
  const rs = e.s - p.s;
  const speed = 105;
  const want = norm3(-rs, p.x - e.x, p.y - e.y);
  const turn = Math.min(1, 1.6 * dt);
  e.ds += (want[0] - e.ds) * turn;
  e.dx += (want[1] - e.dx) * turn;
  e.dy += (want[2] - e.dy) * turn;
  const d = norm3(e.ds, e.dx, e.dy);
  [e.ds, e.dx, e.dy] = d;
  e.vS = game.railSpeed + d[0] * speed;
  e.vx = d[1] * speed;
  e.vy = d[2] * speed;
  e.s += e.vS * dt;
  e.x += e.vx * dt;
  e.y += e.vy * dt;
  if (e.t > 7 || e.s - p.s < -30) {
    e.removed = true;
    e.escaped = true;
  }
}

export function norm3(a, b, c) {
  const l = Math.hypot(a, b, c) || 1;
  return [a / l, b / l, c / l];
}

/** 敵から自機へ向かう方向（lead: 自機の動きをどれだけ先読みするか） */
export function aimAt(game, from, speed, lead = 0.5) {
  const p = game.player;
  const ds = p.s - from.s;
  const dist = Math.hypot(ds, p.x - from.x, p.y - from.y);
  const tof = dist / speed;
  return norm3(ds, p.x + p.vx * tof * lead - from.x, p.y + p.vy * tof * lead - from.y);
}

export function spawnShot(game, from, dir, speed, damage = ENEMY_SHOT.damage, big = false) {
  game.enemyShots.push({
    s: from.s, x: from.x, y: from.y,
    vS: game.railSpeed + dir[0] * speed, vx: dir[1] * speed, vy: dir[2] * speed,
    life: ENEMY_SHOT.life, r: big ? 2.6 : ENEMY_SHOT.radius, damage, big, dead: false,
  });
}

function rotateX(dir, a) {
  const c = Math.cos(a), s = Math.sin(a);
  return norm3(dir[0] * c - dir[1] * s, dir[1] * c + dir[0] * s, dir[2]);
}

/** 射撃パターン */
export function firePattern(game, from, f) {
  const speed = (f.speed ?? 1) * game.stage.shotSpeed;
  const dmg = f.damage ?? ENEMY_SHOT.damage;
  switch (f.pattern) {
    case 'spread3':
    case 'spread5': {
      const n = f.pattern === 'spread3' ? 3 : 5;
      const base = aimAt(game, from, speed, 0);
      for (let i = 0; i < n; i++) spawnShot(game, from, rotateX(base, (i - (n - 1) / 2) * 0.11), speed, dmg);
      break;
    }
    case 'ring': {
      const n = f.count ?? 10;
      const base = aimAt(game, from, speed, 0);
      const off = game.rng.range(0, Math.PI * 2);
      for (let i = 0; i < n; i++) {
        const a = off + (i / n) * Math.PI * 2;
        spawnShot(game, from, norm3(base[0], base[1] + Math.cos(a) * 0.12, base[2] + Math.sin(a) * 0.12), speed, dmg, true);
      }
      break;
    }
    case 'burst': {
      // 少しずつずらした3連射。時間差は fireBurst で処理する
      from.burst = { left: f.count ?? 3, timer: 0, speed, dmg };
      break;
    }
    default:
      spawnShot(game, from, aimAt(game, from, speed, f.lead ?? 0.5), speed, dmg);
      break;
  }
  game.emit('enemyFire', { at: pos(from), big: !!from.big });
}

export function pos(o) {
  return { s: o.s, x: o.x, y: o.y };
}

/** 敵の射撃タイマー */
export function updateEnemyFire(game, e, dt) {
  if (!e.alive || !game.player.alive) return;
  const rel = e.s - game.player.s;
  if (e.burst) {
    e.burst.timer -= dt;
    if (e.burst.timer <= 0) {
      e.burst.timer = 0.16;
      e.burst.left--;
      spawnShot(game, e, aimAt(game, e, e.burst.speed, 0.8), e.burst.speed, e.burst.dmg);
      game.emit('enemyFire', { at: pos(e), big: false });
      if (e.burst.left <= 0) e.burst = null;
    }
  }
  if (!e.fire.length || rel < 70 || rel > 720 || e.shielded) return;
  for (const f of e.fire) {
    f.timer -= dt;
    if (f.timer <= 0) {
      f.timer += f.every;
      firePattern(game, e, f);
    }
  }
}

// ---------------- ボス ----------------

/** 浮遊要塞: 周囲の砲台（pod）を全部壊すとコアの装甲が開く */
export function createBoss(game, def) {
  const p = game.player;
  const boss = {
    kind: 'boss',
    name: def.name,
    def,
    s: p.s + 950,
    x: 0,
    y: 56,
    rel: 950,
    t: 0,
    phase: 'enter',
    alive: true,
    parts: [],
    core: null,
    ringT: def.ring.first ?? 2.5,
    beamT: def.beam.first ?? 5,
    rocketT: def.rockets.first ?? 4,
    burstT: 1.5,
    deadT: 0,
  };
  def.pods.forEach(([ox, oy], i) => {
    // 長いボス戦で立て直せるよう、一部の砲台はシールド回復を落とす
    const drop = i % 3 === 0 ? 'repair' : null;
    const pod = createEnemy(game, { kind: 'pod', abs: boss.s, x: ox, y: oy, hp: def.podHp, drop, fire: { ...def.podFire, first: def.podFire.first + 4.5 + game.rng.range(0, 1.2) } });
    pod.boss = boss;
    pod.ox = ox;
    pod.oy = oy;
    pod.os = -16;
    boss.parts.push(pod);
  });
  const core = createEnemy(game, { kind: 'core', abs: boss.s, x: 0, y: 0, hp: def.coreHp });
  core.boss = boss;
  core.os = -20;
  core.oy = -1;
  core.shielded = true;
  boss.core = core;
  return boss;
}

export function stepBoss(game, boss, dt) {
  const p = game.player;
  const def = boss.def;
  boss.t += dt;
  if (boss.phase === 'enter') {
    const u = ease(Math.min(1, boss.t / 4.5));
    boss.rel = 950 + (def.hold - 950) * u;
    if (boss.t >= 4.5) {
      boss.phase = 'pods';
      game.emit('bossPhase', { phase: 'pods' });
    }
  } else if (boss.phase === 'dead') {
    boss.deadT += dt;
    boss.rel += dt * 20;
    boss.y -= dt * (8 + boss.deadT * 14);
  }
  const mt = Math.max(0, boss.t - 4.5);
  if (boss.phase !== 'dead') {
    const fast = boss.phase === 'core' ? 1.35 : 1;
    boss.x = def.sway * Math.sin(0.34 * mt * fast);
    boss.y = 56 + 9 * Math.sin(0.47 * mt * fast);
  }
  boss.s = p.s + boss.rel;
  for (const part of [...boss.parts, boss.core]) {
    const ps = part.s, px = part.x, py = part.y;
    part.s = boss.s + part.os;
    part.x = boss.x + part.ox;
    part.y = boss.y + part.oy;
    if (dt > 0) {
      part.vS = (part.s - ps) / dt;
      part.vx = (part.x - px) / dt;
      part.vy = (part.y - py) / dt;
    }
  }
  if (boss.phase === 'enter' || boss.phase === 'dead' || !p.alive) return;

  // ロケット（撃ち落とせる誘導弾）
  boss.rocketT -= dt;
  if (boss.rocketT <= 0) {
    boss.rocketT += def.rockets.every;
    for (let i = 0; i < def.rockets.count; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const r = createEnemy(game, { kind: 'rocket', abs: boss.s - 10, x: boss.x + side * 22, y: boss.y + 8 });
      r.mode = 'rocket';
      [r.ds, r.dx, r.dy] = norm3(-0.4, side * 0.7, 0.6);
      game.addEnemy(r);
    }
    game.emit('rocketLaunch', { at: pos(boss) });
  }

  if (boss.phase === 'pods' && boss.parts.every((e) => !e.alive)) {
    boss.phase = 'core';
    boss.core.shielded = false;
    boss.ringT = 1.4;
    boss.beamT = 3.2;
    game.emit('bossPhase', { phase: 'core' });
    game.notice('core');
  }
  if (boss.phase !== 'core') return;

  const core = boss.core;
  boss.ringT -= dt;
  if (boss.ringT <= 0) {
    boss.ringT += def.ring.every;
    firePattern(game, core, { pattern: 'ring', count: def.ring.count, speed: 0.9, damage: 8 });
  }
  boss.burstT -= dt;
  if (boss.burstT <= 0) {
    boss.burstT += def.burstEvery;
    firePattern(game, core, { pattern: 'burst', count: 3 });
  }
  boss.beamT -= dt;
  if (boss.beamT <= 0) {
    boss.beamT += def.beam.every;
    for (let i = 0; i < def.beam.count; i++) {
      // 2本目は自機から少し離れた位置を狙い、逃げ道をせばめる
      const off = i === 0 ? 0 : game.rng.sign() * game.rng.range(18, 28);
      game.beams.push({
        tx: clamp(p.x + off, -60, 60), ty: clamp(p.y + (i === 0 ? 0 : game.rng.range(-12, 12)), 14, 82),
        t: 0, warn: def.beam.warn, dur: def.beam.dur, hit: false, from: core,
      });
    }
    game.emit('beamWarn', {});
  }
}
