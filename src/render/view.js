// シミュレーション状態（レール座標）を Three.js のシーンに反映する
import * as THREE from 'three';
import { createSky, createLights, createSea, createClouds, FOG_COLOR, setDaylight } from './env.js';
import { createRailTerrain } from './terrainmesh.js';
import {
  createJet, setBurner, createMissileMesh, createDrone, createFighter, createTurret, createMine, createHeavy,
  createBossBody, createPod, createCore, createRocket, createItem, createObstacle, flashMaterial, setModelQuality,
} from './models.js';
import { Effects } from './effects.js';
import { CombatFx } from './combatfx.js';
import { RailCamera } from './camera.js';
import { createStageTerrain } from '../terrain.js';
import { SHOT } from '../game.js';
import { ResolutionController, pixelRatioRange } from './resolution.js';

const FACTORY = {
  drone: createDrone, fighter: createFighter, turret: createTurret, mine: createMine, heavy: createHeavy,
  pod: createPod, core: createCore, rocket: createRocket,
};

// 遠くの敵も見分けやすいよう、当たり判定より少し大きめに描く
const VISUAL_SCALE = { drone: 1.5, fighter: 1.35, mine: 1.3, turret: 1.15, rocket: 2.2 };

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _back = new THREE.Vector3();
const _frame = { pos: new THREE.Vector3(), fwd: new THREE.Vector3(), right: new THREE.Vector3(), up: new THREE.Vector3() };
const FLIP = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);

function setFlash(group, on) {
  if (group.userData.flashOn === on) return;
  group.userData.flashOn = on;
  group.traverse((o) => {
    if (o.isMesh && o.userData.baseMat) o.material = on ? flashMaterial() : o.userData.baseMat;
  });
}

export class GameView {
  /**
   * quality: 'low' | 'auto' | 'high'。touch: スマホ・タブレット。
   * antialias: true / false で固定（未指定なら描画倍率の上限から決める）
   */
  constructor(canvas, { quality = 'auto', touch = false, antialias = null } = {}) {
    this.canvas = canvas;
    this.quality = quality;
    this.touch = touch;
    this.lowQuality = quality === 'low';
    const range = this.pixelRange();
    this.res = new ResolutionController({ ...range, adaptive: quality === 'auto' });
    // MSAA は画素が大きい（倍率が低い）ときだけ使う。高精細画面では画素が細かく、MSAA の負担のほうが大きい
    this.antialias = antialias ?? (quality !== 'low' && range.max < 1.75);
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: this.antialias,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.pixelRatio = this.res.ratio;
    this.renderer.setPixelRatio(this.pixelRatio);
    this.aniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    setModelQuality(this.lowQuality);
    const gl = this.renderer.getContext();
    this.maxPointSize = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)?.[1] || 256;
    this.pmrem = this.lowQuality ? null : new THREE.PMREMGenerator(this.renderer);
    this.envTarget = null;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(FOG_COLOR, 700, 5200);
    this.camera = new THREE.PerspectiveCamera(60, 1, 1, 14000);
    this.rig = new RailCamera(this.camera);

    this.sky = createSky();
    this.scene.add(this.sky);
    this.lights = createLights(this.scene);
    this.sea = createSea(this.aniso, this.sky);
    this.scene.add(this.sea);
    this.clouds = null;
    this.terrain = null;
    this.stage = null;
    this.effects = new Effects(this.scene, { lowQuality: this.lowQuality });
    for (const pool of [this.effects.smoke, this.effects.fire]) {
      pool.material.uniforms.fogNear.value = 900;
      pool.material.uniforms.fogFar.value = 5200;
      pool.material.uniforms.fogColor.value = this.scene.fog.color;
    }
    this.combat = new CombatFx(this.scene, { lowQuality: this.lowQuality });
    this.scene.add(this.combat.lines);

    this.playerObj = createJet('player');
    this.scene.add(this.playerObj);
    this.playerWorld = new THREE.Vector3();
    this.bossObj = createBossBody();
    this.bossObj.visible = false;
    this.scene.add(this.bossObj);

