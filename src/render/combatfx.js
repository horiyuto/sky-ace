// 戦闘エフェクト: 自機のレーザー弾、敵弾の光球、ボスのビーム、撃墜時の衝撃波、速度感を出す流線
import * as THREE from 'three';
import { puffTexture } from './env.js';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _d = new THREE.Vector3();
const Z = new THREE.Vector3(0, 0, 1);
const Y = new THREE.Vector3(0, 1, 0);

const orbVert = /* glsl */ `
  attribute float size;
  attribute vec3 color;
  uniform float scale;
  uniform float maxSize;
  varying vec3 vColor;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = clamp(size * scale / max(-mv.z, 0.1), 2.0, maxSize);
    vColor = color;
  }`;

const orbFrag = /* glsl */ `
  uniform sampler2D map;
  varying vec3 vColor;
  void main() {
    float a = texture2D(map, gl_PointCoord).a;
    if (a < 0.02) discard;
    vec3 c = mix(vColor, vec3(1.0), smoothstep(0.55, 0.95, a));
    gl_FragColor = vec4(c * a, a);
  }`;

/** 自機のレーザー: 両端のとがった紡錘形（長さ 1、+Z 方向） */
function boltGeometry() {
  const prof = [];
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    prof.push(new THREE.Vector2(Math.max(0.001, Math.pow(Math.sin(Math.PI * t), 0.5) * 0.3), t - 0.5));
  }
  const g = new THREE.LatheGeometry(prof, 10);
  g.rotateX(Math.PI / 2);
  return g;
}

