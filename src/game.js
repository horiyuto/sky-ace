// ゲーム本体（描画に依存しないシミュレーション）。座標はすべてレール座標 (s, x, y)。
import { makeRng, clamp } from './util.js';
import { createRail } from './rail.js';
import { STAGES, rankFor } from './stage.js';
import {
  KINDS, createEnemy, moveEnemy, moveRocket, moveBallistic, updateEnemyFire, createBoss, stepBoss, norm3, pos,
} from './enemies.js';

export const DT = 1 / 60;

export const PLAYER = {
  minX: -60, maxX: 60, minY: 14, maxY: 82,
  speedX: 64, speedY: 52, response: 9,
  radius: 3.2, maxShield: 100,
  aimX: 0.17, aimY: 0.14, // 入力を倒したときの照準の傾き（rad）
};
export const SHOT = { speed: 640, life: 1.05, interval: 0.1, fastInterval: 0.085, radius: 1.8, assistAngle: 0.08, assistRange: 760 };
export const LOCKON = { max: 6, angle: 0.17, range: 980, interval: 0.09, cooldown: 2.0, speed: 300, damage: 8, blast: 34, life: 2.2 };
export const ROLL = { duration: 0.55, cooldown: 0.7, dash: 90 };
export const CHAIN_WINDOW = 2.2;
export const DAMAGE = { crash: 15, beam: 18 };
/** ビームの当たり判定: point は狙った点からの距離、wall は高さの差 */
export const BEAM = { point: 7, wall: 5.5 };

export class Game {
  constructor({ seed = 1, stage = STAGES[0], autopilot = null, invulnerable = false, fromBoss = false } = {}) {
    this.seed = seed;
    this.stage = stage;
    this.rail = createRail(stage.rail);
    this.autopilot = autopilot;
    this.invulnerable = invulnerable;
    this.fromBoss = fromBoss;
    this.reset();
  }

  get railSpeed() {
    return this.stage.railSpeed;
  }

  reset() {
    const st = this.stage;
    this.rng = makeRng(this.seed);
    this.nextId = 1;
    this.time = 0;
    this.phase = 'stage'; // stage | boss | clear | failed
    this.ended = false;
    this.endTimer = 0;
    this.result = null;
    this.events = [];
    this.score = 0;
    this.kills = 0;
    this.spawned = 0;
    this.shotsFired = 0;
    this.shotsHit = 0;
    this.chain = 0;
    this.maxChain = 0;
    this.lastKill = -Infinity;
    this.startS = this.fromBoss ? st.bossAt - 450 : 0;
    this.player = {
      s: this.startS, x: 0, y: 46, vx: 0, vy: 0, tiltX: 0, tiltY: 0,
      shield: PLAYER.maxShield, maxShield: PLAYER.maxShield, alive: true,
      invuln: 0, hurt: 0, power: 1, fireT: 0, firing: false,
      roll: { t: -1, dir: 1, cd: 0 },
    };
    this.enemies = [];
    this.pending = [];
    this.shots = [];
    this.enemyShots = [];
    this.missiles = [];
    this.beams = [];
    this.items = st.items.filter((i) => i.s > this.startS).map((i) => ({ ...i, taken: false }));
    this.obstacles = st.obstacles.map((o, i) => ({ ...o, id: i }));
    this.cursor = 0;
    while (this.cursor < st.script.length && st.script[this.cursor].at < this.startS) this.cursor++;
    this.boss = null;
    this.locks = [];
    this.lockHeld = false;
    this.lockTimer = 0;
    this.missileCd = 0;
    this.salvos = 0;
    this.input = { x: 0, y: 0 };
    if (this.fromBoss) this.notice('checkpoint');
  }

  emit(type, data = {}) {
    this.events.push({ type, ...data });
  }

  drainEvents() {
    const e = this.events;
    this.events = [];
    return e;
  }

  notice(id) {
    this.emit('notice', { id });
  }

  addEnemy(e) {
    this.enemies.push(e);
    if (!e.hazard && !e.minion) this.spawned++;
    return e;
  }

  get progress() {
    return clamp((this.player.s - this.startS) / Math.max(1, this.stage.bossAt - this.startS), 0, 1);
  }

  aimDir(out = [0, 0, 0]) {
    const p = this.player;
    const d = norm3(1, Math.tan(p.tiltX * PLAYER.aimX), Math.tan(p.tiltY * PLAYER.aimY));
    out[0] = d[0]; out[1] = d[1]; out[2] = d[2];
    return out;
  }

