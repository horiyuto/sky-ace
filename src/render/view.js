// シミュレーション状態（レール座標）を Three.js のシーンに反映する
import * as THREE from 'three';
import { createSky, createLights, createFloor, createClouds, createStars, createEmbers, FOG_COLOR, SKIES, setSky } from './env.js';
import { createRailTerrain } from './terrainmesh.js';
import { createCity } from './city.js';
import {
  createJet, setBurner, createMissileMesh, createDrone, createFighter, createTurret, createMine, createHeavy,
  createBossBody, createPod, createCore, createRocket, createItem, createObstacle, flashMaterial, setModelQuality,
  createAsteroid, createBomb, FX_TIME,
} from './models.js';
import { Effects } from './effects.js';
import { CombatFx } from './combatfx.js';
import { RailCamera } from './camera.js';
import { createStageTerrain } from '../terrain.js';
import { SHOT, BEAM } from '../game.js';
import { ResolutionController, pixelRatioRange } from './resolution.js';

const FACTORY = {
  drone: createDrone, fighter: createFighter, turret: createTurret, mine: createMine, heavy: createHeavy,
  pod: createPod, core: createCore, rocket: createRocket, asteroid: createAsteroid, bomb: createBomb,
};

// 遠くの敵も見分けやすいよう、当たり判定より少し大きめに描く
const VISUAL_SCALE = { drone: 1.5, fighter: 1.35, mine: 1.3, turret: 1.15, rocket: 2.2, asteroid: 1.12, bomb: 1.3 };

