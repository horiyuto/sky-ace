// ゲーム本体（描画に依存しないシミュレーション）
import { Vector3 } from 'three';
import { makeRng, clamp } from './util.js';
import { createTerrain } from './terrain.js';
import { createPlane, stepFlight, stepWreck, forwardOf } from './flight.js';
import { createBrain, aiStep, AREA_RADIUS } from './ai.js';
import {
  GUN, MISSILE, createBullet, createMissile, stepMissile, segPointDist2,
  createTargeting, updateTargeting, switchTarget, aspect,
} from './weapons.js';
import { MISSION, CALLSIGN, AWACS, computeScore, rankFor } from './mission.js';

export const DT = 1 / 60;
export const MISSILE_RELOAD = 3.2;
export const OUT_OF_AREA_LIMIT = 12;

export class Game {
  constructor({ seed = 1, terrain = null, autopilot = false, invulnerable = false, mission = MISSION } = {}) {
    this.seed = seed;
    this.terrain = terrain || createTerrain({ seed: 7 });
    this.autopilot = autopilot;
    this.invulnerable = invulnerable;
    this.mission = mission;
    this.reset();
  }

  reset() {
    this.rng = makeRng(this.seed);
    this.time = 0;
    this.phase = 'combat'; // combat | success | failed
    this.ended = false;
    this.endTimer = 0;
    this.result = null;
    this.kills = 0;
    this.aceKills = 0;
    this.score = 0;
    this.events = [];
    this.missiles = [];
    this.bullets = [];
    this.enemies = [];
    this.brains = new Map();
    this.waveIndex = -1;
    this.waveTimer = 0;
    this.waveSpawned = [];
    this.outOfArea = 0;
    this.lowHpWarned = false;
    this.firstKill = false;
    this.shared = { missileCooldown: 10 };
    const ps = this.mission.playerStart;
    this.player = createPlane({
      kind: 'player', team: 'blue', name: CALLSIGN,
      pos: new Vector3(...ps.pos), dir: new Vector3(...ps.dir),
    });
    this.planes = [this.player];
    this.targeting = createTargeting();
    this.weapons = { gunCooldown: 0, gunAmmo: 1600, missiles: 60, pylons: [0, 0], nextPylon: 0, firing: false };
    this.autoBrain = createBrain(makeRng(this.seed + 99), 0.95);
    this.autoCtx = { target: null, missiles: this.missiles, terrain: this.terrain, rng: makeRng(this.seed + 7), shared: { missileCooldown: 0 } };
    this.enemyCtx = { target: this.player, missiles: this.missiles, terrain: this.terrain, rng: this.rng, shared: this.shared };
    this.incoming = [];
    this.enemyLocking = false;
    this.lastControls = { pitch: 0, roll: 0, yaw: 0 };
    this.spawnWave(0);
  }

  emit(type, data = {}) {
    this.events.push({ type, ...data });
  }

  drainEvents() {
    const e = this.events;
    this.events = [];
    return e;
  }

  radio(who, text) {
    this.emit('radio', { who, text });
  }

  spawnWave(i) {
    const w = this.mission.waves[i];
    if (!w) return;
    this.waveIndex = i;
    const p = this.player;
    const fwd = forwardOf(p, new Vector3());
    const heading = Math.atan2(fwd.x, -fwd.z);
    const list = [];
    for (const def of w.enemies) {
      const a = heading + (def.bearing * Math.PI) / 180;
      const pos = new Vector3(p.pos.x + Math.sin(a) * def.dist, def.alt, p.pos.z - Math.cos(a) * def.dist);
      const r = Math.hypot(pos.x, pos.z);
      if (r > AREA_RADIUS * 0.8) pos.multiplyScalar((AREA_RADIUS * 0.8) / r).setY(def.alt);
      pos.y = Math.max(def.alt, this.terrain.groundAt(pos.x, pos.z) + 600);
      const dir = new Vector3().subVectors(p.pos, pos).setY(0).normalize();
      const e = createPlane({ kind: def.kind, team: 'red', pos, dir, name: def.name });
      e.skill = def.skill;
      e.wave = i;
      this.brains.set(e, createBrain(this.rng, def.skill));
      this.enemies.push(e);
      this.planes.push(e);
      list.push(e);
    }
    this.waveSpawned[i] = list;
    for (const [who, text] of w.radio) this.radio(who, text);
    this.emit('wave', { index: i, count: list.length });
  }