  /** 照準の中心からの角度で、最も狙いやすい敵 */
  bestInCone(angle, range, exclude = null) {
    const p = this.player;
    const a = this.aimDir();
    let best = null, bestAng = angle;
    for (const e of this.enemies) {
      if (!e.alive || e.removed || e.shielded || (exclude && exclude.includes(e))) continue;
      const ds = e.s - p.s;
      if (ds < 25) continue;
      const dx = e.x - p.x, dy = e.y - p.y;
      const d = Math.hypot(ds, dx, dy);
      if (d > range) continue;
      const ang = Math.acos(clamp((ds * a[0] + dx * a[1] + dy * a[2]) / d, -1, 1));
      // 大きい敵は狙いの中心から多少外れていても対象にする
      const eff = ang - Math.atan(e.radius / d) * 0.8;
      if (eff < bestAng) { bestAng = eff; best = e; }
    }
    return best;
  }

  step(dt = DT, input = {}) {
    if (this.ended) return;
    this.time += dt;
    const p = this.player;
    const c = this.autopilot && p.alive ? this.autopilot(this) : input;
    this.input = c;

    this.updatePlayer(dt, c);
    this.runScript();
    this.updatePending(dt);
    this.updateObstacles();
    this.updateEnemies(dt);
    this.updateShots(dt);
    this.updateMissiles(dt);
    this.updateEnemyShots(dt);
    this.updateBeams(dt);
    this.updateContacts();
    this.updateItems(dt);
    this.updatePhase(dt);
  }

  updatePlayer(dt, c) {
    const p = this.player;
    if (!p.alive) {
      p.s += this.railSpeed * dt;
      p.y -= dt * 25;
      return;
    }
    p.s += this.railSpeed * dt;
    p.invuln = Math.max(0, p.invuln - dt);
    p.hurt = Math.max(0, p.hurt - dt);
    const ix = clamp(c.x || 0, -1, 1);
    const iy = clamp(c.y || 0, -1, 1);
    const k = 1 - Math.exp(-PLAYER.response * dt);
    let tvx = ix * PLAYER.speedX;
    const tvy = iy * PLAYER.speedY;

    // ロール: 敵弾をはじき、入力方向へ横すべりする
    const r = p.roll;
    r.cd = Math.max(0, r.cd - dt);
    if (c.roll && r.t < 0 && r.cd <= 0) {
      r.t = 0;
      r.dir = Math.sign(c.rollDir || ix) || (p.x > 0 ? -1 : 1);
      this.emit('roll', { dir: r.dir });
    }
    if (r.t >= 0) {
      r.t += dt;
      tvx += r.dir * ROLL.dash * (1 - r.t / ROLL.duration);
      if (r.t >= ROLL.duration) {
        r.t = -1;
        r.cd = ROLL.cooldown;
      }
    }
    p.vx += (tvx - p.vx) * (r.t >= 0 ? Math.min(1, k * 2) : k);
    p.vy += (tvy - p.vy) * k;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    if (p.x < PLAYER.minX || p.x > PLAYER.maxX) { p.x = clamp(p.x, PLAYER.minX, PLAYER.maxX); p.vx = 0; }
    if (p.y < PLAYER.minY || p.y > PLAYER.maxY) { p.y = clamp(p.y, PLAYER.minY, PLAYER.maxY); p.vy = 0; }
    const kt = 1 - Math.exp(-8 * dt);
    p.tiltX += (ix - p.tiltX) * kt;
    p.tiltY += (iy - p.tiltY) * kt;

    // 射撃
    const interval = p.power >= 3 ? SHOT.fastInterval : SHOT.interval;
    p.fireT -= dt;
    p.firing = !!c.fire;
    if (c.fire && p.fireT <= 0) {
      p.fireT = Math.max(0, p.fireT + interval);
      this.fireShot();
    }
    if (p.fireT < 0) p.fireT = 0;

    // ロックオン（押している間に照準内の敵をロック、離すと誘導ミサイル）
    this.missileCd = Math.max(0, this.missileCd - dt);
    this.locks = this.locks.filter((e) => e.alive && !e.removed);
    if (c.lock && this.missileCd <= 0) {
      this.lockHeld = true;
      this.lockTimer -= dt;
      if (this.lockTimer <= 0 && this.locks.length < LOCKON.max) {
        const t = this.bestInCone(LOCKON.angle, LOCKON.range, this.locks);
        if (t) {
          this.locks.push(t);
          this.lockTimer = LOCKON.interval;
          this.emit('lock', { target: t, count: this.locks.length });
        }
      }
    } else if (this.lockHeld) {
      this.lockHeld = false;
      this.lockTimer = 0;
      this.fireMissiles();
    }
  }

