// プロシージャルモデル（外部アセットなし）: 自機・敵・ボス・障害物・アイテム
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildingGeometry, buildingMaterial } from './city.js';

/** 炎・レーザーのゆらぎに使う時間（描画側が毎フレーム進める） */
export const FX_TIME = { value: 0 };

// 低画質では軽い Lambert / Phong、通常は空の映り込み（scene.environment）を使う PBR 材質
let lowQuality = false;
let SEG = 2;
export function setModelQuality(low) {
  if (low === lowQuality) return;
  lowQuality = low;
  SEG = low ? 1 : 2;
  geoCache.clear();
  matCache.clear();
  burnerGeo = null;
  missileGeo = null;
}
const seg = (n) => Math.max(3, Math.round(n * SEG));

const SCHEMES = {
  player: { body: '#d0e1ee', belly: '#a7b3c0', accent: '#244a78', tail: '#245bb0', glass: '#175979' },
  fighter: { body: '#3a3c42', belly: '#4a4c52', accent: '#1d1e22', tail: '#b3201a', glass: '#ff5a2a' },
};

function part(geo, color) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.deleteAttribute('uv');
  const c = new THREE.Color(color);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

/** XZ 平面の多角形（x, z: 後方が正）を厚み depth の板にする */
function plate(points, depth) {
  const shape = new THREE.Shape(points.map(([x, z]) => new THREE.Vector2(x, z)));
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  g.rotateX(Math.PI / 2); // shape の y → z、押し出し方向 → -y
  g.translate(0, depth / 2, 0);
  g.computeVertexNormals();
  return g;
}

function fuselage() {
  // 尾部(-8)→機首(+8.5) の回転体。後で -Z が機首になるよう回す
  const prof = [
    [0.0, -8.6], [0.62, -8.4], [0.78, -7.6], [0.95, -5.5], [1.05, -2.0], [1.0, 0.5],
    [0.88, 3.0], [0.66, 5.2], [0.42, 6.8], [0.18, 8.0], [0.0, 8.6],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const g = new THREE.LatheGeometry(prof, seg(14));
  g.rotateX(-Math.PI / 2);
  g.scale(1.0, 0.78, 1.0);
  return g;
}

function buildJet(kind) {
  const s = SCHEMES[kind] || SCHEMES.fighter;
  const parts = [];
  parts.push(part(fuselage(), s.body));

  // 胴体下面の平たい部分（インテーク周り）
  const belly = new THREE.BoxGeometry(2.6, 0.7, 7.5);
  belly.translate(0, -0.45, 1.4);
  parts.push(part(belly, s.belly));
  for (const sx of [-1, 1]) {
    const intake = new THREE.BoxGeometry(0.75, 0.95, 2.2);
    intake.translate(sx * 1.25, -0.35, -1.9);
    parts.push(part(intake, s.accent));
  }

  // キャノピー
  const canopy = new THREE.SphereGeometry(1, seg(12), seg(8));
  canopy.scale(0.52, 0.48, 2.0);
  canopy.translate(0, 0.55, -4.0);
  parts.push(part(canopy, s.glass));

  // 主翼（後退角付き）
  const wing = plate([[0, -1.8], [6.2, 2.9], [6.4, 3.7], [1.3, 4.2], [-1.3, 4.2], [-6.4, 3.7], [-6.2, 2.9]], 0.22);
  wing.translate(0, -0.15, 0);
  parts.push(part(wing, s.body));
  if (kind === 'player') {
    for (const side of [-1, 1]) {
      const stripe = (points, color) => {
        const band = plate(points.map(([x, z]) => [side * x, z]), 0.04);
        parts.push(part(band, color));
      };
      stripe([[1, -0.98], [6.18, 2.95], [6.32, 3.64], [4.7, 3.8], [1, 0.3]], s.tail);
      stripe([[1, 0.55], [4.4, 3.82], [3.65, 3.91], [1, 1.22]], '#ff9526');
      const cap = new THREE.BoxGeometry(0.19, 0.36, 0.94);
      cap.rotateZ(-side * 0.32);
      cap.translate(side * 2.12, 3.7, 7.83);
      parts.push(part(cap, '#ff9f29'));
    }
  }
  // カナード風のストレーキ
  const strake = plate([[0, -5.2], [1.2, -1.6], [-1.2, -1.6]], 0.12);
  parts.push(part(strake, s.body));
  // 水平尾翼
  const htail = plate([[0, 5.0], [3.5, 7.4], [3.5, 8.3], [0.8, 8.1], [-0.8, 8.1], [-3.5, 8.3], [-3.5, 7.4]], 0.16);
  htail.translate(0, -0.1, 0);
  parts.push(part(htail, s.accent));

  // 双垂直尾翼（少し外側に傾ける）
  for (const sx of [-1, 1]) {
    const shape = new THREE.Shape([[4.4, 0], [7.4, 3.6], [8.3, 3.6], [8.4, 0]].map(([z, y]) => new THREE.Vector2(z, y)));
    const fin = new THREE.ExtrudeGeometry(shape, { depth: 0.16, bevelEnabled: false });
    fin.rotateY(-Math.PI / 2);
    fin.translate(0.08, 0, 0);
    fin.rotateZ(-sx * 0.32);
    fin.translate(sx * 1.05, 0.45, 0);
    fin.computeVertexNormals();
    parts.push(part(fin, s.tail));
  }

  // エンジンノズル
  for (const sx of [-1, 1]) {
    const noz = new THREE.CylinderGeometry(0.5, 0.42, 1.3, seg(10), 1, true);
    noz.rotateX(Math.PI / 2);
    noz.translate(sx * 0.55, -0.05, 8.3);
    parts.push(part(noz, '#2b2b2b'));
  }

  // 翼下のミサイル
  for (const sx of [-1, 1]) {
    const m = new THREE.CylinderGeometry(0.11, 0.11, 3.0, seg(6));
    m.rotateX(Math.PI / 2);
    m.translate(sx * 3.6, -0.45, 2.4);
    parts.push(part(m, '#e8e8e8'));
  }

  const geo = mergeGeometries(parts, false);
  geo.computeBoundingSphere();
  return geo;
}

const geoCache = new Map();
const matCache = new Map();

export function jetGeometry(kind) {
  if (!geoCache.has(kind)) geoCache.set(kind, buildJet(kind));
  return geoCache.get(kind);
}

function jetMaterial() {
  if (!matCache.has('jet')) {
    matCache.set('jet', lowQuality
      ? new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 55, specular: '#5a6066' })
      : new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.3, roughness: 0.32, envMapIntensity: 1.1 }));
  }
  return matCache.get('jet');
}