/** 芯は白く、ふちに向かって水色に光りながら消える */
function boltMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { glow: { value: new THREE.Color('#38e8ff') } },
    vertexShader: /* glsl */ `
      varying float vEdge;
      void main() {
        vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        vec3 n = normalize(normalMatrix * mat3(instanceMatrix) * normal);
        vEdge = abs(dot(n, normalize(-mv.xyz)));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 glow;
      varying float vEdge;
      void main() {
        float core = pow(vEdge, 5.0);
        float a = pow(vEdge, 1.3);
        vec3 c = glow * a * 1.6 + vec3(1.0) * core * 1.2;
        gl_FragColor = vec4(c, a);
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
}

export class CombatFx {
  constructor(scene, { lowQuality = false } = {}) {
    this.scene = scene;
    this.boltWidth = lowQuality ? 1 : 1.15;
    // 自機の弾: 細長い光の棒（インスタンス描画）
    this.maxBolts = 160;
    this.bolts = new THREE.InstancedMesh(lowQuality ? new THREE.BoxGeometry(0.55, 0.55, 1) : boltGeometry(), lowQuality
      ? new THREE.MeshBasicMaterial({
        color: '#7ffcff', transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
      })
      : boltMaterial(), this.maxBolts);
    this.bolts.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.bolts.frustumCulled = false;
    this.bolts.count = 0;
    this.bolts.renderOrder = 9;
    scene.add(this.bolts);

    // 敵弾: 大きめの光球
    this.maxOrbs = 260;
    const og = new THREE.BufferGeometry();
    this.orbPos = new THREE.BufferAttribute(new Float32Array(this.maxOrbs * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.orbCol = new THREE.BufferAttribute(new Float32Array(this.maxOrbs * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.orbSize = new THREE.BufferAttribute(new Float32Array(this.maxOrbs), 1).setUsage(THREE.DynamicDrawUsage);
    og.setAttribute('position', this.orbPos);
    og.setAttribute('color', this.orbCol);
    og.setAttribute('size', this.orbSize);
    og.setDrawRange(0, 0);
    this.orbMat = new THREE.ShaderMaterial({
      uniforms: { map: { value: puffTexture() }, scale: { value: 500 }, maxSize: { value: 160 } },
      vertexShader: orbVert,
      fragmentShader: orbFrag,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    this.orbs = new THREE.Points(og, this.orbMat);
    this.orbs.frustumCulled = false;
    this.orbs.renderOrder = 10;
    scene.add(this.orbs);

    // ボスのビーム（予告線と本体）
    const beamGeo = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true);
    beamGeo.rotateX(Math.PI / 2);
    beamGeo.translate(0, 0, 0.5);
    this.beams = [];
    for (let i = 0; i < 3; i++) {
      const m = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({
        color: '#ff3a2a', transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide,
      }));
      m.visible = false;
      m.frustumCulled = false;
      m.renderOrder = 11;
      scene.add(m);
      this.beams.push(m);
    }

    // 横一文字のレーザー（ボス）: 通り道の幅いっぱいに広がる光の板。予告中は細い線と、危ない高さの薄い帯
    const wallGeo = new THREE.BoxGeometry(1, 1, 1);
    this.walls = [];
    for (let i = 0; i < 2; i++) {
      const g = new THREE.Group();
      for (const [color, side] of [['#ff2a4a', THREE.DoubleSide], ['#ff6a88', THREE.FrontSide]]) {
        const m = new THREE.Mesh(wallGeo, new THREE.MeshBasicMaterial({
          color, transparent: true, opacity: 0.1, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side,
        }));
        m.frustumCulled = false;
        m.renderOrder = 11;
        g.add(m);
      }
      g.visible = false;
      scene.add(g);
      this.walls.push(g);
    }

    // 撃墜時の衝撃波リング
    const ringGeo = new THREE.RingGeometry(0.82, 1, 32);
    this.rings = [];
    for (let i = 0; i < 10; i++) {
      const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
        color: '#ffd28a', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide,
      }));
      m.visible = false;
      m.renderOrder = 8;
      m.userData = { t: 0, life: 0.5, size: 10 };
      scene.add(m);
      this.rings.push(m);
    }
    this.ringIdx = 0;

    // 速度感の流線（レールに沿って置いた塵）
    this.lineCount = lowQuality ? 36 : 70;
    const lg = new THREE.BufferGeometry();
    this.linePos = new THREE.BufferAttribute(new Float32Array(this.lineCount * 6), 3).setUsage(THREE.DynamicDrawUsage);
    lg.setAttribute('position', this.linePos);
    this.lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({
      color: '#ffffff', transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    }));
    this.lines.frustumCulled = false;
    this.dust = [];
    for (let i = 0; i < this.lineCount; i++) this.dust.push({ s: 0, x: 0, y: 0, init: false });
  }

  setScale(scale, pixelRatio = 1) {
    this.orbMat.uniforms.scale.value = scale;
    this.orbMat.uniforms.maxSize.value = 160 * Math.max(1, pixelRatio);
  }

  /** shots: { wa: 後端のワールド座標, wb: 先端, big } */
  updateBolts(list) {
    let n = 0;
    for (const b of list) {
      if (n >= this.maxBolts) break;
      _d.subVectors(b.wb, b.wa);
      const len = _d.length();
      if (len < 0.01) continue;
      _q.setFromUnitVectors(Z, _d.divideScalar(len));
      const w = (b.big ? 2.6 : 2) * this.boltWidth;
      _s.set(w, w, len);
      _a.copy(b.wa).add(b.wb).multiplyScalar(0.5);
      _m.compose(_a, _q, _s);
      this.bolts.setMatrixAt(n++, _m);
    }
    this.bolts.count = n;
    this.bolts.instanceMatrix.needsUpdate = true;
  }

  /** list: { w: ワールド座標, r, big } */
  updateOrbs(list, time) {
    const p = this.orbPos.array, c = this.orbCol.array, s = this.orbSize.array;
    let n = 0;
    const pulse = 1 + Math.sin(time * 18) * 0.12;
    for (const o of list) {
      if (n >= this.maxOrbs) break;
      p[n * 3] = o.w.x; p[n * 3 + 1] = o.w.y; p[n * 3 + 2] = o.w.z;
      if (o.big) { c[n * 3] = 1; c[n * 3 + 1] = 0.25; c[n * 3 + 2] = 0.9; } else { c[n * 3] = 1; c[n * 3 + 1] = 0.32; c[n * 3 + 2] = 0.12; }
      s[n] = o.r * 5.2 * pulse;
      n++;
    }
    this.orbPos.needsUpdate = this.orbCol.needsUpdate = this.orbSize.needsUpdate = true;
    this.orbs.geometry.setDrawRange(0, n);
  }

  /** list: { from, to (ワールド), active } */
  updateBeams(list, time) {
    this.beams.forEach((m, i) => {
      const b = list[i];
      if (!b) { m.visible = false; return; }
      _d.subVectors(b.to, b.from);
      const len = _d.length();
      m.visible = true;
      m.position.copy(b.from);
      m.quaternion.setFromUnitVectors(Z, _d.divideScalar(len));
      const r = b.active ? 5.5 + Math.sin(time * 40) * 0.6 : 0.35 + (Math.floor(time * 12) % 2) * 0.25;
      m.scale.set(r, r, len);
      m.material.opacity = b.active ? 0.85 : 0.6;
      m.material.color.set(b.active ? '#ff6a4a' : '#ff2a1a');
    });
  }

  /** 横一文字のレーザー。list: { center (ワールド), quat (レールの向き), len, half (当たる高さの幅), active } */
  updateWalls(list, time) {
    this.walls.forEach((g, i) => {
      const w = list[i];
      if (!w) { g.visible = false; return; }
      g.visible = true;
      g.position.copy(w.center);
      g.quaternion.copy(w.quat);
      const [band, core] = g.children;
      band.scale.set(240, w.half * 2, w.len);
      if (w.active) {
        core.scale.set(240, 2.2 + Math.sin(time * 40) * 0.5, w.len);
        core.material.opacity = 0.95;
        band.material.opacity = 0.16;
      } else {
        core.scale.set(240, 0.35, w.len);
        core.material.opacity = Math.floor(time * 12) % 2 ? 0.9 : 0.35;
        band.material.opacity = 0.045 + 0.03 * Math.sin(time * 20);
      }
    });
  }

  ring(pos, size = 10, color = '#ffd28a', life = 0.5) {
    const m = this.rings[this.ringIdx++ % this.rings.length];
    m.position.copy(pos);
    m.visible = true;
    m.material.color.set(color);
    m.userData.t = 0;
    m.userData.life = life;
    m.userData.size = size;
  }

  /** 流線: レール座標で置いた塵を自機の前方に配り直す */
  updateLines(game, rail, camera) {
    const p = game.player;
    const arr = this.linePos.array;
    for (let i = 0; i < this.dust.length; i++) {
      const d = this.dust[i];
      if (!d.init || d.s < p.s - 40) {
        d.s = p.s + (d.init ? 360 + Math.random() * 120 : Math.random() * 480);
        const a = Math.random() * Math.PI * 2;
        const r = 18 + Math.random() * 70;
        d.x = p.x * 0.6 + Math.cos(a) * r * 1.3;
        d.y = p.y * 0.6 + 18 + Math.sin(a) * r * 0.8;
        d.init = true;
      }
      rail.toWorld(d.s, d.x, d.y, _a);
      rail.toWorld(d.s + 7, d.x, d.y, _b);
      arr[i * 6] = _a.x; arr[i * 6 + 1] = _a.y; arr[i * 6 + 2] = _a.z;
      arr[i * 6 + 3] = _b.x; arr[i * 6 + 4] = _b.y; arr[i * 6 + 5] = _b.z;
    }
    this.linePos.needsUpdate = true;
    void camera;
  }

  update(dt, camera) {
    for (const m of this.rings) {
      if (!m.visible) continue;
      const u = m.userData;
      u.t += dt;
      const k = u.t / u.life;
      if (k >= 1) { m.visible = false; continue; }
      const sc = u.size * (0.25 + k * 1.6);
      m.scale.set(sc, sc, sc);
      m.material.opacity = (1 - k) * 0.9;
      m.quaternion.copy(camera.quaternion);
    }
  }

  clear() {
    this.bolts.count = 0;
    this.orbs.geometry.setDrawRange(0, 0);
    for (const m of this.beams) m.visible = false;
    for (const g of this.walls) g.visible = false;
    for (const m of this.rings) m.visible = false;
    for (const d of this.dust) d.init = false;
  }
}

export { Y };