  fireShot() {
    const p = this.player;
    const a = this.aimDir();
    const target = this.bestInCone(SHOT.assistAngle, SHOT.assistRange);
    const twin = p.power >= 2;
    const dmg = p.power >= 3 ? 1.25 : 1;
    this.shotsFired++;
    const offsets = twin ? [-2.4, 2.4] : [0];
    for (const off of offsets) {
      let d = a;
      const sx = p.x + off, sy = p.y - 0.5;
      if (target) {
        // 照準アシスト: 目標の未来位置へ弾を曲げる
        const ds = target.s - p.s;
        const dist = Math.hypot(ds, target.x - sx, target.y - sy);
        const tof = dist / SHOT.speed;
        d = norm3(ds + (target.vS - this.railSpeed) * tof, target.x + target.vx * tof - sx, target.y + target.vy * tof - sy);
      }
      this.shots.push({
        s: p.s + 4, x: sx, y: sy, ps: p.s, px: sx, py: sy,
        vS: this.railSpeed + d[0] * SHOT.speed, vx: d[1] * SHOT.speed, vy: d[2] * SHOT.speed,
        life: SHOT.life, dmg, dead: false, counted: false, big: p.power >= 3,
      });
    }
    this.emit('shot', { power: p.power });
  }

  fireMissiles() {
    if (this.missileCd > 0 || !this.player.alive) return;
    const p = this.player;
    const salvo = { id: ++this.salvos, size: this.locks.length, kills: 0, left: 0 };
    const a = this.aimDir();
    const targets = this.locks.length ? this.locks : [null];
    targets.forEach((t, i) => {
      const side = i % 2 === 0 ? -1 : 1;
      const spread = t ? 0.5 : 0;
      this.missiles.push({
        s: p.s + 2, x: p.x + side * 3, y: p.y - 1,
        ds: a[0], dx: a[1] + side * spread * (0.6 + (i >> 1) * 0.25), dy: a[2] + (t ? 0.35 : 0),
        target: t, salvo, life: LOCKON.life, t: 0, dead: false,
      });
      salvo.left++;
    });
    this.locks = [];
    this.missileCd = LOCKON.cooldown;
    this.emit('missile', { count: salvo.size });
  }

  runScript() {
    const st = this.stage;
    const p = this.player;
    while (this.cursor < st.script.length && st.script[this.cursor].at <= p.s) {
      const ev = st.script[this.cursor++];
      if (ev.type === 'notice') this.notice(ev.id);
      else if (ev.type === 'spawn') {
        for (const def of ev.list) {
          if (def.delay) this.pending.push({ t: def.delay, def });
          else this.addEnemy(createEnemy(this, def));
        }
      }
    }
    if (!this.boss && p.s >= st.bossAt && this.phase === 'stage') {
      this.boss = createBoss(this, st.boss);
      for (const part of this.boss.parts) this.addEnemy(part);
      this.addEnemy(this.boss.core);
      this.phase = 'boss';
      this.emit('bossWarning', {});
    }
  }

  updatePending(dt) {
    if (!this.pending.length) return;
    for (const q of this.pending) {
      q.t -= dt;
      if (q.t <= 0) this.addEnemy(createEnemy(this, q.def));
    }
    this.pending = this.pending.filter((q) => q.t > 0);
  }

  /**
   * 動く障害物の状態。火柱（geyser）は自機が近づくと地面が光り、目の前で噴き上がる。
   * レーザーフェンス（laser）は amp を指定すると上下に往復する。
   */
  updateObstacles() {
    const p = this.player;
    for (const o of this.obstacles) {
      if (o.type === 'geyser') {
        const ds = o.s - p.s;
        const was = o.state;
        o.state = ds > o.warn ? 'idle' : ds > o.fire ? 'warn' : ds > -90 ? 'on' : 'done';
        o.on = o.state === 'on';
        if (o.on && was !== 'on' && was !== undefined) this.emit('geyser', { at: { s: o.s, x: o.x, y: 0 } });
      } else if (o.type === 'laser') {
        o.cy = laserY(o, this.time);
      }
    }
  }