function burnerMaterial() {
  if (!matCache.has('burner')) {
    matCache.set('burner', lowQuality
      ? new THREE.MeshBasicMaterial({
        color: '#ffa860', transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
      })
      // ノズル側は白く、先端に向かって橙に変わりながら消える炎
      : new THREE.ShaderMaterial({
        uniforms: { hot: { value: new THREE.Color('#fff1d8') }, cool: { value: new THREE.Color('#ff5a18') } },
        vertexShader: /* glsl */ `
          varying float vT;
          varying float vEdge;
          void main() {
            vT = uv.y;
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vEdge = abs(dot(normalize(normalMatrix * normal), normalize(-mv.xyz)));
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 hot, cool;
          varying float vT;
          varying float vEdge;
          void main() {
            float a = pow(1.0 - vT, 1.5) * (0.3 + 0.7 * vEdge);
            vec3 c = mix(hot, cool, smoothstep(0.0, 0.55, vT)) * 1.4;
            gl_FragColor = vec4(c * a, a);
            #include <colorspace_fragment>
          }`,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        fog: false,
      }));
  }
  return matCache.get('burner');
}

let glowTex = null;
/** 白い芯から橙へ広がる、ふんわりした光の点 */
export function glowSpriteMaterial(color = '#ff9a48') {
  const key = `glowSprite:${color}`;
  if (!matCache.has(key)) {
    if (!glowTex) {
      const s = 64;
      const cv = document.createElement('canvas');
      cv.width = cv.height = s;
      const ctx = cv.getContext('2d');
      const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.18, 'rgba(255,255,255,0.75)');
      g.addColorStop(0.45, 'rgba(255,255,255,0.18)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, s, s);
      glowTex = new THREE.CanvasTexture(cv);
      glowTex.colorSpace = THREE.SRGBColorSpace;
    }
    matCache.set(key, new THREE.SpriteMaterial({
      map: glowTex, color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    }));
  }
  return matCache.get(key);
}

let burnerGeo = null;
function burnerGeometry() {
  if (!burnerGeo) {
    const g = new THREE.ConeGeometry(0.42, 1, seg(10), 1, true);
    g.rotateX(Math.PI / 2); // 先端が +Z（後方）
    g.translate(0, 0, 0.5);
    burnerGeo = g;
  }
  return burnerGeo;
}

/** 機体 Group: userData.burners でアフターバーナーの長さを変える */
export function createJet(kind) {
  const group = new THREE.Group();
  const body = new THREE.Mesh(jetGeometry(kind), jetMaterial());
  group.add(body);
  const burners = [];
  for (const sx of [-1, 1]) {
    const b = new THREE.Mesh(burnerGeometry(), burnerMaterial());
    b.position.set(sx * 0.55, -0.05, 8.9);
    b.scale.set(1, 1, 1.5);
    group.add(b);
    burners.push(b);
  }
  const glows = [];
  if (!lowQuality) {
    for (const sx of [-1, 1]) {
      const s = new THREE.Sprite(glowSpriteMaterial());
      s.position.set(sx * 0.55, -0.05, 9.1);
      s.scale.setScalar(2.4);
      group.add(s);
      glows.push(s);
    }
  }
  group.userData = { body, burners, glows };
  return group;
}

export function setBurner(group, amount, flicker) {
  for (const b of group.userData.burners) {
    const len = 0.5 + amount * 2.6 * flicker;
    b.scale.set(0.75 + amount * 0.3, 0.75 + amount * 0.3, len);
    b.visible = amount > 0.02;
  }
  for (const s of group.userData.glows) {
    s.scale.setScalar((1.2 + amount * 1.5) * (0.85 + 0.15 * flicker));
    s.visible = amount > 0.02;
  }
}

let missileGeo = null;
export function createMissileMesh() {
  if (!missileGeo) {
    const parts = [];
    const body = new THREE.CylinderGeometry(0.13, 0.13, 3.0, seg(8));
    body.rotateX(Math.PI / 2);
    parts.push(part(body, '#ececec'));
    const nose = new THREE.ConeGeometry(0.13, 0.5, seg(8));
    nose.rotateX(-Math.PI / 2);
    nose.translate(0, 0, -1.75);
    parts.push(part(nose, '#a8a8a8'));
    for (const r of [0, Math.PI / 2]) {
      const fin = new THREE.BoxGeometry(0.75, 0.03, 0.45);
      fin.rotateZ(r);
      fin.translate(0, 0, 1.25);
      parts.push(part(fin, '#d0d0d0'));
    }
    missileGeo = mergeGeometries(parts, false);
  }
  const group = new THREE.Group();
  group.add(new THREE.Mesh(missileGeo, jetMaterial()));
  const flame = new THREE.Mesh(burnerGeometry(), burnerMaterial());
  flame.position.z = 1.5;
  flame.scale.set(0.5, 0.5, 2.6);
  group.add(flame);
  return group;
}

// ---------------- 敵・ボス・障害物・アイテム ----------------

function cached(key, build) {
  if (!geoCache.has(key)) {
    const g = build();
    g.computeBoundingSphere();
    geoCache.set(key, g);
  }
  return geoCache.get(key);
}

function lambert() {
  if (!matCache.has('lambert')) {
    matCache.set('lambert', lowQuality
      ? new THREE.MeshLambertMaterial({ vertexColors: true })
      : new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.45, roughness: 0.42, envMapIntensity: 1.0 }));
  }
  return matCache.get('lambert');
}

/** 岩（柱・アーチ）: つやのない材質 */
function stone() {
  if (!matCache.has('stone')) {
    matCache.set('stone', lowQuality
      ? new THREE.MeshLambertMaterial({ vertexColors: true })
      : new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0, roughness: 0.9, envMapIntensity: 0.45 }));
  }
  return matCache.get('stone');
}

/** 自発光（霧で消えにくい目印用） */
export function glowMaterial(color) {
  const key = `glow:${color}`;
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshBasicMaterial({ color, fog: false }));
  return matCache.get(key);
}

export function flashMaterial() {
  if (!matCache.has('flash')) matCache.set('flash', new THREE.MeshBasicMaterial({ color: '#ffffff', fog: false }));
  return matCache.get('flash');
}

function mesh(geo, mat) {
  const m = new THREE.Mesh(geo, mat);
  m.userData.baseMat = mat;
  return m;
}

/** 小型ドローン: 円盤＋側面の羽＋赤い目 */
function droneGeometry() {
  return cached('drone', () => {
    const parts = [];
    const disc = new THREE.CylinderGeometry(3.6, 4.4, 1.5, seg(12));
    parts.push(part(disc, '#3b4150'));
    const top = new THREE.CylinderGeometry(1.8, 3.2, 1.3, seg(12));
    top.translate(0, 1.3, 0);
    parts.push(part(top, '#585f72'));
    for (const sx of [-1, 1]) {
      const fin = plate([[0, -1.6], [3.6, 0.4], [3.6, 1.6], [0, 1.6]].map(([x, z]) => [x * sx, z]), 0.3);
      fin.translate(sx * 3.6, 0, 0);
      parts.push(part(fin, '#b3201a'));
    }
    const ring = new THREE.TorusGeometry(5.3, 0.35, seg(5), seg(18));
    ring.rotateX(Math.PI / 2);
    parts.push(part(ring, '#202430'));
    return mergeGeometries(parts, false);
  });
}

export function createDrone() {
  const g = new THREE.Group();
  g.add(mesh(droneGeometry(), lambert()));
  const eye = mesh(cached('eye', () => new THREE.SphereGeometry(1.3, seg(10), seg(8))), glowMaterial('#ff4a2a'));
  eye.position.set(0, 0.2, 3.9);
  g.add(eye);
  return g;
}

