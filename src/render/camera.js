// カメラ: 追従（遅れ付き）・コクピット・周回（撃墜時/リザルト）
import * as THREE from 'three';

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.045);

export class CameraRig {
  constructor(camera) {
    this.camera = camera;
    this.mode = 'chase';
    this.quat = new THREE.Quaternion();
    this.pos = new THREE.Vector3();
    this.shake = 0;
    this.fov = 62;
    this.back = 30;
    this.orbitAngle = 0;
    this.orbitTarget = new THREE.Vector3();
    this.initialized = false;
  }

  cycle() {
    this.mode = this.mode === 'chase' ? 'cockpit' : 'chase';
    return this.mode;
  }

  addShake(a) {
    this.shake = Math.min(1.2, this.shake + a);
  }

  snap(plane) {
    this.quat.copy(plane.quat);
    this.back = 30;
    this.shake = 0;
    this.fov = this.baseFov(this.camera.aspect);
    this.initialized = false;
  }

  baseFov(aspect) {
    // 縦長画面では縦の視野を広げて横方向の視界を確保する
    return aspect < 1 ? 78 : aspect < 1.5 ? 66 : 60;
  }

  update(dt, plane, { groundAt, aspect, orbit = false } = {}) {
    const cam = this.camera;
    let targetFov = this.baseFov(aspect);
    if (orbit || !plane) {
      // 周回カメラ
      if (plane) this.orbitTarget.lerp(plane.pos, 1 - Math.exp(-dt * 4));
      this.orbitAngle += dt * 0.25;
      const r = 70;
      cam.position.set(
        this.orbitTarget.x + Math.cos(this.orbitAngle) * r,
        this.orbitTarget.y + 22,
        this.orbitTarget.z + Math.sin(this.orbitAngle) * r,
      );
      if (groundAt) cam.position.y = Math.max(cam.position.y, groundAt(cam.position.x, cam.position.z) + 8);
      cam.up.set(0, 1, 0);
      cam.lookAt(this.orbitTarget);
      this.fov += (targetFov - this.fov) * (1 - Math.exp(-dt * 3));
      cam.fov = this.fov;
      cam.updateProjectionMatrix();
      return;
    }
    this.orbitTarget.copy(plane.pos);

    if (plane.boost) targetFov += 8;
    else if (plane.brake) targetFov -= 4;
    this.fov += (targetFov - this.fov) * (1 - Math.exp(-dt * 2.5));

    if (this.mode === 'cockpit') {
      this.quat.copy(plane.quat);
      _v.set(0, 1.15, -4.2).applyQuaternion(plane.quat).add(plane.pos);
      cam.position.copy(_v);
      cam.quaternion.copy(plane.quat);
    } else {
      if (!this.initialized) {
        this.quat.copy(plane.quat);
        this.initialized = true;
      }
      // 姿勢は少し遅れて追従（旋回時に機体が画面内で動く）
      this.quat.slerp(plane.quat, 1 - Math.exp(-dt * 7.5));
      this.back += ((plane.boost ? 34 : 30) - this.back) * (1 - Math.exp(-dt * 6));
      _v.set(0, 6.2, this.back).applyQuaternion(this.quat).add(plane.pos);
      cam.position.copy(_v);
      if (groundAt) {
        const g = groundAt(cam.position.x, cam.position.z) + 3;
        if (cam.position.y < g) cam.position.y = g;
      }
      cam.quaternion.copy(this.quat).multiply(_tilt);
    }

    if (this.shake > 0.001) {
      const s = this.shake * this.shake;
      _q.setFromEuler(new THREE.Euler((Math.random() - 0.5) * 0.03 * s, (Math.random() - 0.5) * 0.03 * s, (Math.random() - 0.5) * 0.02 * s));
      cam.quaternion.multiply(_q);
      this.shake = Math.max(0, this.shake - dt * 1.8);
    }
    cam.fov = this.fov;
    cam.updateProjectionMatrix();
  }
}