  updateEnemies(dt) {
    const p = this.player;
    if (this.boss) stepBoss(this, this.boss, dt);
    for (const e of this.enemies) {
      if (e.removed) continue;
      e.hitFlash = Math.max(0, e.hitFlash - dt);
      if (!e.alive) {
        e.deadT = (e.deadT || 0) + dt;
        if (e.deadT > 0.1) e.removed = true;
        continue;
      }
      if (e.boss) { /* 位置は stepBoss で更新済み */ }
      else if (e.mode === 'rocket') moveRocket(this, e, dt);
      else if (e.mode === 'ballistic') moveBallistic(this, e, dt);
      else moveEnemy(this, e, dt);
      if (e.removed) continue;
      updateEnemyFire(this, e, dt);
      const rel = e.s - p.s;
      if (rel < -45 && e.entered && !e.boss) {
        e.removed = true;
        e.escaped = true;
      }
    }
    if (this.enemies.length > 80) this.enemies = this.enemies.filter((e) => !e.removed);
  }

  /** 弾が障害物に当たったか（光の柱・レーザーは弾を止めない） */
  obstacleHit(s, x, y, r = 0) {
    for (const o of this.obstacles) {
      if (o.type === 'laser' || o.type === 'geyser') continue;
      const ds = s - o.s;
      const reach = 40 + (o.type === 'rock' ? o.r : 0);
      if (ds > reach || ds < -reach) continue;
      if (collideObstacle(o, ds, x, y, r)) return o;
    }
    return null;
  }

  updateShots(dt) {
    const p = this.player;
    for (const b of this.shots) {
      b.ps = b.s; b.px = b.x; b.py = b.y;
      b.s += b.vS * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.life -= dt;
      if (b.life <= 0) { b.dead = true; continue; }
      let hit = null;
      for (const e of this.enemies) {
        if (!e.alive || e.removed) continue;
        if (e.s - b.s > 60 || b.ps - e.s > 60) continue;
        const r = e.radius + SHOT.radius;
        if (segDist2(b.ps, b.px, b.py, b.s, b.x, b.y, e.s, e.x, e.y) < r * r) { hit = e; break; }
      }
      if (hit) {
        b.dead = true;
        if (hit.shielded) {
          this.emit('ping', { at: pos(b) });
          continue;
        }
        if (!b.counted) { b.counted = true; this.shotsHit++; }
        this.damageEnemy(hit, b.dmg, 'shot', b);
        continue;
      }
      if (this.boss && this.boss.phase !== 'dead' && bossHullHit(this.boss, b)) {
        b.dead = true;
        this.emit('ping', { at: pos(b) });
        continue;
      }
      if (this.obstacleHit(b.s, b.x, b.y)) {
        b.dead = true;
        this.emit('spark', { at: pos(b) });
      }
    }
    this.shots = this.shots.filter((b) => !b.dead);
    void p;
  }

  updateMissiles(dt) {
    for (const m of this.missiles) {
      m.t += dt;
      m.life -= dt;
      const t = m.target;
      if (t && (!t.alive || t.removed)) m.target = null;
      if (m.target) {
        const want = norm3(t.s - m.s, t.x - m.x, t.y - m.y);
        const k = Math.min(1, dt * (m.t < 0.25 ? 3 : 9));
        [m.ds, m.dx, m.dy] = norm3(m.ds + (want[0] - m.ds) * k, m.dx + (want[1] - m.dx) * k, m.dy + (want[2] - m.dy) * k);
      } else {
        [m.ds, m.dx, m.dy] = norm3(m.ds, m.dx * (1 - dt * 3), m.dy * (1 - dt * 3));
      }
      const sp = LOCKON.speed * Math.min(1, 0.45 + m.t * 2.5);
      m.ps = m.s; m.px = m.x; m.py = m.y;
      m.s += (this.railSpeed + m.ds * sp) * dt;
      m.x += m.dx * sp * dt;
      m.y += m.dy * sp * dt;
      let hit = null;
      for (const e of this.enemies) {
        if (!e.alive || e.removed || e.shielded) continue;
        if (m.target && e !== m.target && !e.big) continue;
        const r = e.radius + 3;
        if (segDist2(m.ps, m.px, m.py, m.s, m.x, m.y, e.s, e.x, e.y) < r * r) { hit = e; break; }
      }
      if (hit || m.life <= 0 || (!m.target && this.obstacleHit(m.s, m.x, m.y))) {
        m.dead = true;
        this.explodeMissile(m, hit);
      }
    }
    this.missiles = this.missiles.filter((m) => !m.dead);
  }