export function createFighter() {
  const g = new THREE.Group();
  const body = mesh(jetGeometry('fighter'), jetMaterial());
  body.userData.baseMat = jetMaterial();
  g.add(body);
  return g;
}

/** 地上砲台: 岩の台座＋ドーム＋2連砲身。砲身グループは自機を向く */
export function createTurret() {
  const g = new THREE.Group();
  g.add(mesh(cached('turretBase', () => {
    const parts = [];
    const rock = new THREE.CylinderGeometry(6.5, 9, 34, 7);
    rock.translate(0, -19, 0);
    parts.push(part(rock, '#5d564c'));
    const base = new THREE.CylinderGeometry(5, 5.8, 2.2, seg(10));
    parts.push(part(base, '#3c4250'));
    const dome = new THREE.SphereGeometry(4, seg(10), seg(6), 0, Math.PI * 2, 0, Math.PI / 2);
    dome.translate(0, 1, 0);
    parts.push(part(dome, '#596274'));
    return mergeGeometries(parts, false);
  }), lambert()));
  const gun = new THREE.Group();
  gun.position.set(0, 3, 0);
  gun.add(mesh(cached('turretGun', () => {
    const parts = [];
    for (const sx of [-1, 1]) {
      const barrel = new THREE.CylinderGeometry(0.45, 0.55, 6.5, seg(6));
      barrel.rotateX(Math.PI / 2);
      barrel.translate(sx * 1.2, 0, 3.6);
      parts.push(part(barrel, '#23262e'));
    }
    const box = new THREE.BoxGeometry(3.8, 2.2, 3.2);
    parts.push(part(box, '#b3201a'));
    return mergeGeometries(parts, false);
  }), lambert()));
  g.add(gun);
  g.userData.gun = gun;
  return g;
}

/** 機雷: トゲ付きの球と点滅灯 */
export function createMine() {
  const g = new THREE.Group();
  g.add(mesh(cached('mine', () => {
    const parts = [part(new THREE.IcosahedronGeometry(3.4, SEG - 1), '#4b4438')];
    const dirs = new THREE.IcosahedronGeometry(1, 0).attributes.position;
    const seen = new Set();
    for (let i = 0; i < dirs.count; i++) {
      const v = new THREE.Vector3().fromBufferAttribute(dirs, i).normalize();
      const k = v.toArray().map((n) => n.toFixed(2)).join();
      if (seen.has(k)) continue;
      seen.add(k);
      const spike = new THREE.ConeGeometry(0.6, 2.6, seg(5));
      spike.translate(0, 4, 0);
      spike.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), v));
      parts.push(part(spike, '#c9b27a'));
    }
    return mergeGeometries(parts, false);
  }), lambert()));
  const light = mesh(cached('mineLight', () => new THREE.SphereGeometry(1.1, seg(8), seg(6))), glowMaterial('#ff2a1a'));
  light.position.set(0, 0, -3.2);
  g.add(light);
  g.userData.light = light;
  return g;
}

/** 大型ガンシップ（中ボス） */
export function createHeavy() {
  const g = new THREE.Group();
  g.add(mesh(cached('heavy', () => {
    const parts = [];
    const hull = new THREE.CylinderGeometry(4, 7, 34, seg(8));
    hull.rotateX(Math.PI / 2);
    parts.push(part(hull, '#454a56'));
    const deck = new THREE.BoxGeometry(14, 4, 20);
    deck.translate(0, 4, -2);
    parts.push(part(deck, '#585e6c'));
    const wing = plate([[0, -6], [24, 4], [24, 9], [0, 7], [-24, 9], [-24, 4]], 1.2);
    parts.push(part(wing, '#3a3e48'));
    for (const sx of [-1, 1]) {
      const pod = new THREE.CylinderGeometry(2.6, 3.2, 12, seg(8));
      pod.rotateX(Math.PI / 2);
      pod.translate(sx * 17, -1, -6);
      parts.push(part(pod, '#2a2d34'));
      const stripe = new THREE.BoxGeometry(1.2, 0.4, 18);
      stripe.translate(sx * 8, 0.8, -2);
      parts.push(part(stripe, '#ff8a1e'));
    }
    const nose = new THREE.ConeGeometry(4, 8, seg(8));
    nose.rotateX(Math.PI / 2);
    nose.translate(0, 0, 21);
    parts.push(part(nose, '#b3201a'));
    return mergeGeometries(parts, false);
  }), lambert()));
  for (const sx of [-1, 1]) {
    const glow = mesh(cached('heavyGlow', () => new THREE.CircleGeometry(2.4, seg(12))), glowMaterial('#ffb050'));
    glow.position.set(sx * 17, -1, -12.1);
    glow.rotation.y = Math.PI;
    g.add(glow);
  }
  const eye = mesh(cached('heavyEye', () => new THREE.SphereGeometry(2.2, seg(12), seg(8))), glowMaterial('#ff4a2a'));
  eye.position.set(0, 4.5, 8.5);
  g.add(eye);
  return g;
}

/**
 * ボス本体。model ごとに形が違う（砲台とコアは別メッシュで部位ごとに描く）。
 * 正面（+Z）が自機側。部位（砲台 z≈16〜22、コア z≈20）が正面から突き出るよう、本体は少し奥に置く。
 */
export function createBossBody(model = 'fortress') {
  const build = BOSS_BODIES[model] || BOSS_BODIES.fortress;
  const g = build();
  g.userData.model = model;
  return g;
}

function glowAt(geoKey, makeGeo, color, x, y, z, rx = 0, ry = 0) {
  const m = mesh(cached(geoKey, makeGeo), glowMaterial(color));
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, 0);
  return m;
}

const box = (w, h, d, x, y, z, color) => part(new THREE.BoxGeometry(w, h, d).translate(x, y, z), color);
const cyl = (r0, r1, h, n, color, { x = 0, y = 0, z = 0, rx = 0, rz = 0 } = {}) => {
  const c = new THREE.CylinderGeometry(r0, r1, h, n);
  if (rx) c.rotateX(rx);
  if (rz) c.rotateZ(rz);
  return part(c.translate(x, y, z), color);
};