    this.enemyObjs = new Map();
    this.pools = {};
    this.obstacleObjs = new Map();
    this.itemObjs = new Map();
    this.missileObjs = new Map();
    this.missilePool = [];
    this.boltBuf = [];
    this.orbBuf = [];
    this.beamBuf = [];
    this.time = 0;
    this.stamp = 0;
    this.game = null;
    this.resize();
  }

  setGame(game) {
    for (const [, o] of this.enemyObjs) this.release(o);
    this.enemyObjs.clear();
    for (const g of this.obstacleObjs.values()) this.scene.remove(g);
    this.obstacleObjs.clear();
    for (const g of this.itemObjs.values()) this.scene.remove(g);
    this.itemObjs.clear();
    for (const o of this.missileObjs.values()) this.releaseMissile(o);
    this.missileObjs.clear();
    this.effects.clear();
    this.combat.clear();
    this.game = game;
    if (this.stage !== game.stage) this.buildStage(game);
    this.terrain.clear();
    this.terrain.update(game.player.s, Infinity);
    this.bossObj.visible = false;
    this.rig.reset();
    this.res.reset(1500);
  }

  buildStage(game) {
    const stage = game.stage;
    this.stage = stage;
    if (this.terrain) {
      this.terrain.clear();
      this.scene.remove(this.terrain.group);
    }
    const detail = this.lowQuality ? 'low' : this.touch ? 'medium' : 'high';
    this.terrain = createRailTerrain(createStageTerrain(stage, { seed: 7 }), game.rail, { detail, anisotropy: this.aniso });
    this.scene.add(this.terrain.group);
    if (this.clouds) {
      this.scene.remove(this.clouds);
      this.clouds.geometry.dispose();
    }
    const rail = game.rail;
    const length = stage.bossAt + 16000;
    this.clouds = createClouds({
      count: this.lowQuality ? 220 : 420,
      seed: 9 + stage.id,
      fogNear: 1500,
      fogFar: 8000,
      place: (rand) => {
        const s = -1000 + rand() * length;
        const low = rand() < 0.45;
        const x = low ? (rand() < 0.5 ? -1 : 1) * (140 + rand() * 900) : (rand() - 0.5) * 7000;
        const y = low ? 150 + rand() * 220 : 900 + rand() * 1500;
        rail.toWorld(s, x, y, _v);
        return { x: _v.x, y: _v.y, z: _v.z, spread: low ? 120 + rand() * 200 : 400 + rand() * 700, size: low ? 0.28 : 0.8 };
      },
    });
    this.scene.add(this.clouds);
    setDaylight(this, stage.dusk);
    this.scene.fog.near = stage.dusk ? 600 : 800;
    this.scene.fog.far = stage.dusk ? 4700 : 5300;
    this.updateEnvironment(stage.dusk);
    this.warmup();
  }

  /** 敵・アイテム・爆発などのシェーダーを先にコンパイルし、初登場時の引っかかりをなくす */
  warmup() {
    const tmp = [];
    for (const kind of Object.keys(FACTORY)) {
      const o = this.acquire(kind);
      o.group.position.set(0, -1e5, 0);
      tmp.push(o);
    }
    const items = ['repair', 'power'].map((k) => createItem(k));
    const missile = this.getMissileObj();
    for (const g of items) this.scene.add(g);
    const flash = flashMaterial();
    const probe = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), flash);
    this.scene.add(probe);
    this.bossObj.visible = true;
    try {
      this.renderer.compile(this.scene, this.camera);
    } finally {
      this.bossObj.visible = false;
      this.scene.remove(probe);
      probe.geometry.dispose();
      for (const g of items) this.scene.remove(g);
      this.releaseMissile(missile);
      for (const o of tmp) this.release(o);
    }
  }

  /** 空を映り込み用の環境マップにする（機体・敵の金属感と、空の色に合った陰影） */
  updateEnvironment(dusk) {
    if (!this.pmrem) return;
    const env = new THREE.Scene();
    const sky = new THREE.Mesh(this.sky.geometry, this.sky.material);
    sky.scale.setScalar(10);
    sky.frustumCulled = false;
    env.add(sky);
    // 下半分は海の色（空の霞のままだと機体の腹が白っぽく光る）
    const below = new THREE.Mesh(
      new THREE.SphereGeometry(9, 24, 8, 0, Math.PI * 2, Math.PI / 2 + 0.03, Math.PI / 2 - 0.03),
      new THREE.MeshBasicMaterial({ color: dusk ? '#2a2c48' : '#16466a', side: THREE.BackSide, depthTest: false, fog: false }),
    );
    below.renderOrder = 1;
    env.add(below);
    const target = this.pmrem.fromScene(env, 0.02, 0.1, 100);
    below.geometry.dispose();
    below.material.dispose();
    if (this.envTarget) this.envTarget.dispose();
    this.envTarget = target;
    this.scene.environment = target.texture;
  }

  pixelRange() {
    return pixelRatioRange({
      dpr: window.devicePixelRatio || 1,
      width: window.innerWidth,
      height: window.innerHeight,
      quality: this.quality,
      touch: this.touch,
    });
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.width = w;
    this.height = h;
    const { min, max } = this.pixelRange();
    if (min !== this.res.min || max !== this.res.max) this.res.setRange(min, max);
    else this.res.reset(1000);
    this.pixelRatio = this.res.ratio;
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** フレーム間隔から描画解像度を自動調整（判定は resolution.js） */
  adapt(frameMs) {
    if (this.quality === 'fixed') return;
    const r = this.res.sample(frameMs);
    if (r === null) return;
    this.pixelRatio = r;
    this.renderer.setPixelRatio(r);
    this.renderer.setSize(this.width, this.height, false);
  }

  railQuat(s, out) {
    this.game.rail.frame(s, _frame);
    _back.copy(_frame.fwd).negate();
    _m.makeBasis(_frame.right, _frame.up, _back);
    return out.setFromRotationMatrix(_m);
  }

  toWorld(at, out = new THREE.Vector3()) {
    return this.game.rail.toWorld(at.s, at.x, at.y, out);
  }

  acquire(kind) {
    const pool = this.pools[kind] || (this.pools[kind] = []);
    const group = pool.pop() || FACTORY[kind]();
    group.scale.setScalar(VISUAL_SCALE[kind] || 1);
    this.scene.add(group);
    return { kind, group, stamp: 0, t: 0 };
  }

  release(o) {
    this.scene.remove(o.group);
    setFlash(o.group, false);
    o.group.visible = true;
    (this.pools[o.kind] || (this.pools[o.kind] = [])).push(o.group);
  }

  getMissileObj() {
    const o = this.missilePool.pop() || { group: createMissileMesh(), last: new THREE.Vector3() };
    this.scene.add(o.group);
    return o;
  }

  releaseMissile(o) {
    this.scene.remove(o.group);
    this.missilePool.push(o);
  }

  onEvents(events) {
    const game = this.game;
    if (!game) return;
    const fx = this.effects;
    const ps = game.player.s;
    const near = (at, range) => Math.max(0, 1 - Math.abs(at.s - ps) / range);
    for (const e of events) {
      switch (e.type) {
        case 'explode': {
          const w = this.toWorld(e.at, _w);
          const size = e.size || 1;
          fx.explosion(w, size);
          this.combat.ring(w, 10 * size, '#ffd28a', 0.45);
          this.rig.addShake(0.45 * size * near(e.at, 350));
          break;
        }
        case 'kill': {
          if (e.kind === 'rocket') {
            fx.explosion(this.toWorld(e.at, _w), 0.6);
            break;
          }
          const w = this.toWorld(e.at, _w);
          const size = e.big ? (e.kind === 'core' ? 2.6 : 1.9) : e.kind === 'fighter' ? 1.3 : 1;
          fx.explosion(w, size);
          this.combat.ring(w, e.big ? 50 : 18, e.chain >= 3 ? '#ffe36a' : '#ffd28a', e.big ? 0.8 : 0.42);
          this.rig.addShake((e.big ? 0.7 : 0.12) * near(e.at, 500));
          break;
        }
        case 'hit':
          if (e.by === 'shot') fx.sparks(this.toWorld(e.at, _w), 3);
          break;
        case 'ping':
          this.combat.ring(this.toWorld(e.at, _w), 4, '#9fe8ff', 0.18);
          break;
        case 'spark':
          fx.sparks(this.toWorld(e.at, _w), 4);
          break;
        case 'deflect': {
          const w = this.toWorld(e.at, _w);
          this.combat.ring(w, 9, '#9fe8ff', 0.3);
          fx.sparks(w, 4);
          break;
        }
        case 'damage':
          this.rig.addShake(e.cause === 'beam' ? 0.9 : 0.55);
          fx.sparks(this.playerWorld, 8);
          break;
        case 'crash':
          this.rig.addShake(1.0);
          fx.sparks(this.playerWorld, 14);
          break;
        case 'shot':
          this.muzzle = 0.05;
          break;
        case 'item':
          this.combat.ring(this.playerWorld, 14, e.kind === 'repair' ? '#3dff8a' : '#ffae2a', 0.5);
          break;
        case 'beam':
          this.rig.addShake(0.4);
          break;
        case 'bossDown':
          this.rig.addShake(1.2);
          break;
        default:
          break;
      }
    }
  }

  update(dt) {
    const game = this.game;
    if (!game) return;
    this.time += dt;
    this.stamp++;
    const rail = game.rail;
    const p = game.player;
    const fx = this.effects;
    this.terrain.update(p.s, 2);

    // 自機
    rail.toWorld(p.s, p.x, p.y, this.playerWorld);
    const po = this.playerObj;
    po.position.copy(this.playerWorld);
    let spin = 0;
    if (p.roll.t >= 0) {
      const u = Math.min(1, p.roll.t / 0.55);
      spin = -p.roll.dir * Math.PI * 2 * (1 - (1 - u) * (1 - u));
    }
    _e.set(p.vy / 52 * 0.28, -p.vx / 64 * 0.2, -p.vx / 64 * 0.7 + spin);
    this.railQuat(p.s, po.quaternion).multiply(_q.setFromEuler(_e));
    const blink = p.invuln > 0 && p.hurt > 0 && Math.floor(this.time * 24) % 2 === 0;
    po.visible = p.alive && !blink;
    setBurner(po, p.alive ? 0.65 : 0, 0.85 + Math.random() * 0.3);
    if (p.alive && p.shield < 30) {
      this.smokeT = (this.smokeT || 0) - dt;
      if (this.smokeT <= 0) {
        this.smokeT = 0.06;
        fx.damageSmoke(this.playerWorld, p.shield < 15);
      }
    }
    if (this.muzzle > 0) {
      this.muzzle -= dt;
      const offs = p.power >= 2 ? [-2.4, 2.4] : [0];
      for (const off of offs) fx.muzzle(rail.toWorld(p.s + 9, p.x + off, p.y - 0.5, _w));
    }

    this.updateEnemies(dt, game);
    this.updateObstacles(game);
    this.updateItems(dt, game);
    this.updateMissiles(game);
    this.updateProjectiles(game);
    this.combat.updateLines(game, rail, this.camera);

    this.rig.update(dt, game, this.camera.aspect);
    this.camera.updateMatrixWorld();
    fx.update(dt);
    this.combat.update(dt, this.camera);
    const scale = (this.height * this.pixelRatio * this.camera.projectionMatrix.elements[5]) / 2;
    fx.setScale(scale, Math.min(this.maxPointSize, 300 * Math.max(1, this.pixelRatio)));
    this.combat.setScale(scale, this.pixelRatio);
    this.sea.update(this.time);
  }

  updateEnemies(dt, game) {
    const p = game.player;
    for (const e of game.enemies) {
      if (e.removed) continue;
      let o = this.enemyObjs.get(e);
      if (!o) {
        o = this.acquire(e.kind);
        this.enemyObjs.set(e, o);
      }
      o.stamp = this.stamp;
      const g = o.group;
      g.visible = e.alive;
      if (!e.alive) continue;
      o.t += dt;
      game.rail.toWorld(e.s, e.x, e.y, g.position);
      switch (e.kind) {
        case 'drone':
        case 'pod':
          g.lookAt(this.playerWorld);
          if (e.kind === 'drone') g.rotateZ(Math.sin(o.t * 3 + e.id) * 0.3 - e.vx * 0.012);
          break;
        case 'fighter':
          this.railQuat(e.s, g.quaternion).multiply(FLIP);
          g.rotateZ(e.vx * 0.02);
          break;
        case 'turret': {
          this.railQuat(e.s, g.quaternion);
          g.updateMatrixWorld(true);
          g.userData.gun.lookAt(this.playerWorld);
          break;
        }
        case 'mine':
          g.rotation.set(o.t * 0.7, o.t * 1.1, 0);
          g.userData.light.visible = Math.floor(o.t * 3 + e.id) % 2 === 0;
          break;
        case 'heavy':
          this.railQuat(e.s, g.quaternion);
          g.rotateZ(-e.vx * 0.012);
          break;
        case 'core': {
          this.railQuat(e.s, g.quaternion);
          const { shell, glowM } = g.userData;
          const open = !e.shielded;
          const k = 1 - Math.exp(-dt * 3);
          const want = open ? 1.75 : 1;
          shell.scale.setScalar(shell.scale.x + (want - shell.scale.x) * k);
          shell.rotation.z += dt * (open ? 1.5 : 0.3);
          shell.visible = shell.scale.x < 1.7;
          glowM.color.setHSL(0.01, 1, open ? 0.42 + Math.sin(this.time * 9) * 0.12 : 0.16);
          break;
        }
        case 'rocket': {
          game.rail.dirToWorld(e.s, e.vS - game.railSpeed, e.vx, e.vy, _v);
          _w.copy(g.position).add(_v);
          g.lookAt(_w);
          g.rotateY(Math.PI);
          o.trailT = (o.trailT || 0) - dt;
          if (!o.last) o.last = new THREE.Vector3().copy(g.position);
          if (o.trailT <= 0) {
            o.trailT = 0.03;
            this.effects.missileTrail(o.last, g.position, false);
            o.last.copy(g.position);
          }
          break;
        }
        default:
          break;
      }
      setFlash(g, e.hitFlash > 0);
    }
    for (const [e, o] of this.enemyObjs) {
      if (o.stamp !== this.stamp || e.removed) {
        o.last = null;
        this.release(o);
        this.enemyObjs.delete(e);
      }
    }

    // ボス本体
    const b = game.boss;
    const bo = this.bossObj;
    if (b && b.y > -80 && b.rel < 1400) {
      bo.visible = true;
      game.rail.toWorld(b.s, b.x, b.y, bo.position);
      this.railQuat(b.s, bo.quaternion);
      if (b.phase === 'dead') bo.rotateX(-b.deadT * 0.12).rotateZ(b.deadT * 0.08);
      else bo.rotateZ(-Math.cos(0.34 * Math.max(0, b.t - 4.5)) * 0.05);
    } else {
      bo.visible = false;
    }
    void p;
  }

  updateObstacles(game) {
    const ps = game.player.s;
    for (const o of game.obstacles) {
      const rel = o.s - ps;
      const want = rel < 5600 && rel > -250;
      let g = this.obstacleObjs.get(o.id);
      if (want && !g) {
        g = createObstacle(o);
        const x = o.type === 'pillar' || o.type === 'tower' ? o.x : 0;
        game.rail.toWorld(o.s, x, 0, g.position);
        this.railQuat(o.s, g.quaternion);
        g.updateMatrixWorld(true);
        g.matrixAutoUpdate = false;
        this.scene.add(g);
        this.obstacleObjs.set(o.id, g);
      } else if (!want && g) {
        this.scene.remove(g);
        this.obstacleObjs.delete(o.id);
      }
    }
  }

  updateItems(dt, game) {
    const ps = game.player.s;
    const seen = new Set();
    for (const it of game.items) {
      if (it.taken || it.s - ps > 5000) continue;
      seen.add(it);
      let g = this.itemObjs.get(it);
      if (!g) {
        g = createItem(it.kind);
        this.itemObjs.set(it, g);
        this.scene.add(g);
      }
      game.rail.toWorld(it.s, it.x, it.y, g.position);
      g.rotation.y += dt * 2.4;
      if (g.userData.ring) g.userData.ring.rotation.x += dt * 3;
      g.scale.setScalar(1 + Math.sin(this.time * 6) * 0.08);
    }
    for (const [it, g] of this.itemObjs) {
      if (!seen.has(it)) {
        this.scene.remove(g);
        this.itemObjs.delete(it);
      }
    }
  }

  updateMissiles(game) {
    const seen = new Set();
    const rail = game.rail;
    for (const m of game.missiles) {
      seen.add(m);
      let o = this.missileObjs.get(m);
      rail.toWorld(m.s, m.x, m.y, _v);
      if (!o) {
        o = this.getMissileObj();
        o.last.copy(_v);
        this.missileObjs.set(m, o);
      }
      o.group.position.copy(_v);
      rail.dirToWorld(m.s, m.ds, m.dx, m.dy, _w);
      _w.add(_v);
      o.group.lookAt(_w);
      o.group.rotateY(Math.PI);
      this.effects.missileTrail(o.last, _v, true);
      o.last.copy(_v);
    }
    for (const [m, o] of this.missileObjs) {
      if (!seen.has(m)) {
        this.releaseMissile(o);
        this.missileObjs.delete(m);
      }
    }
  }

  updateProjectiles(game) {
    const rail = game.rail;
    const rs = game.railSpeed;
    // 自機の弾: 進む向き（自機から見た相対速度）に伸ばした光の棒
    const bolts = this.boltBuf;
    let n = 0;
    for (const b of game.shots) {
      const o = bolts[n] || (bolts[n] = { wa: new THREE.Vector3(), wb: new THREE.Vector3(), big: false });
      const rv = b.vS - rs;
      const len = Math.hypot(rv, b.vx, b.vy) || 1;
      // 撃った直後は銃口より後ろに伸ばさない
      const L = Math.min(b.big ? 24 : 20, (SHOT.life - b.life) * SHOT.speed + 3);
      rail.toWorld(b.s, b.x, b.y, o.wb);
      rail.toWorld(b.s - (rv / len) * L, b.x - (b.vx / len) * L, b.y - (b.vy / len) * L, o.wa);
      o.big = b.big;
      n++;
    }
    this.combat.updateBolts(bolts.slice(0, n));

    const orbs = this.orbBuf;
    let m = 0;
    for (const b of game.enemyShots) {
      const o = orbs[m] || (orbs[m] = { w: new THREE.Vector3(), r: 1, big: false });
      rail.toWorld(b.s, b.x, b.y, o.w);
      o.r = b.r;
      o.big = b.big;
      m++;
    }
    this.combat.updateOrbs(orbs.slice(0, m), this.time);

    // ボスのビーム: コアから、狙った点 (tx, ty) を通って自機の後ろまで
    const beams = this.beamBuf;
    let k = 0;
    const ps = game.player.s;
    for (const bm of game.beams) {
      const o = beams[k] || (beams[k] = { from: new THREE.Vector3(), to: new THREE.Vector3(), active: false });
      const f = bm.from;
      const rel = Math.max(40, f.s - ps);
      const u = (rel + 120) / rel;
      rail.toWorld(f.s, f.x, f.y, o.from);
      rail.toWorld(f.s - rel * u, f.x + (bm.tx - f.x) * u, f.y + (bm.ty - f.y) * u, o.to);
      o.active = bm.t > bm.warn;
      k++;
    }
    this.combat.updateBeams(beams.slice(0, k), this.time);
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  /** ワールド座標 → 画面座標(CSS px) */
  project(pos, out = { x: 0, y: 0, behind: false }) {
    _v.copy(pos).applyMatrix4(this.camera.matrixWorldInverse);
    out.behind = _v.z > -1;
    _v.applyMatrix4(this.camera.projectionMatrix);
    out.x = (_v.x * 0.5 + 0.5) * this.width;
    out.y = (-_v.y * 0.5 + 0.5) * this.height;
    return out;
  }

  /** レール座標 → 画面座標 */
  projectRail(s, x, y, out) {
    this.game.rail.toWorld(s, x, y, _w);
    return this.project(_w, out);
  }
}