  explodeMissile(m, hit) {
    const at = pos(m);
    this.emit('explode', { at, size: 1.1, missile: true });
    if (hit) this.damageEnemy(hit, LOCKON.damage, 'missile', m, m.salvo);
    if (!m.salvo.size) {
      // ロックなしで撃ったミサイルは爆風で周りの敵と敵弾を巻き込む
      for (const e of this.enemies) {
        if (!e.alive || e.removed || e.shielded || e === hit) continue;
        const d = Math.hypot(e.s - m.s, e.x - m.x, e.y - m.y);
        if (d < LOCKON.blast + e.radius) this.damageEnemy(e, 6, 'missile', m, m.salvo);
      }
      for (const b of this.enemyShots) {
        if (Math.hypot(b.s - m.s, b.x - m.x, b.y - m.y) < LOCKON.blast + 8) b.dead = true;
      }
    }
    const sv = m.salvo;
    sv.left--;
    if (sv.left <= 0 && sv.size >= 2 && sv.kills >= 2) {
      const bonus = 100 * sv.kills * sv.kills;
      this.score += bonus;
      this.emit('multi', { count: sv.kills, bonus });
    }
  }

  damageEnemy(e, amount, by, from, salvo = null) {
    if (!e.alive || e.shielded) return;
    e.hp -= amount;
    e.hitFlash = 0.08;
    this.emit('hit', { target: e, by, at: pos(from || e) });
    if (e.hp <= 0) {
      if (salvo) salvo.kills++;
      this.killEnemy(e, by);
    }
  }

  killEnemy(e, by) {
    e.alive = false;
    e.hp = 0;
    const byPlayer = by !== 'crash-self';
    let gained = 0;
    if (byPlayer) {
      this.chain = this.time - this.lastKill <= CHAIN_WINDOW ? this.chain + 1 : 1;
      this.lastKill = this.time;
      this.maxChain = Math.max(this.maxChain, this.chain);
      gained = e.score * (e.big ? 1 : Math.min(this.chain, 8));
      this.score += gained;
      if (!e.hazard && !e.minion) this.kills++;
    }
    this.emit('kill', { enemy: e, kind: e.kind, at: pos(e), chain: this.chain, gained, big: e.big });
    if (e.drop) {
      this.items.push({ s: e.s, x: e.x, y: e.y, kind: e.drop, taken: false, drift: true });
      this.emit('drop', { kind: e.drop });
    }
    if (e.kind === 'core' && this.boss) this.defeatBoss();
  }

  defeatBoss() {
    const b = this.boss;
    b.phase = 'dead';
    b.alive = false;
    for (const part of b.parts) part.alive = false;
    for (const s of this.enemyShots) s.dead = true;
    for (const e of this.enemies) if (e.alive && (e.hazard || e.minion)) this.killEnemy(e, 'crash-self');
    this.beams.length = 0;
    this.phase = 'clear';
    this.endTimer = 5;
    this.bossBlasts = 0;
    this.emit('bossDown', { at: pos(b) });
    this.emit('missionEnd', { success: true });
  }

  updateEnemyShots(dt) {
    const p = this.player;
    const rolling = p.roll.t >= 0;
    for (const b of this.enemyShots) {
      b.s += b.vS * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.life -= dt;
      const rel = b.s - p.s;
      if (b.life <= 0 || rel < -40 || b.y < -5) { b.dead = true; continue; }
      if (!p.alive || rel > 8 || rel < -8) continue;
      const d = Math.hypot(rel, b.x - p.x, b.y - p.y);
      if (rolling && d < PLAYER.radius + b.r + 4) {
        b.dead = true;
        this.score += 20;
        this.emit('deflect', { at: pos(b) });
      } else if (d < PLAYER.radius + b.r) {
        b.dead = true;
        this.hurt(b.damage, 'shot', b);
      }
    }
    this.enemyShots = this.enemyShots.filter((b) => !b.dead);
  }