  aliveEnemies() {
    return this.enemies.filter((e) => e.alive);
  }

  requestMissile() { this._missileReq = true; }
  requestSwitch() { this._switchReq = true; }

  damage(target, amount, by, kind, pos) {
    if (!target.alive) return;
    if (target === this.player && this.invulnerable) amount = 0;
    target.hp -= amount;
    target.lastHitBy = by;
    this.emit('hit', { target, by, kind, pos: (pos || target.pos).clone(), player: target === this.player, byPlayer: by === this.player });
    if (target.hp <= 0) this.kill(target, by, kind);
  }

  kill(target, by, cause) {
    if (!target.alive) return;
    target.alive = false;
    target.hp = 0;
    target.deathCause = cause;
    target.wreck = { t: 0, spin: this.rng.range(2.5, 5) * this.rng.sign() };
    this.emit('kill', { plane: target, by, cause, pos: target.pos.clone() });
    if (target.team === 'red') {
      this.kills++;
      if (target.kind === 'ace') this.aceKills++;
      if (target.kind === 'ace') this.radio(AWACS, 'ヴァイパー撃墜を確認！ やったな、ファルコン1！');
      else if (!this.firstKill) this.radio(AWACS, '敵機撃墜を確認。その調子だ。');
      this.firstKill = true;
      this.score = computeScore({ success: false, kills: this.kills, aceKills: this.aceKills, time: this.time, hp: 0 });
    } else if (target === this.player) {
      this.radio(AWACS, cause === 'crash' ? 'ファルコン1、応答せよ！ ファルコン1！' : 'ファルコン1が被弾、脱出しろ！');
    }
  }

  playerControls(input) {
    if (!this.autopilot) return input;
    const st = this.targeting;
    this.autoCtx.target = st.target;
    const c = aiStep(this.player, this.autoBrain, this.autoCtx, DT);
    c.gun = c.fireGun;
    c.assist = false;
    return c;
  }

