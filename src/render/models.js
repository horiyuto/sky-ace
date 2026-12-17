// プロシージャル機体モデル（外部アセットなし）
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const SCHEMES = {
  player: { body: '#d0e1ee', belly: '#a7b3c0', accent: '#244a78', tail: '#245bb0', glass: '#175979' },
  fighter: { body: '#5c5f5c', belly: '#7c7f7a', accent: '#3b3e3b', tail: '#4a4d48', glass: '#151b20' },
  ace: { body: '#26272b', belly: '#3a3b40', accent: '#121214', tail: '#a01818', glass: '#0d1014' },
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
  const g = new THREE.LatheGeometry(prof, 14);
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
  const canopy = new THREE.SphereGeometry(1, 12, 8);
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
    const noz = new THREE.CylinderGeometry(0.5, 0.42, 1.3, 10, 1, true);
    noz.rotateX(Math.PI / 2);
    noz.translate(sx * 0.55, -0.05, 8.3);
    parts.push(part(noz, '#2b2b2b'));
  }

  // 翼下のミサイル
  for (const sx of [-1, 1]) {
    const m = new THREE.CylinderGeometry(0.11, 0.11, 3.0, 6);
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
    matCache.set('jet', new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 55, specular: '#5a6066' }));
  }
  return matCache.get('jet');
}

function burnerMaterial() {
  if (!matCache.has('burner')) {
    matCache.set('burner', new THREE.MeshBasicMaterial({
      color: '#ffa860', transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    }));
  }
  return matCache.get('burner');
}

let burnerGeo = null;
function burnerGeometry() {
  if (!burnerGeo) {
    const g = new THREE.ConeGeometry(0.42, 1, 10, 1, true);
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
  group.userData = { body, burners };
  return group;
}

export function setBurner(group, amount, flicker) {
  for (const b of group.userData.burners) {
    const len = 0.5 + amount * 2.6 * flicker;
    b.scale.set(0.75 + amount * 0.3, 0.75 + amount * 0.3, len);
    b.visible = amount > 0.02;
  }
}

let missileGeo = null;
export function createMissileMesh() {
  if (!missileGeo) {
    const parts = [];
    const body = new THREE.CylinderGeometry(0.13, 0.13, 3.0, 8);
    body.rotateX(Math.PI / 2);
    parts.push(part(body, '#ececec'));
    const nose = new THREE.ConeGeometry(0.13, 0.5, 8);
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
