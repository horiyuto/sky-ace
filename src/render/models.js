// プロシージャルモデル（外部アセットなし）: 自機・敵・ボス・障害物・アイテム
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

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

/** 浮遊要塞（ボス本体）。砲台とコアは別メッシュで部位ごとに描く */
export function createBossBody() {
  const g = new THREE.Group();
  g.add(mesh(cached('bossBody', () => {
    // 正面（+Z）が自機側。部位（砲台 z≈16、コア z≈20）が正面から突き出るよう、本体は少し奥に置く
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
    const g = mergeGeometries([body, part(front, '#343843')], false);
    return g;
  }), lambert()));
  for (let i = 0; i < 3; i++) {
    const glow = mesh(cached('bossGlow', () => new THREE.CircleGeometry(3.4, seg(12))), glowMaterial('#ffb050'));
    glow.rotation.x = Math.PI / 2;
    glow.position.set((i - 1) * 7, -20.2, -3.3);
    g.add(glow);
  }
  return g;
}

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

/** 障害物（レール座標系のローカル: x 右, y 上, z 後ろ） */
export function createObstacle(o) {
  const g = new THREE.Group();
  if (o.type === 'pillar') {
    const h = o.top + 60;
    const geo = cached(`pillar:${o.r}:${o.top}`, () => {
      const c = new THREE.CylinderGeometry(o.r * 0.8, o.r * 1.15, h, seg(9), seg(8));
      c.translate(0, h / 2 - 60, 0);
      return rocky(c, Math.round(o.r * 1000 + o.top), 0.22, o.top - 6, lowQuality ? '#7a6e5e' : '#9c8062', '#4f7a3a');
    });
    g.add(mesh(geo, stone()));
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
    const geo = cached(`arch:${o.y0}:${o.y1}`, () => {
      const parts = [];
      const beam = new THREE.BoxGeometry(200, o.y1 - o.y0, o.d, 10, 2, 1);
      beam.translate(0, (o.y0 + o.y1) / 2, 0);
      parts.push(rocky(beam, 7, 0.04, o.y1 + 0.5, lowQuality ? '#8a7b66' : '#ae9a80', lowQuality ? '#8a7b66' : '#ae9a80'));
      for (const sx of [-1, 1]) {
        const leg = new THREE.CylinderGeometry(9, 14, o.y1 + 40, seg(8), seg(4));
        leg.translate(sx * 96, (o.y1 + 40) / 2 - 40, 0);
        parts.push(rocky(leg, 11 + sx, 0.2, 999, lowQuality ? '#7a6e5e' : '#9c8062', '#7a6e5e'));
      }
      return mergeGeometries(parts, false);
    });
    g.add(mesh(geo, stone()));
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
