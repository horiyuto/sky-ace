// シミュレーション状態を Three.js のシーンに反映する
import * as THREE from 'three';
import { createSky, createLights, createTerrainMesh, createSea, createClouds, FOG_COLOR, setDaylight } from './env.js';
import { createJet, setBurner, createMissileMesh } from './models.js';
import { Effects } from './effects.js';
import { CameraRig } from './camera.js';

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();

export class GameView {
  constructor(canvas, terrain, { quality = 'auto' } = {}) {
    this.canvas = canvas;
    this.terrain = terrain;
    this.quality = quality;
    const dpr = window.devicePixelRatio || 1;
    this.lowQuality = quality === 'low';
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: dpr < 2 && quality !== 'low',
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.maxPixelRatio = quality === 'low' ? 1 : quality === 'high' ? Math.min(dpr, 2) : Math.min(dpr, 1.75);
    this.pixelRatio = this.maxPixelRatio;
    this.minPixelRatio = Math.min(this.maxPixelRatio, 0.65);
    this.renderer.setPixelRatio(this.pixelRatio);

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(FOG_COLOR, 2500, 30000);
    this.camera = new THREE.PerspectiveCamera(62, 1, 2, 90000);
    this.rig = new CameraRig(this.camera);

    const aniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.sky = createSky();
    this.scene.add(this.sky);
    this.lights = createLights(this.scene);
    this.terrainMesh = createTerrainMesh(terrain, aniso);
    this.scene.add(this.terrainMesh);
    this.sea = createSea(aniso);
    this.scene.add(this.sea);
    this.clouds = createClouds({ count: this.lowQuality ? 260 : 520 });
    this.scene.add(this.clouds);
    this.effects = new Effects(this.scene, { lowQuality: this.lowQuality });

    this.planeObjs = new Map();
    this.missileObjs = new Map();
    this.missilePool = [];
    this.time = 0;
    this.frameTimes = [];
    this.adaptTimer = 0;
    this.goodTime = 0;
    this.game = null;
    this.resize();
  }