// 地形のない面（宇宙）では、地形の代わりに何もしない置き物を使う
const NO_TERRAIN = { group: new THREE.Group(), update() {}, clear() {}, chunkCount: 0 };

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
    this.floor = createFloor(this.aniso, this.sky);
    this.scene.add(this.floor.mesh);
    this.stars = createStars(this.sky, this.lowQuality ? 700 : 1600);
    this.scene.add(this.stars);
    this.embers = createEmbers(this.lowQuality ? 110 : 260);
    this.scene.add(this.embers);
    this.clouds = null;
    this.terrain = null;
    this.city = null;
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
    // ボス本体は形（model）ごとに1つ作って使い回す
    this.bossBodies = {};
    this.bossObj = this.bossBody('fortress');
    this.smokeAt = new THREE.Vector3();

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

  /** model の形のボス本体（なければ作ってシーンに置く。見えない状態で返す） */
  bossBody(model) {
    if (!this.bossBodies[model]) {
      const g = createBossBody(model);
      g.visible = false;
      this.scene.add(g);
      this.bossBodies[model] = g;
    }
    return this.bossBodies[model];
  }

  buildStage(game) {
    const stage = game.stage;
    this.stage = stage;
    const sky = SKIES[stage.sky] ? stage.sky : 'day';
    if (this.terrain) {
      this.terrain.clear();
      this.scene.remove(this.terrain.group);
    }
    const detail = this.lowQuality ? 'low' : this.touch ? 'medium' : 'high';
    const ground = createStageTerrain(stage, { seed: 7 });
    if (stage.terrain.every((z) => z.type === 'void')) {
      this.terrain = NO_TERRAIN;
    } else {
      const glow = stage.terrain.some((z) => z.type === 'magma' || z.type === 'caldera' || z.type === 'city');
      this.terrain = createRailTerrain(ground, game.rail, { detail, anisotropy: this.aniso, glow });
      this.scene.add(this.terrain.group);
    }
    if (this.city) {
      this.scene.remove(this.city.group);
      this.city.dispose();
      this.city = null;
    }
    if (stage.terrain.some((z) => z.type === 'city')) {
      this.city = createCity(stage, game.rail, ground.heightAt, { detail, anisotropy: this.aniso });
      this.scene.add(this.city.group);
    }
    this.floor.setKind(stage.floor || 'sea');
    if (this.clouds) {
      this.scene.remove(this.clouds);
      this.clouds.geometry.dispose();
      this.clouds = null;
    }
    if (SKIES[sky].cloud) {
      this.clouds = this.createStageClouds(stage, sky, game.rail);
      this.scene.add(this.clouds);
    }
    for (const g of Object.values(this.bossBodies)) g.visible = false;
    this.bossObj = this.bossBody(stage.boss.model || 'fortress');
    const k = setSky(this, sky);
    for (const pool of [this.effects.smoke, this.effects.fire]) {
      pool.material.uniforms.fogNear.value = k.fogNear + 100;
      pool.material.uniforms.fogFar.value = k.fogFar;
    }
    this.updateEnvironment(k.below);
    this.warmup(stage);
  }

  /** 空ごとの雲: 低い雲（通り道の両側）と高い雲。雲海では雲の面に半分沈んだ雲を足す */
  createStageClouds(stage, sky, rail) {
    const length = stage.bossAt + 16000;
    const lq = this.lowQuality;
    const dawn = sky === 'dawn', night = sky === 'night', volcano = sky === 'volcano';
    return createClouds({
      count: lq ? (night ? 120 : 220) : night ? 220 : dawn ? 520 : 420,
      seed: 9 + stage.id,
      fogNear: 1500,
      fogFar: dawn ? 9000 : 8000,
      place: (rand) => {
        const s = -1000 + rand() * length;
        const low = rand() < (night ? 0.15 : dawn ? 0.6 : 0.45);
        let x, y, spread, size;
        if (low) {
          x = (rand() < 0.5 ? -1 : 1) * ((dawn ? 110 : 140) + rand() * 900);
          y = dawn ? -20 + rand() * 50 : volcano ? 120 + rand() * 260 : 150 + rand() * 220;
          spread = 120 + rand() * 200;
          size = dawn ? 0.34 + rand() * 0.2 : 0.28;
        } else {
          x = (rand() - 0.5) * 7000;
          y = volcano ? 500 + rand() * 900 : 900 + rand() * 1500;
          spread = 400 + rand() * 700;
          size = 0.8;
        }
        rail.toWorld(s, x, y, _v);
        return { x: _v.x, y: _v.y, z: _v.z, spread, size };
      },
    });
  }

  /** 敵・アイテム・障害物・爆発などのシェーダーを先にコンパイルし、初登場時の引っかかりをなくす */
  warmup(stage) {
    const tmp = [];
    for (const kind of Object.keys(FACTORY)) {
      const o = this.acquire(kind);
      o.group.position.set(0, -1e5, 0);
      tmp.push(o);
    }
    const items = ['repair', 'power'].map((k) => createItem(k));
    // このステージに出る障害物（種類ごとに1つ）。普段は隠れている部分（火柱など）も含める
    const seen = new Set();
    const samples = [];
    for (const ob of stage?.obstacles || []) {
      if (seen.has(ob.type)) continue;
      seen.add(ob.type);
      const g = createObstacle(ob, stage.style);
      g.position.set(0, -1e5, 0);
      g.traverse((c) => { c.visible = true; });
      samples.push(g);
    }
    const missile = this.getMissileObj();
    for (const g of [...items, ...samples]) this.scene.add(g);
    const flash = flashMaterial();
    const probe = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), flash);
    this.scene.add(probe);
    this.bossObj.visible = true;
    const walls = this.combat.walls;
    for (const g of walls) g.visible = true;
    try {
      this.renderer.compile(this.scene, this.camera);
    } finally {
      this.bossObj.visible = false;
      for (const g of walls) g.visible = false;
      this.scene.remove(probe);
      probe.geometry.dispose();
      for (const g of [...items, ...samples]) this.scene.remove(g);
      this.releaseMissile(missile);
      for (const o of tmp) this.release(o);
    }
  }

  /** 空を映り込み用の環境マップにする（機体・敵の金属感と、空の色に合った陰影）。below: 下半分（海・地面）の色 */
  updateEnvironment(below) {
    if (!this.pmrem) return;
    const env = new THREE.Scene();
    const sky = new THREE.Mesh(this.sky.geometry, this.sky.material);
    sky.scale.setScalar(10);
    sky.frustumCulled = false;
    env.add(sky);
    // 下半分は海・地面の色（空の霞のままだと機体の腹が白っぽく光る）
    const lower = new THREE.Mesh(
      new THREE.SphereGeometry(9, 24, 8, 0, Math.PI * 2, Math.PI / 2 + 0.03, Math.PI / 2 - 0.03),
      new THREE.MeshBasicMaterial({ color: below, side: THREE.BackSide, depthTest: false, fog: false }),
    );
    lower.renderOrder = 1;
    env.add(lower);
    const target = this.pmrem.fromScene(env, 0.02, 0.1, 100);
    lower.geometry.dispose();
    lower.material.dispose();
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
          this.rig.addShake(e.shape === 'h' ? 0.6 : 0.4);
          break;
        case 'bossDown':
          this.rig.addShake(1.2);
          break;
        case 'geyser': {
          // 火柱が噴き上がる瞬間
          const w = this.toWorld(e.at, _w);
          fx.eruption(w, 1.4);
          this.rig.addShake(0.25 * near(e.at, 250));
          break;
        }
        case 'splash':
          fx.eruption(this.toWorld(e.at, _w), 0.8);
          break;
        case 'bombLaunch': {
          // 溶岩から噴石が打ち上がる（ボスが投げるときはボスの下から）
          if (e.at.s - ps < 1500) fx.eruption(this.toWorld(e.at, _w), e.at.y > 10 ? 0.6 : 1);
          break;
        }
        case 'launch': {
          const w = this.toWorld({ s: e.at.s - 8, x: e.at.x, y: e.at.y - 6 }, _w);
          this.combat.ring(w, 16, '#7fe8ff', 0.45);
          fx.sparks(w, 6);
          break;
        }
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
    this.updateObstacles(dt, game);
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
    this.floor.update(this.time);
    FX_TIME.value = this.time;
    if (this.stars.visible) {
      this.stars.material.uniforms.time.value = this.time;
      this.stars.material.uniforms.ratio.value = this.pixelRatio;
    }
    if (this.embers.visible) {
      const u = this.embers.material.uniforms;
      // 火の粉の箱は自機の少し前に置く（後ろの粒は見えないので）
      this.camera.getWorldDirection(_w);
      u.origin.value.copy(this.camera.position).addScaledVector(_w, 150);
      u.time.value = this.time;
      u.scale.value = scale;
      u.ratio.value = this.pixelRatio;
    }
    if (this.city) this.city.update(p.s, this.time, { scale, ratio: this.pixelRatio, fog: this.scene.fog });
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
        case 'asteroid': {
          const b = g.userData.body;
          b.rotation.set(o.t * 0.6 + e.id, o.t * 0.9, o.t * 0.3);
          break;
        }
        case 'bomb': {
          const b = g.userData.body;
          b.rotation.set(o.t * 3.1, o.t * 2.3, 0);
          if (!o.last) o.last = new THREE.Vector3().copy(g.position);
          o.trailT = (o.trailT || 0) - dt;
          if (o.trailT <= 0) {
            o.trailT = this.lowQuality ? 0.05 : 0.03;
            this.effects.bombTrail(o.last, g.position);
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
      const { ring, stacks } = bo.userData;
      if (ring) ring.rotation.z += dt * 0.12;
      if (stacks && b.phase !== 'dead') {
        this.stackT = (this.stackT || 0) - dt;
        if (this.stackT <= 0) {
          this.stackT = this.lowQuality ? 0.16 : 0.08;
          bo.updateMatrixWorld();
          for (const v of stacks) this.effects.stackSmoke(this.smokeAt.copy(v).applyMatrix4(bo.matrixWorld));
        }
      }
    } else {
      bo.visible = false;
    }
    void p;
  }

  updateObstacles(dt, game) {
    const ps = game.player.s;
    const style = this.stage?.style || 'rock';
    for (const o of game.obstacles) {
      const rel = o.s - ps;
      const want = rel < 5600 && rel > -250;
      let g = this.obstacleObjs.get(o.id);
      if (want && !g) {
        g = createObstacle(o, style);
        const x = o.type === 'pillar' || o.type === 'tower' || o.type === 'rock' || o.type === 'geyser' ? o.x : 0;
        game.rail.toWorld(o.s, x, o.type === 'rock' ? o.y : 0, g.position);
        this.railQuat(o.s, g.quaternion);
        g.updateMatrixWorld(true);
        g.matrixAutoUpdate = false;
        this.scene.add(g);
        this.obstacleObjs.set(o.id, g);
      } else if (!want && g) {
        this.scene.remove(g);
        this.obstacleObjs.delete(o.id);
        continue;
      }
      if (!g) continue;
      const u = g.userData;
      if (u.dyn) u.dyn(o, dt, this.time);
      if (u.spin) u.spin.rotation.y += dt * 0.15;
      // 噴き上がっている火柱のまわりに炎を散らす（近くのものだけ）
      if (u.geyser && o.on && rel < 900) {
        const n = this.lowQuality ? 1 : 2;
        for (let i = 0; i < n; i++) this.effects.flame(g.position, o.r, o.top);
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
    // 横一文字のレーザー（shape 'h'）は、自機の少し後ろからボスまで、高さ ty に広がる光の板
    const beams = this.beamBuf;
    const walls = this.wallBuf || (this.wallBuf = []);
    let k = 0, kw = 0;
    const ps = game.player.s;
    for (const bm of game.beams) {
      const f = bm.from;
      if (bm.shape === 'h') {
        const o = walls[kw] || (walls[kw] = { center: new THREE.Vector3(), quat: new THREE.Quaternion(), len: 1, half: BEAM.wall, active: false });
        const s0 = ps - 80, s1 = Math.max(ps + 40, f.s);
        const sc = (s0 + s1) / 2;
        rail.toWorld(sc, 0, bm.ty, o.center);
        this.railQuat(sc, o.quat);
        o.len = s1 - s0;
        o.active = bm.t > bm.warn;
        kw++;
        continue;
      }
      const o = beams[k] || (beams[k] = { from: new THREE.Vector3(), to: new THREE.Vector3(), active: false });
      const rel = Math.max(40, f.s - ps);
      const u = (rel + 120) / rel;
      rail.toWorld(f.s, f.x, f.y, o.from);
      rail.toWorld(f.s - rel * u, f.x + (bm.tx - f.x) * u, f.y + (bm.ty - f.y) * u, o.to);
      o.active = bm.t > bm.warn;
      k++;
    }
    this.combat.updateBeams(beams.slice(0, k), this.time);
    this.combat.updateWalls(walls.slice(0, kw), this.time);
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