  step(dt = DT, input = {}) {
    if (this.ended) return;
    this.time += dt;
    const p = this.player;
    const w = this.weapons;
    const terrain = this.terrain;

    // --- プレイヤー ---
    if (p.alive) {
      if (this._switchReq) switchTarget(this.targeting, p, this.enemies);
      updateTargeting(this.targeting, p, this.enemies, dt);
      if (this.targeting.lockedNew) this.emit('lock', { target: this.targeting.target });
      const c = this.playerControls(input);
      this.lastControls = c;
      stepFlight(p, c, dt);
      // 機銃
      w.gunCooldown -= dt;
      w.firing = !!c.gun && w.gunAmmo > 0;
      if (w.firing && w.gunCooldown <= 0) {
        w.gunCooldown += GUN.interval;
        if (w.gunCooldown < 0) w.gunCooldown = 0;
        w.gunAmmo--;
        this.bullets.push(createBullet(p, 0.004, this.rng.next));
        this.emit('gun', { plane: p });
      }
      // ミサイル
      w.pylons[0] = Math.max(0, w.pylons[0] - dt);
      w.pylons[1] = Math.max(0, w.pylons[1] - dt);
      const autoFire = this.autopilot && this.targeting.locked && aspect(p, this.targeting.target).dist > 450;
      if ((this._missileReq || autoFire) && w.missiles > 0) {
        let idx = w.pylons[w.nextPylon] <= 0 ? w.nextPylon : w.pylons[1 - w.nextPylon] <= 0 ? 1 - w.nextPylon : -1;
        if (idx >= 0) {
          const t = this.targeting.locked ? this.targeting.target : null;
          const m = createMissile(p, t, idx === 0 ? -1 : 1);
          this.missiles.push(m);
          w.missiles--;
          w.pylons[idx] = MISSILE_RELOAD;
          w.nextPylon = 1 - idx;
          this.emit('missileLaunch', { missile: m, player: true });
        }
      }
    } else if (p.wreck && !p.removed) {
      stepWreck(p, dt);
    }
    this._missileReq = false;
    this._switchReq = false;

    // --- 敵 ---
    this.shared.missileCooldown -= dt;
    this.enemyLocking = false;
    for (const e of this.enemies) {
      if (e.removed) continue;
      if (!e.alive) {
        stepWreck(e, dt);
        continue;
      }
      const b = this.brains.get(e);
      this.enemyCtx.target = p.alive ? p : null;
      const c = aiStep(e, b, this.enemyCtx, dt);
      stepFlight(e, c, dt);
      if (c.fireGun && p.alive) {
        b.gunAcc = (b.gunAcc || 0) + dt;
        while (b.gunAcc >= GUN.interval) {
          b.gunAcc -= GUN.interval;
          this.bullets.push(createBullet(e, 0.006 + (1 - e.skill) * 0.012, this.rng.next));
          this.emit('gun', { plane: e });
        }
      }
      if (c.fireMissile && p.alive) {
        const m = createMissile(e, p, this.rng.sign());
        this.missiles.push(m);
        this.emit('missileLaunch', { missile: m, player: false });
      }
      if (p.alive && b.state === 'engage') {
        const a = aspect(e, p);
        if (a.dist < 2400 && a.angle < 0.45) this.enemyLocking = true;
      }
    }

    // --- 弾 ---
    for (const bl of this.bullets) {
      bl.prev.copy(bl.pos);
      bl.pos.addScaledVector(bl.vel, dt);
      bl.life -= dt;
      if (bl.life <= 0 || bl.pos.y < terrain.groundAt(bl.pos.x, bl.pos.z)) { bl.dead = true; continue; }
      if (bl.team === 'blue') {
        for (const e of this.enemies) {
          if (!e.alive) continue;
          if (segPointDist2(bl.prev, bl.pos, e.pos) < GUN.playerRadius * GUN.playerRadius) {
            bl.dead = true;
            this.damage(e, GUN.playerDamage, bl.owner, 'gun', bl.pos);
            break;
          }
        }
      } else if (p.alive && segPointDist2(bl.prev, bl.pos, p.pos) < GUN.enemyRadius * GUN.enemyRadius) {
        bl.dead = true;
        this.damage(p, GUN.enemyDamage, bl.owner, 'gun', bl.pos);
      }
    }
    this.bullets = this.bullets.filter((b) => !b.dead);

    // --- ミサイル ---
    const groundAt = terrain.groundAt;
    this.incoming.length = 0;
    for (const m of this.missiles) {
      if (m.dead) continue;
      const hit = stepMissile(m, dt, groundAt);
      if (hit) {
        this.emit('explode', { pos: m.pos.clone(), size: 1 });
        this.damage(hit, m.damage, m.owner, 'missile', m.pos);
        if (m.team === 'blue') this.emit('missileResult', { hit: true });
      } else if (m.dead) {
        this.emit('explode', { pos: m.pos.clone(), size: m.result === 'ground' ? 0.8 : 0.4 });
        if (m.team === 'blue' && m.target) this.emit('missileResult', { hit: false });
      } else if (m.result === 'miss' && !m.missReported) {
        m.missReported = true;
        if (m.team === 'blue') this.emit('missileResult', { hit: false });
      }
      if (!m.dead && m.team === 'red' && m.tracking && m.target === p) this.incoming.push(m);
    }
    this.missiles = this.missiles.filter((m) => !m.dead);
    this.autoCtx.missiles = this.missiles;
    this.enemyCtx.missiles = this.missiles;

    // --- 地面との衝突・残骸 ---
    for (const pl of this.planes) {
      if (pl.removed) continue;
      const g = groundAt(pl.pos.x, pl.pos.z);
      if (pl.alive && pl.pos.y < g + 3) {
        pl.pos.y = g + 3;
        this.kill(pl, null, 'crash');
        pl.removed = true;
        this.emit('explode', { pos: pl.pos.clone(), size: 2.2, ground: true });
      } else if (!pl.alive && pl.wreck && (pl.pos.y < g + 2 || pl.wreck.t > 9)) {
        pl.removed = true;
        this.emit('explode', { pos: pl.pos.clone(), size: 1.6, ground: true });
      }
    }

    this.updateMission(dt);
  }