const BOSS_BODIES = {
  // 浮遊要塞（ステージ1・2）
  fortress() {
    const g = new THREE.Group();
    g.add(mesh(cached('bossBody', () => {
      const hull = [];
      const deck = new THREE.CylinderGeometry(46, 40, 9, 6);
      deck.rotateY(Math.PI / 6);
      hull.push(part(deck, '#3d424e'));
      const under = new THREE.CylinderGeometry(32, 12, 16, 6);
      under.rotateY(Math.PI / 6);
      under.translate(0, -12, 0);
      hull.push(part(under, '#2b2f38'));
      const tower = new THREE.CylinderGeometry(9, 14, 14, 6);
      tower.translate(0, 11, -14);
      hull.push(part(tower, '#4c5260'));
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const plateG = new THREE.BoxGeometry(18, 2, 6);
        plateG.rotateY(-a + Math.PI / 2);
        plateG.translate(Math.cos(a) * 38, 4.6, Math.sin(a) * 38);
        hull.push(part(plateG, i % 2 ? '#b3201a' : '#ff8a1e'));
      }
      const body = mergeGeometries(hull, false);
      body.translate(0, 0, -6);
      body.scale(1, 1, 0.55);
      const front = new THREE.BoxGeometry(56, 13, 4);
      front.translate(0, -2, 13);
      return mergeGeometries([body, part(front, '#343843')], false);
    }), lambert()));
    for (let i = 0; i < 3; i++) {
      const glow = mesh(cached('bossGlow', () => new THREE.CircleGeometry(3.4, seg(12))), glowMaterial('#ffb050'));
      glow.rotation.x = Math.PI / 2;
      glow.position.set((i - 1) * 7, -20.2, -3.3);
      g.add(glow);
    }
    return g;
  },

  // 空中空母（ステージ3）: 広い飛行甲板と、正面の格納庫から艦載機を出す
  carrier() {
    const g = new THREE.Group();
    g.add(mesh(cached('boss:carrier', () => {
      const P = [];
      P.push(part(plate([[-30, 10], [30, 10], [48, -12], [46, -54], [-46, -54], [-48, -12]], 5).translate(0, 4.5, 0), '#4a5363'));
      for (const x of [-10, 10]) P.push(box(1.2, 0.3, 56, x, 7.2, -22, '#d8d2b8'));
      for (let z = -2; z > -50; z -= 8) P.push(box(1, 0.3, 4, 0, 7.2, z, '#d8d2b8'));
      P.push(part(plate([[-24, 6], [24, 6], [30, -10], [28, -50], [-28, -50], [-30, -10]], 14).translate(0, -5, 0), '#353c48'));
      P.push(box(12, 4, 38, 0, -13, -24, '#2b3039'));
      // 艦橋とマスト
      P.push(box(9, 16, 18, 37, 15, -28, '#5a6374'));
      P.push(box(10, 3, 12, 37, 24, -29, '#6a7384'));
      P.push(cyl(0.6, 0.8, 12, seg(5), '#2a2e36', { x: 37, y: 31, z: -30 }));
      // 後ろのエンジン
      for (const x of [-34, -12, 12, 34]) P.push(cyl(4.5, 5.2, 14, seg(10), '#2b3038', { x, y: -3, z: -55, rx: Math.PI / 2 }));
      for (const sx of [-1, 1]) P.push(box(1, 2, 42, sx * 47.6, 4.5, -32, '#b3201a'));
      return mergeGeometries(P, false);
    }), lambert()));
    // 格納庫の口: 奥が明るい
    g.add(glowAt('carrierBay', () => new THREE.PlaneGeometry(30, 9), '#ff9a42', 0, -6, 6.3));
    // 甲板のふちの誘導灯
    g.add(glowAt('carrierLights', () => {
      const parts = [];
      for (let x = -28; x <= 28; x += 8) parts.push(new THREE.BoxGeometry(1.4, 0.6, 0.6).translate(x, 7.4, 10));
      for (const sx of [-1, 1]) for (let z = -16; z >= -50; z -= 8.5) parts.push(new THREE.BoxGeometry(0.6, 0.6, 1.4).translate(sx * 46.5, 7.4, z));
      return mergeGeometries(parts, false);
    }, '#7fe8ff', 0, 0, 0));
    for (const x of [-34, -12, 12, 34]) g.add(glowAt('carrierFlame', () => new THREE.CircleGeometry(3.8, seg(12)), '#ffb050', x, -3, -62.2, 0, Math.PI));
    return g;
  },

  // 空中戦艦（ステージ4）: 長い船体と両脇の浮き舟。前の赤い帯から横一文字のレーザーを撃つ
  battleship() {
    const g = new THREE.Group();
    g.add(mesh(cached('boss:battleship', () => {
      const P = [];
      P.push(part(plate([[0, 12], [13, -2], [13, -64], [8, -76], [-8, -76], [-13, -64], [-13, -2]], 16), '#3c414b'));
      P.push(part(plate([[0, 9], [10, -2], [10, -62], [-10, -62], [-10, -2]], 0.5).translate(0, 8.2, 0), '#4f5664'));
      P.push(part(plate([[-46, 2], [46, 2], [46, -14], [30, -40], [-30, -40], [-46, -14]], 3), '#343944'));
      for (const sx of [-1, 1]) {
        P.push(cyl(5, 5, 46, seg(10), '#2e333c', { x: sx * 40, z: -21, rx: Math.PI / 2 }));
        P.push(part(new THREE.ConeGeometry(5, 10, seg(10)).rotateX(Math.PI / 2).translate(sx * 40, 0, 7), '#a8201c'));
        P.push(box(1, 1.6, 30, sx * 13.4, 2, -34, '#a8201c'));
      }
      // 艦橋
      P.push(box(16, 8, 22, 0, 12, -32, '#4a505c'));
      P.push(box(10, 7, 12, 0, 19.5, -32, '#566070'));
      P.push(cyl(0.6, 0.8, 14, seg(5), '#22262d', { y: 30, z: -34 }));
      // 主砲（飾り）
      for (const z of [-10, -54]) {
        P.push(cyl(5, 5.5, 3, seg(10), '#2a2e36', { y: 9.5, z }));
        for (const sx of [-1, 1]) P.push(cyl(0.6, 0.7, 12, seg(6), '#1d2026', { x: sx * 1.6, y: 10, z: z + 7, rx: Math.PI / 2 }));
      }
      return mergeGeometries(P, false);
    }), lambert()));
    // 横一文字レーザーの発射口
    g.add(glowAt('battleshipEmit', () => mergeGeometries([-1, 1].map((sx) => new THREE.BoxGeometry(22, 1.2, 1.2).translate(sx * 27, 1.6, 2.6)), false),
      '#ff3a6a', 0, 0, 0));
    g.add(glowAt('battleshipBridge', () => new THREE.BoxGeometry(10.2, 1.4, 0.4), '#9fe8ff', 0, 21, -25.9));
    for (const sx of [-1, 0, 1]) g.add(glowAt('battleshipFlame', () => new THREE.CircleGeometry(3, seg(10)), '#ffb050', sx * (sx ? 40 : 1), 0, sx ? -44.2 : -76.2, 0, Math.PI));
    return g;
  },

  // 溶鉱要塞（ステージ5）: 正面の炉口が赤く光り、煙突から火の粉と煙を上げる
  furnace() {
    const g = new THREE.Group();
    g.add(mesh(cached('boss:furnace', () => {
      const P = [];
      P.push(cyl(24, 28, 34, 8, '#3a3230', { z: -11, rx: Math.PI / 2 }));
      P.push(part(new THREE.TorusGeometry(25.5, 2.4, seg(6), 8).rotateZ(Math.PI / 8).translate(0, 0, 6), '#5a3d30'));
      for (const sx of [-1, 1]) {
        P.push(box(10, 30, 26, sx * 31, 0, -12, '#2f2826'));
        for (const sy of [-1, 1]) {
          P.push(part(new THREE.ConeGeometry(2.6, 10, 6).rotateZ(-sx * Math.PI / 2).translate(sx * 40, sy * 9, -6), '#4a3a32'));
        }
      }
      for (const x of [-12, 0, 12]) {
        P.push(cyl(3.2, 4, 18, seg(8), '#2a2422', { x, y: 28, z: -16 }));
        P.push(cyl(4.2, 4.2, 2, seg(8), '#4a3a32', { x, y: 37, z: -16 }));
      }
      P.push(part(new THREE.ConeGeometry(14, 18, 8).rotateX(Math.PI).translate(0, -30, -12), '#2a2422'));
      return mergeGeometries(P, false);
    }), lambert()));
    g.add(glowAt('furnaceMouth', () => new THREE.CircleGeometry(12, seg(16)), '#ff7a22', 0, -1, 6.4));
    g.add(glowAt('furnaceSeam', () => new THREE.TorusGeometry(23, 0.7, 4, seg(24)), '#ff5a14', 0, 0, 6.6));
    for (const x of [-12, 0, 12]) g.add(glowAt('furnaceStack', () => new THREE.CircleGeometry(3.2, seg(10)), '#ffb050', x, 38.1, -16, -Math.PI / 2));
    g.add(glowAt('furnaceDrip', () => new THREE.SphereGeometry(2.4, seg(8), seg(6)), '#ff6a1a', 0, -39.5, -12));
    g.userData.stacks = [-12, 0, 12].map((x) => new THREE.Vector3(x, 39, -16));
    return g;
  },

  // 宇宙要塞（ステージ6）: 回る大きな輪と太陽電池板。正面の扉から艦載機を出す
  station() {
    const g = new THREE.Group();
    g.add(mesh(cached('boss:station', () => {
      const P = [];
      P.push(part(new THREE.SphereGeometry(16, seg(16), seg(12)).translate(0, 0, -12), '#b8bec8'));
      P.push(cyl(16.6, 16.6, 4, seg(16), '#c43a2a', { z: -12, rx: Math.PI / 2 }));
      for (let i = 0; i < 4; i++) {
        const a = Math.PI / 4 + (i * Math.PI) / 2;
        P.push(part(new THREE.BoxGeometry(3, 28, 3).translate(0, 30, 0).rotateZ(a).translate(0, 0, -14), '#7d8594'));
      }
      for (const sx of [-1, 1]) {
        P.push(box(18, 1.2, 1.2, sx * 52, 0, -14, '#7d8594'));
        P.push(box(34, 0.6, 18, sx * 78, 0, -14, '#24346a'));
        for (const dz of [-9, 0, 9]) P.push(box(34.4, 0.8, 0.6, sx * 78, 0, -14 + dz, '#9aa4b8'));
        for (const dx of [-17, -5.7, 5.7, 17]) P.push(box(0.6, 0.8, 18, sx * 78 + dx, 0, -14, '#9aa4b8'));
      }
      P.push(cyl(0.5, 0.5, 20, seg(5), '#9aa4b8', { y: 24, z: -14 }));
      P.push(part(new THREE.SphereGeometry(4, seg(10), seg(6), 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI).translate(0, 36, -14), '#d0d6de'));
      return mergeGeometries(P, false);
    }), lambert()));
    const ring = new THREE.Group();
    ring.position.z = -14;
    ring.add(mesh(cached('boss:stationRing', () => {
      const P = [part(new THREE.TorusGeometry(44, 3.4, seg(8), seg(40)), '#9aa2b0')];
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        P.push(part(new THREE.BoxGeometry(9, 9, 10).rotateZ(a).translate(Math.cos(a) * 44, Math.sin(a) * 44, 0), i % 2 ? '#c43a2a' : '#c8ced8'));
      }
      return mergeGeometries(P, false);
    }), lambert()));
    ring.add(glowAt('stationRingLight', () => new THREE.TorusGeometry(44, 0.5, 4, seg(48)), '#9fd8ff', 0, 0, 3.6));
    g.add(ring);
    g.add(glowAt('stationDoor', () => new THREE.BoxGeometry(14, 6, 10), '#7fe8ff', 0, -6, -1));
    g.add(glowAt('stationEmit', () => mergeGeometries([-1, 1].map((sx) => new THREE.BoxGeometry(12, 1.2, 1.2).translate(sx * 30, 0, -4)), false),
      '#ff3a6a', 0, 0, 0));
    g.userData.ring = ring;
    return g;
  },
};