  updateBeams(dt) {
    const p = this.player;
    for (const bm of this.beams) {
      bm.t += dt;
      const active = bm.t > bm.warn && bm.t < bm.warn + bm.dur;
      if (active && !bm.fired) {
        bm.fired = true;
        this.emit('beam', { shape: bm.shape });
      }
      // 点を狙うビームは近づいた位置で、横一文字のレーザーは高さだけで当たる
      const inside = bm.shape === 'h' ? Math.abs(p.y - bm.ty) < BEAM.wall : Math.hypot(p.x - bm.tx, p.y - bm.ty) < BEAM.point;
      if (active && !bm.hit && p.alive && inside) {
        bm.hit = true;
        this.hurt(DAMAGE.beam, 'beam', p);
      }
    }
    this.beams = this.beams.filter((bm) => bm.t < bm.warn + bm.dur);
  }

  /** 自機と敵・障害物の接触 */
  updateContacts() {
    const p = this.player;
    if (!p.alive) return;
    for (const e of this.enemies) {
      if (!e.alive || e.removed || !e.contact) continue;
      const ds = e.s - p.s;
      if (ds > 20 || ds < -20) continue;
      const d = Math.hypot(ds, e.x - p.x, e.y - p.y);
      if (d < e.radius + PLAYER.radius) {
        if (e.kind === 'rocket' && p.roll.t >= 0) {
          this.score += 20;
          this.emit('deflect', { at: pos(e) });
          this.killEnemy(e, 'roll');
          continue;
        }
        if (this.hurt(e.contact, 'contact', e)) this.damageEnemy(e, 3, 'contact', e);
      }
    }
    for (const o of this.obstacles) {
      const ds = p.s - o.s;
      const reach = 30 + (o.type === 'rock' ? o.r : 0);
      if (ds > reach || ds < -reach) continue;
      if (collideObstacle(o, ds, p.x, p.y, PLAYER.radius * (o.type === 'gate' ? 0.6 : 1))) {
        if (this.hurt(DAMAGE.crash, 'crash', p, 1.0)) {
          // 障害物から押し出す
          if (o.type === 'gate') {
            p.vx += Math.sign(o.gx - p.x) * 70;
            p.vy += Math.sign(o.gy - p.y) * 50;
          } else if (o.type === 'arch') {
            p.vy += (p.y < (o.y0 + o.y1) / 2 ? -1 : 1) * 70;
          } else if (o.type === 'laser') {
            p.vy += (p.y < o.cy ? -1 : 1) * 70;
          } else if (o.type === 'rock') {
            const dx = p.x - o.x, dy = p.y - o.y;
            const l = Math.hypot(dx, dy) || 1;
            p.vx += (dx / l) * 80;
            p.vy += (dy / l) * 60;
          } else {
            p.vx += (p.x < o.x ? -1 : 1) * 80;
          }
          this.emit('crash', { at: pos(p), obstacle: o });
        }
      }
    }
  }

  hurt(amount, cause, from, invuln = 0.4) {
    const p = this.player;
    if (!p.alive || p.invuln > 0) return false;
    if (this.invulnerable) amount = 0;
    p.shield = Math.max(0, p.shield - amount);
    p.invuln = invuln;
    p.hurt = 0.5;
    this.chain = 0;
    this.emit('damage', { amount, cause, at: pos(from || p) });
    if (p.shield <= 0) {
      p.alive = false;
      this.locks = [];
      this.emit('explode', { at: pos(p), size: 2 });
      this.fail('シールドが尽きた');
    }
    return true;
  }

  updateItems(dt) {
    const p = this.player;
    for (const it of this.items) {
      if (it.taken) continue;
      if (it.drift) {
        // 撃墜した敵が落としたアイテムは自機へ寄ってくる
        const k = 1 - Math.exp(-1.3 * dt);
        // 自機と一緒に進む座標で寄せる（素直に追うと速度ぶん後ろに取り残される）
        it.s = p.s + Math.max(0, it.s - p.s) * (1 - k);
        it.x += (p.x - it.x) * k;
        it.y += (p.y - it.y) * k;
      }
      const ds = it.s - p.s;
      if (ds < -30) { it.taken = true; continue; }
      if (!p.alive || Math.hypot(ds, it.x - p.x, it.y - p.y) > 10) continue;
      it.taken = true;
      if (it.kind === 'repair') {
        p.shield = Math.min(p.maxShield, p.shield + 30);
      } else if (p.power < 3) {
        p.power++;
      } else {
        this.score += 1000;
      }
      this.emit('item', { kind: it.kind, power: p.power });
    }
  }