  updateMission(dt) {
    const p = this.player;
    if (this.phase !== 'combat') {
      this.endTimer -= dt;
      if (this.endTimer <= 0) this.finish();
      return;
    }
    // 被弾警告
    if (p.alive && p.hp < 40 && !this.lowHpWarned) {
      this.lowHpWarned = true;
      this.radio(AWACS, 'ファルコン1、損傷が大きい！ 無理をするな！');
    }
    // 作戦空域
    const r = Math.hypot(p.pos.x, p.pos.z);
    if (p.alive && r > AREA_RADIUS) {
      if (this.outOfArea === 0) this.radio(AWACS, '作戦空域を離脱しつつある！ 直ちに戻れ！');
      this.outOfArea += dt;
      if (this.outOfArea > OUT_OF_AREA_LIMIT) return this.fail('作戦空域から離脱した');
    } else {
      this.outOfArea = 0;
    }
    if (!p.alive) return this.fail(p.deathCause === 'crash' ? '墜落' : '撃墜された');
    if (this.time >= this.mission.timeLimit) return this.fail('制限時間切れ');

    // ウェーブ進行
    const cur = this.waveSpawned[this.waveIndex] || [];
    if (cur.every((e) => !e.alive)) {
      const next = this.mission.waves[this.waveIndex + 1];
      if (next) {
        this.waveTimer += dt;
        if (this.waveTimer >= next.delay) {
          this.waveTimer = 0;
          this.spawnWave(this.waveIndex + 1);
        }
      } else {
        this.phase = 'success';
        this.endTimer = 3;
        this.radio(AWACS, '全敵機の撃墜を確認。ミッション完了だ、ファルコン1。帰還せよ。');
        this.emit('missionEnd', { success: true });
      }
    }
  }

  fail(reason) {
    if (this.phase !== 'combat') return;
    this.phase = 'failed';
    this.failReason = reason;
    this.endTimer = 3;
    this.emit('missionEnd', { success: false, reason });
  }

  finish() {
    if (this.ended) return;
    this.ended = true;
    const success = this.phase === 'success';
    const score = computeScore({
      success, kills: this.kills, aceKills: this.aceKills, time: this.time, hp: this.player.hp, timeLimit: this.mission.timeLimit,
    });
    this.score = score;
    this.result = {
      success,
      reason: success ? '' : this.failReason,
      kills: this.kills,
      total: this.mission.waves.reduce((n, w) => n + w.enemies.length, 0),
      time: this.time,
      hp: Math.max(0, this.player.hp),
      score,
      rank: rankFor(score, success),
      missilesUsed: 60 - this.weapons.missiles,
    };
    this.emit('result', { result: this.result });
  }
}

export function clampInput(c) {
  return { ...c, pitch: clamp(c.pitch || 0, -1, 1), roll: clamp(c.roll || 0, -1, 1), yaw: clamp(c.yaw || 0, -1, 1) };
}