export function createPod() {
  const g = new THREE.Group();
  g.add(mesh(cached('pod', () => {
    const parts = [];
    const ball = new THREE.SphereGeometry(5.5, seg(12), seg(8));
    parts.push(part(ball, '#5a6070'));
    const collar = new THREE.TorusGeometry(5.6, 0.9, seg(6), seg(16));
    parts.push(part(collar, '#b3201a'));
    for (const sx of [-1, 1]) {
      const barrel = new THREE.CylinderGeometry(0.7, 0.9, 8, seg(6));
      barrel.rotateX(Math.PI / 2);
      barrel.translate(sx * 1.8, 0, 7);
      parts.push(part(barrel, '#202329'));
    }
    return mergeGeometries(parts, false);
  }), lambert()));
  return g;
}

/** コア: 装甲が閉じている間は殻に覆われ、開くと赤く光る */
export function createCore() {
  const g = new THREE.Group();
  const glowM = new THREE.MeshBasicMaterial({ color: '#ff3020', fog: false });
  const core = mesh(cached('core', () => new THREE.IcosahedronGeometry(7.5, 2)), glowM);
  g.add(core);
  const shell = mesh(cached('coreShell', () => {
    const parts = [];
    for (let i = 0; i < 4; i++) {
      const petal = new THREE.SphereGeometry(9.5, seg(12), seg(8), (i / 4) * Math.PI * 2 + 0.08, Math.PI / 2 - 0.16, 0, Math.PI);
      parts.push(part(petal, i % 2 ? '#4f5564' : '#3d424e'));
    }
    return mergeGeometries(parts, false);
  }), lowQuality
    ? new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })
    : new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, metalness: 0.5, roughness: 0.38 }));
  g.add(shell);
  g.userData = { core, shell, glowM };
  return g;
}

export function createRocket() {
  const g = createMissileMesh();
  g.scale.setScalar(2.2);
  return g;
}

function vhash(x, y, z, seed, k) {
  const h = Math.sin(Math.round(x * 10) * 12.9898 + Math.round(y * 10) * 78.233 + Math.round(z * 10) * 37.719 + seed * 4.1 + k * 19.3) * 43758.5453;
  return h - Math.floor(h);
}

/**
 * 岩のかたまり: 頂点を中心から出し入れしてでこぼこにし、くぼみほど暗くする（同じ位置の頂点は同じだけ動かす）。
 * top: 上を向いた面の色（雪・霜）。flat: 上下につぶす割合
 */