  updatePhase(dt) {
    if (this.phase === 'clear' || this.phase === 'failed') {
      this.endTimer -= dt;
      if (this.phase === 'clear' && this.boss) {
        // 撃破後の連鎖爆発
        const want = Math.floor((5 - this.endTimer) / 0.22);
        while ((this.bossBlasts || 0) < Math.min(want, 14)) {
          this.bossBlasts = (this.bossBlasts || 0) + 1;
          const b = this.boss;
          this.emit('explode', { at: { s: b.s + this.rng.range(-20, 20), x: b.x + this.rng.range(-35, 35), y: b.y + this.rng.range(-10, 10) }, size: 2.4 });
        }
      }
      if (this.endTimer <= 0) this.finish();
    }
  }

  fail(reason) {
    if (this.phase === 'clear' || this.phase === 'failed') return;
    this.phase = 'failed';
    this.failReason = reason;
    this.endTimer = 3;
    this.emit('missionEnd', { success: false, reason });
  }

  get hitRate() {
    return this.shotsFired ? this.shotsHit / this.shotsFired : 0;
  }

  finish() {
    if (this.ended) return;
    this.ended = true;
    const success = this.phase === 'clear';
    const p = this.player;
    const bonus = success
      ? { clear: this.stage.clearBonus, shield: Math.round(p.shield) * 30, accuracy: Math.round(this.hitRate * 100) * 30 }
      : { clear: 0, shield: 0, accuracy: 0 };
    const score = this.score + bonus.clear + bonus.shield + bonus.accuracy;
    this.result = {
      success,
      reason: success ? '' : this.failReason,
      kills: this.kills,
      total: this.spawned,
      hitRate: this.hitRate,
      shield: Math.round(Math.max(0, p.shield)),
      maxChain: this.maxChain,
      time: this.time,
      bonus,
      score,
      rank: rankFor(this.stage, score, success),
      reachedBoss: !!this.boss,
      fromBoss: this.fromBoss,
    };
    this.emit('result', { result: this.result });
  }
}

/** レーザーフェンスの今の高さ */
export function laserY(o, time) {
  return o.y + (o.amp || 0) * Math.sin((o.w || 1) * time + (o.ph || 0));
}

/** 障害物との当たり判定（ds = 対象の s − 障害物の s） */
export function collideObstacle(o, ds, x, y, r) {
  switch (o.type) {
    case 'pillar':
      return y - r < o.top && ds * ds + (x - o.x) * (x - o.x) < (o.r + r) * (o.r + r);
    case 'tower':
      return y - r < o.top && Math.abs(ds) < o.d / 2 + r && Math.abs(x - o.x) < o.w / 2 + r;
    case 'arch':
      return Math.abs(ds) < o.d / 2 + r && y + r > o.y0 && y - r < o.y1;
    case 'gate':
      return Math.abs(ds) < o.d / 2 + r && !(Math.abs(x - o.gx) < o.gw / 2 - r && Math.abs(y - o.gy) < o.gh / 2 - r);
    case 'rock': {
      const dx = x - o.x, dy = y - o.y, R = o.r + r;
      return ds * ds + dx * dx + dy * dy < R * R;
    }
    case 'geyser':
      return o.on === true && y - r < o.top && ds * ds + (x - o.x) * (x - o.x) < (o.r + r) * (o.r + r);
    case 'laser':
      return Math.abs(ds) < o.d / 2 + r && Math.abs(y - (o.cy ?? o.y)) < o.h / 2 + r;
    default:
      return false;
  }
}

function bossHullHit(boss, b) {
  const [hs, hx, hy] = boss.hull;
  const ds = (b.s - boss.s) / hs, dx = (b.x - boss.x) / hx, dy = (b.y - boss.y) / hy;
  return ds * ds + dx * dx + dy * dy < 1;
}

/** 線分 (a→b) と点 c の距離の二乗（3次元） */
export function segDist2(as, ax, ay, bs, bx, by, cs, cx, cy) {
  const vs = bs - as, vx = bx - ax, vy = by - ay;
  const len2 = vs * vs + vx * vx + vy * vy;
  let t = len2 > 0 ? ((cs - as) * vs + (cx - ax) * vx + (cy - ay) * vy) / len2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const ds = as + vs * t - cs, dx = ax + vx * t - cx, dy = ay + vy * t - cy;
  return ds * ds + dx * dx + dy * dy;
}

export { KINDS };
