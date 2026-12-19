// エフェクト: 煙・炎のパーティクル、曳光弾、爆発の閃光
import * as THREE from 'three';
import { puffTexture, FOG_COLOR } from './env.js';

const vert = /* glsl */ `
  attribute float size;
  attribute float alpha;
  attribute vec3 color;
  uniform float scale;
  uniform float fogNear, fogFar;
  varying float vAlpha;
  varying vec3 vColor;
  varying float vFog;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = clamp(size * scale / max(-mv.z, 0.1), 1.0, 384.0);
    // カメラ直前の粒子は画面を覆うので薄くする
    vAlpha = alpha * smoothstep(8.0, 30.0, -mv.z);
    vColor = color;
    vFog = smoothstep(fogNear, fogFar, -mv.z);
  }`;

const fragSmoke = /* glsl */ `
  uniform sampler2D map;
  uniform vec3 fogColor;
  varying float vAlpha;
  varying vec3 vColor;
  varying float vFog;
  void main() {
    float a = texture2D(map, gl_PointCoord).a * vAlpha;
    if (a < 0.01) discard;
    gl_FragColor = vec4(mix(vColor, fogColor, vFog), a * (1.0 - vFog * 0.7));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

const fragFire = /* glsl */ `
  uniform sampler2D map;
  varying float vAlpha;
  varying vec3 vColor;
  varying float vFog;
  void main() {
    float a = texture2D(map, gl_PointCoord).a * vAlpha * (1.0 - vFog);
    if (a < 0.01) discard;
    gl_FragColor = vec4(vColor * a, a);
    #include <colorspace_fragment>
  }`;

class ParticlePool {
  constructor(capacity, additive, texture) {
    this.cap = capacity;
    this.count = 0;
    this.pos = new Float32Array(capacity * 3);
    this.vel = new Float32Array(capacity * 3);
    this.col = new Float32Array(capacity * 3);
    this.life = new Float32Array(capacity);
    this.maxLife = new Float32Array(capacity);
    this.s0 = new Float32Array(capacity);
    this.s1 = new Float32Array(capacity);
    this.a0 = new Float32Array(capacity);
    this.drag = new Float32Array(capacity);
    this.rise = new Float32Array(capacity);

    const geo = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.BufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.aSize = new THREE.BufferAttribute(new Float32Array(capacity), 1).setUsage(THREE.DynamicDrawUsage);
    this.aAlpha = new THREE.BufferAttribute(new Float32Array(capacity), 1).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.aPos);
    geo.setAttribute('color', this.aCol);
    geo.setAttribute('size', this.aSize);
    geo.setAttribute('alpha', this.aAlpha);
    geo.setDrawRange(0, 0);
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        map: { value: texture },
        scale: { value: 500 },
        fogNear: { value: 3000 },
        fogFar: { value: 30000 },
        fogColor: { value: FOG_COLOR },
      },
      vertexShader: vert,
      fragmentShader: additive ? fragFire : fragSmoke,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      fog: false,
    });
    if (additive) this.material.premultipliedAlpha = true;
    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 8 : 6;
  }

  emit(x, y, z, vx, vy, vz, life, s0, s1, r, g, b, a0, drag = 0.6, rise = 0) {
    let i;
    if (this.count < this.cap) i = this.count++;
    else i = (Math.random() * this.cap) | 0; // 満杯なら適当に上書き
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.col[i * 3] = r; this.col[i * 3 + 1] = g; this.col[i * 3 + 2] = b;
    this.life[i] = 0;
    this.maxLife[i] = life;
    this.s0[i] = s0; this.s1[i] = s1;
    this.a0[i] = a0;
    this.drag[i] = drag;
    this.rise[i] = rise;
  }

  update(dt) {
    let n = this.count;
    const P = this.pos, V = this.vel;
    for (let i = 0; i < n; i++) {
      this.life[i] += dt;
      if (this.life[i] >= this.maxLife[i]) {
        // 末尾と入れ替えて詰める
        n--;
        if (i !== n) {
          P[i * 3] = P[n * 3]; P[i * 3 + 1] = P[n * 3 + 1]; P[i * 3 + 2] = P[n * 3 + 2];
          V[i * 3] = V[n * 3]; V[i * 3 + 1] = V[n * 3 + 1]; V[i * 3 + 2] = V[n * 3 + 2];
          this.col[i * 3] = this.col[n * 3]; this.col[i * 3 + 1] = this.col[n * 3 + 1]; this.col[i * 3 + 2] = this.col[n * 3 + 2];
          this.life[i] = this.life[n]; this.maxLife[i] = this.maxLife[n];
          this.s0[i] = this.s0[n]; this.s1[i] = this.s1[n]; this.a0[i] = this.a0[n];
          this.drag[i] = this.drag[n]; this.rise[i] = this.rise[n];
        }
        i--;
        continue;
      }
      const k = Math.exp(-this.drag[i] * dt);
      V[i * 3] *= k; V[i * 3 + 1] = V[i * 3 + 1] * k + this.rise[i] * dt; V[i * 3 + 2] *= k;
      P[i * 3] += V[i * 3] * dt; P[i * 3 + 1] += V[i * 3 + 1] * dt; P[i * 3 + 2] += V[i * 3 + 2] * dt;
    }
    this.count = n;
    const ap = this.aPos.array, ac = this.aCol.array, as = this.aSize.array, aa = this.aAlpha.array;
    for (let i = 0; i < n; i++) {
      const t = this.life[i] / this.maxLife[i];
      ap[i * 3] = P[i * 3]; ap[i * 3 + 1] = P[i * 3 + 1]; ap[i * 3 + 2] = P[i * 3 + 2];
      ac[i * 3] = this.col[i * 3]; ac[i * 3 + 1] = this.col[i * 3 + 1]; ac[i * 3 + 2] = this.col[i * 3 + 2];
      as[i] = this.s0[i] + (this.s1[i] - this.s0[i]) * Math.sqrt(t);
      aa[i] = this.a0[i] * (1 - t) * Math.min(1, t * 12 + 0.25);
    }
    this.aPos.needsUpdate = this.aCol.needsUpdate = this.aSize.needsUpdate = this.aAlpha.needsUpdate = true;
    this.aPos.clearUpdateRanges();
    this.aPos.addUpdateRange(0, n * 3);
    this.aCol.clearUpdateRanges();
    this.aCol.addUpdateRange(0, n * 3);
    this.aSize.clearUpdateRanges();
    this.aSize.addUpdateRange(0, n);
    this.aAlpha.clearUpdateRanges();
    this.aAlpha.addUpdateRange(0, n);
    this.points.geometry.setDrawRange(0, n);
  }

  clear() {
    this.count = 0;
    this.points.geometry.setDrawRange(0, 0);
  }
}

const rnd = (a, b) => a + Math.random() * (b - a);

export class Effects {
  constructor(scene, { lowQuality = false } = {}) {
    const tex = puffTexture();
    this.low = lowQuality;
    this.smoke = new ParticlePool(lowQuality ? 1500 : 3000, false, tex);
    this.fire = new ParticlePool(lowQuality ? 700 : 1400, true, tex);
    scene.add(this.smoke.points, this.fire.points);

    // 曳光弾: 線 + 光点
    this.maxTracers = 700;
    const lg = new THREE.BufferGeometry();
    this.tracerPos = new THREE.BufferAttribute(new Float32Array(this.maxTracers * 6), 3).setUsage(THREE.DynamicDrawUsage);
    this.tracerCol = new THREE.BufferAttribute(new Float32Array(this.maxTracers * 6), 3).setUsage(THREE.DynamicDrawUsage);
    lg.setAttribute('position', this.tracerPos);
    lg.setAttribute('color', this.tracerCol);
    lg.setDrawRange(0, 0);
    this.tracers = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({
      vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    }));
    this.tracers.frustumCulled = false;
    this.tracers.renderOrder = 9;
    scene.add(this.tracers);

    this.flash = new THREE.PointLight('#ffb070', 0, 1800, 0);
    scene.add(this.flash);
    this.flashLevel = 0;
  }

  setScale(scale) {
    this.smoke.material.uniforms.scale.value = scale;
    this.fire.material.uniforms.scale.value = scale;
  }

  explosion(pos, size = 1, ground = false) {
    const n = Math.round((this.low ? 14 : 26) * Math.min(size, 2));
    for (let i = 0; i < n; i++) {
      const sp = rnd(15, 65) * size;
      const th = Math.random() * Math.PI * 2, ph = Math.acos(rnd(-1, 1));
      const vx = Math.sin(ph) * Math.cos(th) * sp, vy = Math.cos(ph) * sp, vz = Math.sin(ph) * Math.sin(th) * sp;
      const hot = Math.random();
      this.fire.emit(pos.x, pos.y, pos.z, vx, vy, vz, rnd(0.5, 1.2), 10 * size, rnd(35, 60) * size,
        1.0, 0.45 + hot * 0.4, 0.12 + hot * 0.2, 1.0, 2.2, 0);
    }
    // 煙は短め・薄め（前方に残って次の敵が見えなくならないように）
    const m = Math.round((this.low ? 5 : 9) * Math.min(size, 2));
    for (let i = 0; i < m; i++) {
      const sp = rnd(8, 30) * size;
      const th = Math.random() * Math.PI * 2;
      const g = rnd(0.22, 0.35);
      this.smoke.emit(pos.x + rnd(-6, 6), pos.y + rnd(-6, 6), pos.z + rnd(-6, 6),
        Math.cos(th) * sp, rnd(-5, 15) * size + (ground ? 15 : 0), Math.sin(th) * sp,
        rnd(0.9, 1.7) * (ground ? 1.6 : 1), 12 * size, rnd(30, 50) * size, g, g, g * 1.05, 0.45, 0.8, ground ? 6 : 2);
    }
    this.flashAt(pos, 3.5 * Math.min(size, 1.5));
  }

  flashAt(pos, level) {
    this.flash.position.copy(pos);
    this.flashLevel = Math.max(this.flashLevel, level);
  }

  sparks(pos, n = 5) {
    for (let i = 0; i < n; i++) {
      this.fire.emit(pos.x, pos.y, pos.z, rnd(-40, 40), rnd(-40, 40), rnd(-40, 40), rnd(0.15, 0.35), 3, 7, 1, 0.8, 0.4, 1, 3);
    }
  }

  missileTrail(prev, pos, player) {
    const dx = pos.x - prev.x, dy = pos.y - prev.y, dz = pos.z - prev.z;
    const d = Math.hypot(dx, dy, dz);
    const step = this.low ? 18 : 11;
    const n = Math.min(12, Math.max(1, Math.floor(d / step)));
    const g = player ? 0.92 : 0.82;
    for (let i = 0; i < n; i++) {
      const t = (i + Math.random()) / n;
      this.smoke.emit(prev.x + dx * t, prev.y + dy * t, prev.z + dz * t, rnd(-1, 1), rnd(-1, 1), rnd(-1, 1),
        rnd(2.2, 3.2), 3.5, rnd(14, 20), g, g, g, 0.55, 0.3, 0.5);
    }
    this.fire.emit(pos.x, pos.y, pos.z, 0, 0, 0, 0.06, 4.5, 3, 1, 0.75, 0.45, 1, 0);
  }

  wreckSmoke(pos, vel, burning) {
    const g = rnd(0.08, 0.18);
    this.smoke.emit(pos.x, pos.y, pos.z, vel.x * 0.1 + rnd(-3, 3), vel.y * 0.1 + rnd(-3, 3), vel.z * 0.1 + rnd(-3, 3),
      rnd(2.5, 4), 6, rnd(28, 45), g, g, g, 0.8, 0.5, 2);
    if (burning) this.fire.emit(pos.x, pos.y, pos.z, rnd(-6, 6), rnd(-6, 6), rnd(-6, 6), rnd(0.2, 0.4), 7, 14, 1, 0.55, 0.2, 1, 1);
  }

  damageSmoke(pos, heavy) {
    const g = heavy ? 0.25 : 0.55;
    this.smoke.emit(pos.x, pos.y, pos.z, rnd(-2, 2), rnd(-2, 2), rnd(-2, 2), rnd(1.2, 2.2), 3, 14, g, g, g, heavy ? 0.7 : 0.45, 0.5, 1);
  }

  vapor(pos) {
    this.smoke.emit(pos.x, pos.y, pos.z, 0, 0, 0, rnd(0.25, 0.45), 0.8, 2.6, 0.95, 0.96, 1, 0.45, 0, 0);
  }

  muzzle(pos) {
    this.fire.emit(pos.x, pos.y, pos.z, 0, 0, 0, 0.05, 2.5, 4, 1, 0.85, 0.5, 1, 0);
  }

  updateTracers(bullets) {
    const p = this.tracerPos.array, c = this.tracerCol.array;
    let n = 0;
    for (const b of bullets) {
      if (b.dead || n >= this.maxTracers) continue;
      const len = 0.035;
      p[n * 6] = b.pos.x; p[n * 6 + 1] = b.pos.y; p[n * 6 + 2] = b.pos.z;
      p[n * 6 + 3] = b.pos.x - b.vel.x * len; p[n * 6 + 4] = b.pos.y - b.vel.y * len; p[n * 6 + 5] = b.pos.z - b.vel.z * len;
      const player = b.team === 'blue';
      const r = 1, g = player ? 0.85 : 0.45, bl = player ? 0.45 : 0.3;
      c[n * 6] = r; c[n * 6 + 1] = g; c[n * 6 + 2] = bl;
      c[n * 6 + 3] = r * 0.4; c[n * 6 + 4] = g * 0.3; c[n * 6 + 5] = bl * 0.2;
      n++;
    }
    this.tracerPos.needsUpdate = this.tracerCol.needsUpdate = true;
    this.tracers.geometry.setDrawRange(0, n * 2);
  }

  update(dt) {
    this.smoke.update(dt);
    this.fire.update(dt);
    this.flashLevel = Math.max(0, this.flashLevel - dt * 6);
    this.flash.intensity = this.flashLevel;
  }

  clear() {
    this.smoke.clear();
    this.fire.clear();
    this.flashLevel = 0;
    this.flash.intensity = 0;
    this.tracers.geometry.setDrawRange(0, 0);
  }
}