function lumpy(geo, seed, amount, color, dark, top = null, flat = 1) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.deleteAttribute('uv');
  const pos = g.attributes.position;
  const n = pos.count;
  const cols = new Float32Array(n * 3);
  const c1 = new THREE.Color(color), c2 = new THREE.Color(dark), c3 = top ? new THREE.Color(top) : null;
  const c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const r = Math.hypot(x, y, z) || 1;
    const k = 1 + (vhash(x, y, z, seed, 1) - 0.5) * amount * 2 + (vhash(x * 0.5, y * 0.5, z * 0.5, seed, 2) - 0.5) * amount;
    pos.setXYZ(i, x * k, y * k * flat, z * k);
    c.copy(c2).lerp(c1, Math.min(1, Math.max(0, (k - 1 + amount) / (amount * 2))));
    if (c3) c.lerp(c3, Math.min(1, Math.max(0, (y / r - 0.45) / 0.3)));
    cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b;
  }
  g.computeVertexNormals();
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return g;
}

/** 小惑星（壊せる）: 茶色の岩に、光る結晶が刺さっている */
export function createAsteroid() {
  const g = new THREE.Group();
  const body = new THREE.Group();
  body.add(mesh(cached('asteroid', () => lumpy(new THREE.IcosahedronGeometry(6, lowQuality ? 1 : 2), 3, 0.18, '#94806a', '#4a3e34')), stone()));
  body.add(mesh(cached('asteroidShards', () => {
    const parts = [];
    for (const d of [[0.6, 0.7, 0.3], [-0.7, 0.2, 0.6], [0.1, -0.8, -0.5], [-0.3, 0.5, -0.8], [0.8, -0.3, -0.4]]) {
      const v = new THREE.Vector3(...d).normalize();
      const s = new THREE.OctahedronGeometry(1.5, 0);
      s.scale(0.7, 2.3, 0.7);
      s.translate(0, 5.8, 0);
      s.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), v));
      parts.push(s);
    }
    return mergeGeometries(parts, false);
  }), glowMaterial('#ffb35a')));
  g.add(body);
  g.userData.body = body;
  return g;
}

/** 噴石: 黒い殻のすき間から溶岩が光る */
export function createBomb() {
  const g = new THREE.Group();
  const body = new THREE.Group();
  body.add(mesh(cached('bombCore', () => new THREE.IcosahedronGeometry(3.7, 1)), glowMaterial('#ff6a1a')));
  body.add(mesh(cached('bombCrust', () => lumpy(new THREE.IcosahedronGeometry(3.9, 1), 9, 0.28, '#3a2a24', '#16100e')), stone()));
  g.add(body);
  if (!lowQuality) {
    const s = new THREE.Sprite(glowSpriteMaterial('#ff7a2a'));
    s.scale.setScalar(15);
    g.add(s);
  }
  g.userData.body = body;
  return g;
}

/** アイテム: 修理（緑・十字）とパワーアップ（橙・輪） */
export function createItem(kind) {
  const g = new THREE.Group();
  const color = kind === 'repair' ? '#3dff8a' : '#ffae2a';
  const shellM = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, fog: false });
  g.add(new THREE.Mesh(cached('itemShell', () => new THREE.OctahedronGeometry(3.6, 0)), shellM));
  if (kind === 'repair') {
    const cross = new THREE.Mesh(cached('itemCross', () => {
      const a = new THREE.BoxGeometry(4.6, 1.4, 1.4);
      const b = new THREE.BoxGeometry(1.4, 4.6, 1.4);
      return mergeGeometries([a, b], false);
    }), glowMaterial('#ffffff'));
    g.add(cross);
  } else {
    const ring = new THREE.Mesh(cached('itemRing', () => new THREE.TorusGeometry(5, 0.5, seg(6), seg(20))), glowMaterial('#fff2c0'));
    g.add(ring);
    g.userData.ring = ring;
  }
  return g;
}

function rocky(geo, seed, amount, top, color, topColor) {
  const pos = geo.attributes.position;
  // 同じ位置の頂点は同じだけずらす（面の継ぎ目が割れないように）
  const hash = (x, y, z, k) => {
    const h = Math.sin(Math.round(x * 10) * 12.9898 + Math.round(y * 10) * 78.233 + Math.round(z * 10) * 37.719 + seed * 4.1 + k * 19.3) * 43758.5453;
    return h - Math.floor(h);
  };
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const k = 1 + (hash(x, y, z, 1) - 0.5) * amount * (SEG > 1 ? 0.7 : 1);
    pos.setX(i, x * k);
    pos.setZ(i, z * k);
    pos.setY(i, y + (hash(x, y, z, 2) - 0.5) * amount * 4);
  }
  geo.computeVertexNormals();
  const g = part(geo, color);
  const col = g.attributes.color;
  const c = new THREE.Color(topColor);
  for (let i = 0; i < g.attributes.position.count; i++) {
    const y = g.attributes.position.getY(i);
    if (y > top) { col.setXYZ(i, c.r, c.g, c.b); continue; }
    if (lowQuality) continue;
    // 地層の縞と、下ほど暗い陰影
    const band = 0.86 + 0.14 * Math.sin(y * 0.31 + seed) + 0.06 * Math.sin(y * 1.13 + seed * 2.7);
    const shade = band * (0.78 + 0.22 * Math.min(1, Math.max(0, (y + 40) / 120)));
    col.setXYZ(i, col.getX(i) * shade, col.getY(i) * shade, col.getZ(i) * shade);
  }
  return g;
}

// 障害物の色（style ごと）: body 岩肌、top 頂上（草・雪）、arch アーチの梁
const ROCK_COLORS = {
  rock: { body: '#9c8062', low: '#7a6e5e', top: '#4f7a3a', arch: '#ae9a80', archLow: '#8a7b66' },
  peak: { body: '#868d98', low: '#7a818c', top: '#eef2f7', arch: '#9aa1ab', archLow: '#868d98' },
  lava: { body: '#2e2624', low: '#2e2624', top: '#4a2c22', arch: '#3a302c', archLow: '#3a302c' },
};

