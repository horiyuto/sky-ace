// レール用カメラ: 自機の後ろ上から、自機の動きに少し遅れて付いていく
import * as THREE from 'three';

const _p = new THREE.Vector3();
const _t = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const Z = new THREE.Vector3(0, 0, 1);

export class RailCamera {
  constructor(camera) {
    this.camera = camera;
    this.shake = 0;
    this.fov = 60;
    this.cx = 0;
    this.cy = 46;
    this.bank = 0;
    this.initialized = false;
  }

  addShake(a) {
    this.shake = Math.min(1.2, this.shake + a);
  }

  reset() {
    this.initialized = false;
    this.shake = 0;
  }

  baseFov(aspect) {
    // 縦長画面では縦の視野を広げ、左右に動いても自機が画面から出ないようにする
    return aspect < 0.8 ? 80 : aspect < 1.3 ? 70 : 60;
  }

  update(dt, game, aspect) {
    const cam = this.camera;
    const p = game.player;
    const rail = game.rail;
    const portrait = aspect < 1;
    const fx = portrait ? 0.86 : 0.68;
    const fy = portrait ? 0.78 : 0.66;
    const wantX = p.x * fx;
    const wantY = 46 + (p.y - 46) * fy;
    if (!this.initialized) {
      this.cx = wantX;
      this.cy = wantY;
      this.fov = this.baseFov(aspect);
      this.initialized = true;
    }
    const k = 1 - Math.exp(-dt * 6);
    this.cx += (wantX - this.cx) * k;
    this.cy += (wantY - this.cy) * k;
    const back = portrait ? 34 : 30;
    rail.toWorld(p.s - back, this.cx, this.cy + 9, _p);
    rail.toWorld(p.s + 140, this.cx * 0.8 + p.x * 0.12, this.cy + 2 + (p.y - this.cy) * 0.2, _t);
    cam.position.copy(_p);
    cam.up.set(0, 1, 0);
    cam.lookAt(_t);
    // 横移動に合わせて少しだけ傾ける
    this.bank += (-(p.vx / 64) * 0.07 - this.bank) * (1 - Math.exp(-dt * 5));
    _q.setFromAxisAngle(Z, this.bank);
    cam.quaternion.multiply(_q);

    if (this.shake > 0.001) {
      const s = this.shake * this.shake;
      _e.set((Math.random() - 0.5) * 0.035 * s, (Math.random() - 0.5) * 0.035 * s, (Math.random() - 0.5) * 0.03 * s);
      cam.quaternion.multiply(_q.setFromEuler(_e));
      this.shake = Math.max(0, this.shake - dt * 2.2);
    }
    const targetFov = this.baseFov(aspect) + (p.roll.t >= 0 ? 3 : 0);
    this.fov += (targetFov - this.fov) * (1 - Math.exp(-dt * 4));
    if (Math.abs(cam.fov - this.fov) > 0.01) {
      cam.fov = this.fov;
      cam.updateProjectionMatrix();
    }
  }
}