  setGame(game) {
    for (const o of this.planeObjs.values()) this.scene.remove(o.group);
    this.planeObjs.clear();
    for (const o of this.missileObjs.values()) this.releaseMissile(o);
    this.missileObjs.clear();
    this.effects.clear();
    this.game = game;
    setDaylight(this, game.mission.dusk);
    this.rig.snap(game.player);
    this.rig.orbitTarget.copy(game.player.pos);
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.width = w;
    this.height = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** フレーム時間から解像度を自動調整 */
  adapt(frameMs) {
    if (this.quality !== 'auto') return;
    this.frameTimes.push(frameMs);
    this.adaptTimer += frameMs;
    if (this.adaptTimer < 1000) return;
    const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length;
    this.frameTimes.length = 0;
    this.adaptTimer = 0;
    let pr = this.pixelRatio;
    if (avg > 21) {
      pr = Math.max(this.minPixelRatio, pr * 0.85);
      this.goodTime = 0;
    } else if (avg < 15) {
      this.goodTime++;
      if (this.goodTime >= 3) { pr = Math.min(this.maxPixelRatio, pr * 1.1); this.goodTime = 0; }
    } else {
      this.goodTime = 0;
    }
    if (Math.abs(pr - this.pixelRatio) > 0.01) {
      this.pixelRatio = pr;
      this.renderer.setPixelRatio(pr);
      this.renderer.setSize(this.width, this.height, false);
    }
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
    const fx = this.effects;
    const cam = this.camera.position;
    for (const e of events) {
      if (e.type === 'explode') {
        fx.explosion(e.pos, e.size || 1, !!e.ground);
        const d = e.pos.distanceTo(cam);
        if (d < 1500) this.rig.addShake(0.5 * (1 - d / 1500) * (e.size || 1));
      } else if (e.type === 'hit') {
        if (e.kind === 'gun') fx.sparks(e.pos, 4);
        if (e.player) this.rig.addShake(e.kind === 'missile' ? 0.9 : 0.12);
      } else if (e.type === 'kill') {
        fx.explosion(e.pos, e.plane.kind === 'ace' ? 1.8 : 1.4);
      } else if (e.type === 'gun' && e.plane === this.game?.player) {
        this.rig.addShake(0.015);
      }
    }
  }

  update(dt, { orbit = false } = {}) {
    const game = this.game;
    if (!game) return;
    this.time += dt;
    const fx = this.effects;

    // 機体
    for (const pl of game.planes) {
      let o = this.planeObjs.get(pl.id);
      if (!o) {
        o = { group: createJet(pl.kind), smokeT: 0, vaporT: 0 };
        this.planeObjs.set(pl.id, o);
        this.scene.add(o.group);
      }
      if (pl.removed) {
        o.group.visible = false;
        continue;
      }
      o.group.visible = !(pl === game.player && this.rig.mode === 'cockpit' && !orbit);
      o.group.position.copy(pl.pos);
      o.group.quaternion.copy(pl.quat);
      const thr = pl.alive ? (pl.boost ? 1 : pl.brake ? 0.05 : 0.35) : 0;
      setBurner(o.group, thr, 0.85 + Math.random() * 0.3);
      o.smokeT -= dt;
      if (!pl.alive) {
        if (o.smokeT <= 0) {
          o.smokeT = 0.03;
          fx.wreckSmoke(pl.pos, pl.vel, true);
        }
      } else if (pl.hp < pl.maxHp * 0.5 && o.smokeT <= 0) {
        o.smokeT = pl.hp < pl.maxHp * 0.25 ? 0.05 : 0.1;
        _v.set(0, 0, 8).applyQuaternion(pl.quat).add(pl.pos);
        fx.damageSmoke(_v, pl.hp < pl.maxHp * 0.25);
      }
      // 高G旋回時の翼端ヴェイパー
      if (pl.alive && pl.g > 5.5) {
        o.vaporT -= dt;
        const near = pl.pos.distanceToSquared(this.camera.position) < 1500 * 1500;
        if (near && o.vaporT <= 0) {
          o.vaporT = 0.016;
          for (const sx of [-1, 1]) {
            _w.set(sx * 6.3, 0, 3.6).applyQuaternion(pl.quat).add(pl.pos);
            fx.vapor(_w);
          }
        }
      }
    }

    // ミサイル
    const seen = new Set();
    for (const m of game.missiles) {
      seen.add(m);
      let o = this.missileObjs.get(m);
      if (!o) {
        o = this.getMissileObj();
        o.last.copy(m.prev);
        this.missileObjs.set(m, o);
      }
      o.group.position.copy(m.pos);
      _v.copy(m.pos).add(m.dir);
      o.group.lookAt(_v);
      o.group.rotateY(Math.PI); // lookAt は +Z を向けるので機首(-Z)に合わせる
      fx.missileTrail(o.last, m.pos, m.team === 'blue');
      o.last.copy(m.pos);
    }
    for (const [m, o] of this.missileObjs) {
      if (!seen.has(m)) {
        // 最後の位置まで軌跡を伸ばしてから回収
        fx.missileTrail(o.last, m.pos, m.team === 'blue');
        this.releaseMissile(o);
        this.missileObjs.delete(m);
      }
    }

    // 機銃
    if (game.weapons.firing && game.player.alive) {
      _v.set(0.9, 0.2, -9).applyQuaternion(game.player.quat).add(game.player.pos);
      fx.muzzle(_v);
    }
    fx.updateTracers(game.bullets);

    this.rig.update(dt, game.player, {
      groundAt: this.terrain.groundAt,
      aspect: this.camera.aspect,
      orbit: orbit || !game.player.alive,
    });
    this.camera.updateMatrixWorld();
    fx.update(dt);
    fx.setScale((this.height * this.pixelRatio * this.camera.projectionMatrix.elements[5]) / 2);
    this.sea.update(this.time);
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  /** ワールド座標 → 画面座標(CSS px)。背後なら null */
  project(pos, out = { x: 0, y: 0, behind: false }) {
    _v.copy(pos).applyMatrix4(this.camera.matrixWorldInverse);
    out.behind = _v.z > -1;
    _v.applyMatrix4(this.camera.projectionMatrix);
    out.x = (_v.x * 0.5 + 0.5) * this.width;
    out.y = (-_v.y * 0.5 + 0.5) * this.height;
    return out;
  }
}