let flameMat = null;
/** 火柱: 正面ほど明るく、ふちと上に向かって消える。縦にゆらぐ */
function flameMaterial() {
  if (!flameMat) {
    flameMat = new THREE.ShaderMaterial({
      uniforms: { time: FX_TIME },
      vertexShader: /* glsl */ `
        varying float vEdge;
        varying vec2 vUv;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vec3 n = normalize(normalMatrix * normal);
          vEdge = abs(dot(n, normalize(-mv.xyz)));
          vUv = uv;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform float time;
        varying float vEdge;
        varying vec2 vUv;
        void main() {
          float flick = 0.7 + 0.3 * sin(vUv.y * 38.0 - time * 26.0 + vUv.x * 31.4) * sin(vUv.x * 12.6 + time * 7.0);
          float top = 1.0 - smoothstep(0.6, 1.0, vUv.y);
          float a = pow(vEdge, 1.4) * top * flick;
          vec3 c = mix(vec3(1.0, 0.22, 0.03), vec3(1.0, 0.85, 0.45), pow(vEdge, 3.0) * (1.0 - vUv.y * 0.6));
          gl_FragColor = vec4(c * a * 1.7, a);
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
  }
  return flameMat;
}

let laserHaloMat = null;
/** レーザーフェンスのにじみ（上下にぼける光の帯） */
function laserHaloMaterial() {
  if (!laserHaloMat) {
    laserHaloMat = new THREE.ShaderMaterial({
      uniforms: { time: FX_TIME },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform float time;
        varying vec2 vUv;
        void main() {
          float y = (vUv.y - 0.5) * 2.0;
          float a = exp(-y * y * 5.0) * (0.8 + 0.2 * sin(time * 40.0 + vUv.x * 60.0));
          a *= smoothstep(0.0, 0.02, vUv.x) * smoothstep(1.0, 0.98, vUv.x);
          gl_FragColor = vec4(vec3(1.0, 0.16, 0.3) * a, a);
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      fog: false,
    });
  }
  return laserHaloMat;
}

/** ステージの見た目に合わせた障害物（null なら標準の岩・基地の見た目） */
const OBSTACLE_STYLES = {
  tower(o, style) {
    if (style !== 'city') return null;
    // 夜の都市のビル（屋上に砲台が載ることもある）
    const g = new THREE.Group();
    g.add(mesh(cached(`cityTower:${o.w}:${o.d}:${o.top}`, () => buildingGeometry(o.w, o.d, -10, o.top, o.top * 7 + o.w)), buildingMaterial()));
    g.add(mesh(cached(`cityRoof:${o.w}:${o.top}`, () => {
      const parts = [];
      const t = 0.8, w = o.w, y = o.top + 0.8;
      parts.push(part(new THREE.BoxGeometry(w + 0.4, 1.6, t).translate(0, y, w / 2 - t / 2), '#3a3f4a'));
      parts.push(part(new THREE.BoxGeometry(w + 0.4, 1.6, t).translate(0, y, -w / 2 + t / 2), '#3a3f4a'));
      parts.push(part(new THREE.BoxGeometry(t, 1.6, w).translate(w / 2 - t / 2, y, 0), '#3a3f4a'));
      parts.push(part(new THREE.BoxGeometry(t, 1.6, w).translate(-w / 2 + t / 2, y, 0), '#3a3f4a'));
      parts.push(part(new THREE.CylinderGeometry(0.3, 0.4, 9, 4).translate(w / 2 - 2, o.top + 4.5, -w / 2 + 2), '#2a2e36'));
      return mergeGeometries(parts, false);
    }), lambert()));
    const light = mesh(cached('towerLight', () => new THREE.SphereGeometry(1.6, seg(8), seg(6))), glowMaterial('#ff3020'));
    light.position.set(o.w / 2 - 2, o.top + 9.5, -o.w / 2 + 2);
    g.add(light);
    return g;
  },
  arch(o, style) {
    if (style !== 'city') return null;
    // 空中の連絡通路（窓の明かり）と、両側の支えのビル
    const g = new THREE.Group();
    g.add(mesh(cached(`skybridge:${o.y0}:${o.y1}:${o.d}`, () => {
      const parts = [buildingGeometry(200, o.d, o.y0, o.y1, 5)];
      for (const sx of [-1, 1]) parts.push(buildingGeometry(22, 26, -10, o.y1 + 46, 8 + sx).translate(sx * 106, 0, 0));
      return mergeGeometries(parts, false);
    }), buildingMaterial()));
    g.add(mesh(cached(`skybridgeStrip:${o.y0}:${o.y1}:${o.d}`, () => mergeGeometries([
      new THREE.BoxGeometry(190, 0.6, 0.6).translate(0, o.y0 + 0.4, o.d / 2 + 0.3),
      new THREE.BoxGeometry(190, 0.6, 0.6).translate(0, o.y1 - 0.4, o.d / 2 + 0.3),
    ], false)), glowMaterial('#7fe8ff')));
    return g;
  },
  // 宙に浮かぶ岩（壊せない）。宇宙では黒っぽく、雲海では上に霜がつく
  rock(o, style) {
    const g = new THREE.Group();
    const space = style === 'space';
    const m = mesh(cached(`rock:${o.r}:${space}`, () => lumpy(new THREE.IcosahedronGeometry(o.r, lowQuality ? 1 : 2), Math.round(o.r * 7), 0.12,
      space ? '#77706a' : '#8d857c', space ? '#2c2826' : '#4f4840', space ? null : '#e2e9f1', space ? 1 : 0.85)), stone());
    m.rotation.set(o.s * 0.37, o.s * 0.11, 0);
    g.add(m);
    g.userData.spin = m;
    return g;
  },
  // 火柱: 溶岩の噴き出し口。近づくと地面が赤く光り、目の前で噴き上がる
  geyser(o) {
    const g = new THREE.Group();
    g.add(mesh(cached(`geyserVent:${o.r}`, () => {
      const c = new THREE.CylinderGeometry(o.r * 1.05, o.r * 2.3, 5, seg(10), 1, true);
      c.translate(0, 1.5, 0);
      return lumpy(c, Math.round(o.r * 13), 0.1, '#3a2c26', '#1a1412');
    }), stone()));
    g.add(glowAt(`geyserMouth:${o.r}`, () => new THREE.CircleGeometry(o.r * 1.05, seg(12)), '#ff7a22', 0, 2.4, 0, -Math.PI / 2));
    const warn = new THREE.Mesh(cached(`geyserWarn:${o.r}`, () => new THREE.CircleGeometry(o.r * 2.8, seg(20)).rotateX(-Math.PI / 2)),
      new THREE.MeshBasicMaterial({ color: '#ff4a1a', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    warn.position.y = 1;
    warn.visible = false;
    g.add(warn);
    const column = new THREE.Mesh(cached(`geyserColumn:${o.r}:${o.top}`, () => {
      const c = new THREE.CylinderGeometry(o.r * 0.8, o.r * 1.05, o.top, seg(12), 1, true);
      c.translate(0, o.top / 2, 0);
      return c;
    }), flameMaterial());
    column.visible = false;
    column.scale.y = 0.001;
    g.add(column);
    let k = 0;
    g.userData.dyn = (ob, dt, t) => {
      const st = ob.state;
      warn.visible = st === 'warn' || st === 'on';
      if (warn.visible) warn.material.opacity = st === 'on' ? 0.55 : 0.18 + 0.22 * (0.5 + 0.5 * Math.sin(t * 16));
      const want = st === 'on' ? 1 : 0;
      k += (want - k) * Math.min(1, dt * (want ? 10 : 3));
      column.visible = k > 0.02;
      column.scale.set(0.65 + 0.35 * k, Math.max(0.001, k), 0.65 + 0.35 * k);
    };
    g.userData.geyser = true;
    return g;
  },
  // 横一文字のレーザーフェンス: 両側の柱のあいだに光の線。上下に動くものもある
  laser(o, style) {
    const g = new THREE.Group();
    const X = 84;
    const amp = o.amp || 0;
    const hi = Math.ceil(o.y + amp + 12);
    const lo = style === 'space' ? Math.floor(o.y - amp - 12) : -12;
    g.add(mesh(cached(`laserPylon:${lo}:${hi}`, () => {
      const parts = [];
      for (const sx of [-1, 1]) {
        parts.push(part(new THREE.BoxGeometry(3.6, hi - lo, 3.6).translate(sx * (X + 2.5), (hi + lo) / 2, 0), '#3a3f4a'));
        parts.push(part(new THREE.BoxGeometry(6, 2.4, 6).translate(sx * (X + 2.5), hi, 0), '#555c6a'));
        if (style === 'space') parts.push(part(new THREE.BoxGeometry(6, 2.4, 6).translate(sx * (X + 2.5), lo, 0), '#555c6a'));
      }
      return mergeGeometries(parts, false);
    }), lambert()));
    const beam = new THREE.Group();
    beam.add(mesh(cached('laserCore', () => new THREE.BoxGeometry(2 * X, 0.7, 0.7)), glowMaterial('#ff8aa0')));
    const halo = new THREE.Mesh(cached('laserHalo', () => new THREE.PlaneGeometry(2 * X, 7)), laserHaloMaterial());
    beam.add(halo);
    beam.add(mesh(cached('laserHeads', () => mergeGeometries([-1, 1].map((sx) => new THREE.BoxGeometry(4.6, 3.2, 4.6).translate(sx * (X + 2.5), 0, 0)), false)),
      glowMaterial('#ff3a5a')));
    beam.position.y = o.y;
    g.add(beam);
    g.userData.dyn = (ob, dt, t) => {
      beam.position.y = ob.cy ?? ob.y;
      halo.scale.y = 1 + 0.18 * Math.sin(t * 23 + ob.s);
    };
    return g;
  },
};

/** 障害物（レール座標系のローカル: x 右, y 上, z 後ろ）。style: ステージの見た目（rock / peak / city / lava / space） */
export function createObstacle(o, style = 'rock') {
  const special = OBSTACLE_STYLES[o.type]?.(o, style);
  if (special) return special;
  const colors = ROCK_COLORS[style] || ROCK_COLORS.rock;
  const g = new THREE.Group();
  if (o.type === 'pillar') {
    const h = o.top + 60;
    const geo = cached(`pillar:${o.r}:${o.top}:${style}`, () => {
      const c = new THREE.CylinderGeometry(o.r * 0.8, o.r * 1.15, h, seg(9), seg(8));
      c.translate(0, h / 2 - 60, 0);
      return rocky(c, Math.round(o.r * 1000 + o.top), 0.22, o.top - 6, lowQuality ? colors.low : colors.body, colors.top);
    });
    g.add(mesh(geo, stone()));
    if (style === 'lava') {
      // 溶岩に浸かった根元が赤く焼ける
      g.add(glowAt(`pillarLava:${o.r}`, () => new THREE.TorusGeometry(o.r * 1.12, 1.4, 4, seg(14)).rotateX(Math.PI / 2), '#ff5a14', 0, 0.6, 0));
    }
  } else if (o.type === 'tower') {
    const geo = cached(`tower:${o.w}:${o.top}`, () => {
      const parts = [];
      const body = new THREE.BoxGeometry(o.w, o.top + 10, o.d);
      body.translate(0, (o.top + 10) / 2 - 10, 0);
      parts.push(part(body, '#4a5160'));
      for (let y = 12; y < o.top - 4; y += 18) {
        const band = new THREE.BoxGeometry(o.w + 0.6, 1.6, o.d + 0.6);
        band.translate(0, y, 0);
        parts.push(part(band, '#ff8a1e'));
      }
      return mergeGeometries(parts, false);
    });
    g.add(mesh(geo, lambert()));
    const light = mesh(cached('towerLight', () => new THREE.SphereGeometry(1.6, seg(8), seg(6))), glowMaterial('#ff3020'));
    light.position.set(0, o.top + 1.5, 0);
    g.add(light);
  } else if (o.type === 'arch') {
    const geo = cached(`arch:${o.y0}:${o.y1}:${style}`, () => {
      const parts = [];
      const beam = new THREE.BoxGeometry(200, o.y1 - o.y0, o.d, 10, 2, 1);
      beam.translate(0, (o.y0 + o.y1) / 2, 0);
      const archColor = lowQuality ? colors.archLow : colors.arch;
      parts.push(rocky(beam, 7, 0.04, o.y1 + 0.5, archColor, style === 'peak' ? colors.top : archColor));
      for (const sx of [-1, 1]) {
        const leg = new THREE.CylinderGeometry(9, 14, o.y1 + 40, seg(8), seg(4));
        leg.translate(sx * 96, (o.y1 + 40) / 2 - 40, 0);
        parts.push(rocky(leg, 11 + sx, 0.2, 999, lowQuality ? colors.low : colors.body, colors.low));
      }
      return mergeGeometries(parts, false);
    });
    g.add(mesh(geo, stone()));
    if (style === 'lava') {
      g.add(glowAt('archLava', () => mergeGeometries([-1, 1].map((sx) => new THREE.TorusGeometry(15, 1.6, 4, seg(14)).rotateX(Math.PI / 2).translate(sx * 96, 0.6, 0)), false),
        '#ff5a14', 0, 0, 0));
    }
  } else if (o.type === 'gate') {
    const geo = cached(`gate:${o.gx}:${o.gy}:${o.gw}:${o.gh}`, () => {
      const parts = [];
      const L = -100, R = 100, B = -10, T = 120;
      const x0 = o.gx - o.gw / 2, x1 = o.gx + o.gw / 2, y0 = o.gy - o.gh / 2, y1 = o.gy + o.gh / 2;
      const box = (ax, bx, ay, by, color) => {
        const b = new THREE.BoxGeometry(bx - ax, by - ay, o.d);
        b.translate((ax + bx) / 2, (ay + by) / 2, 0);
        parts.push(part(b, color));
      };
      box(L, x0, B, T, '#3d434f');
      box(x1, R, B, T, '#3d434f');
      box(x0, x1, B, y0, '#464c5a');
      box(x0, x1, y1, T, '#464c5a');
      // 開口部への矢印のような縞
      for (let y = 0; y < T; y += 22) {
        box(L, x0 - 4, y, y + 4, '#c2711a');
        box(x1 + 4, R, y, y + 4, '#c2711a');
      }
      return mergeGeometries(parts, false);
    });
    g.add(mesh(geo, lambert()));
    const frame = mesh(cached(`gateFrame:${o.gw}:${o.gh}`, () => {
      const t = 1.4;
      const w = o.gw, h = o.gh;
      const parts = [
        new THREE.BoxGeometry(w + t * 2, t, 1).translate(0, h / 2 + t / 2, -o.d / 2 - 0.6),
        new THREE.BoxGeometry(w + t * 2, t, 1).translate(0, -h / 2 - t / 2, -o.d / 2 - 0.6),
        new THREE.BoxGeometry(t, h, 1).translate(w / 2 + t / 2, 0, -o.d / 2 - 0.6),
        new THREE.BoxGeometry(t, h, 1).translate(-w / 2 - t / 2, 0, -o.d / 2 - 0.6),
      ];
      return mergeGeometries(parts, false);
    }), glowMaterial('#4ff3ff'));
    frame.position.set(o.gx, o.gy, 0);
    g.add(frame);
  }
  return g;
}
