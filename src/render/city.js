// 夜の都市: 大通りの両側に並ぶビル（窓の明かり）、高いビルの航空障害灯、歩道の街灯。
// ビルはステージを作るときにまとめて建て、600m ごとに1つのメッシュにする（遠くは描かない）。
import * as THREE from 'three';
import { mulberry32 } from '../util.js';

// 窓1つ分の大きさ (m) と、テクスチャに並べる窓の数
const CELL_W = 3.6, CELL_H = 3.4;
const COLS = 32, ROWS = 64;
const PX = 8;
const U_SPAN = CELL_W * COLS, V_SPAN = CELL_H * ROWS;
// 屋上はテクスチャ上端の、窓のない帯を使う
const ROOF_V = 1 - 0.5 / ROWS;
const CHUNK = 600;
const GROUND = 5;

let windowTex = null;
/** 窓の明かり（同じ絵を色と発光の両方に使う。消えた窓と壁もごくわずかに光り、ビルの輪郭が残る） */
function windowTexture() {
  if (windowTex) return windowTex;
  const rand = mulberry32(61);
  const cv = document.createElement('canvas');
  cv.width = COLS * PX;
  cv.height = ROWS * PX;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#0d1017';
  ctx.fillRect(0, 0, cv.width, cv.height);
  const lit = ['#ffd79a', '#ffe6bd', '#ffc576', '#d4e6ff', '#fff1d8'];
  for (let r = 2; r < ROWS; r++) {
    // 階ごとに明かりの多さを変える（オフィスの階・住宅の階）
    const floorRate = 0.12 + rand() * 0.5;
    for (let c = 0; c < COLS; c++) {
      const on = rand() < floorRate;
      let color = '#1a2130';
      if (on) {
        color = lit[Math.floor(rand() * lit.length)];
        if (rand() < 0.3) ctx.globalAlpha = 0.55;
      }
      ctx.fillStyle = color;
      ctx.fillRect(c * PX + 1, r * PX + 2, PX - 2, PX - 3);
      ctx.globalAlpha = 1;
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  windowTex = tex;
  return tex;
}

const matCache = new Map();
/** ビルの材質（頂点色で壁の色味を変える） */
export function buildingMaterial(anisotropy = 4) {
  const map = windowTexture();
  map.anisotropy = Math.max(map.anisotropy, anisotropy);
  if (!matCache.has('building')) {
    matCache.set('building', new THREE.MeshLambertMaterial({ map, emissiveMap: map, emissive: '#ffffff', emissiveIntensity: 1.05, vertexColors: true }));
  }
  return matCache.get('building');
}

/**
 * 箱（ビル）を配列に書き足す。base: 底面の4隅（XZ、順不同の向きは自動で直す）、y0〜y1 の高さ。
 * 側面の UV は大きさに合わせて窓の数をそろえ、屋上は窓のない帯にする。
 */
function pushBox(out, corners, y0, y1, u0, v0, color) {
  const { pos, nrm, uv, col, idx } = out;
  const H = y1 - y0;
  const add = (x, y, z, nx, ny, nz, u, v) => {
    pos.push(x, y, z);
    nrm.push(nx, ny, nz);
    uv.push(u, v);
    col.push(color.r, color.g, color.b);
    return pos.length / 3 - 1;
  };
  // 底面の中心（外向きの法線を決めるため）
  const cx = (corners[0][0] + corners[1][0] + corners[2][0] + corners[3][0]) / 4;
  const cz = (corners[0][1] + corners[1][1] + corners[2][1] + corners[3][1]) / 4;
  let u = u0;
  for (let i = 0; i < 4; i++) {
    let P = corners[i], Q = corners[(i + 1) % 4];
    const dx = Q[0] - P[0], dz = Q[1] - P[1];
    const len = Math.hypot(dx, dz);
    let nx = dz / len, nz = -dx / len;
    const mx = (P[0] + Q[0]) / 2 - cx, mz = (P[1] + Q[1]) / 2 - cz;
    if (nx * mx + nz * mz < 0) { nx = -nx; nz = -nz; }
    // 外から見て反時計回りになる向きにそろえる
    if (-dz * nx + dx * nz < 0) [P, Q] = [Q, P];
    const u1 = u + len / U_SPAN, v1 = v0 + H / V_SPAN;
    const a = add(P[0], y0, P[1], nx, 0, nz, u, v0);
    const b = add(Q[0], y0, Q[1], nx, 0, nz, u1, v0);
    const c = add(Q[0], y1, Q[1], nx, 0, nz, u1, v1);
    const d = add(P[0], y1, P[1], nx, 0, nz, u, v1);
    idx.push(a, b, c, a, c, d);
    u = u1;
  }
  const r = corners.map(([x, z]) => add(x, y1, z, 0, 1, 0, 0.5, ROOF_V));
  // 上向きの面になる順にする
  const [p0, p1, p2] = corners;
  const up = (p1[1] - p0[1]) * (p2[0] - p0[0]) - (p1[0] - p0[0]) * (p2[1] - p0[1]);
  if (up > 0) idx.push(r[0], r[1], r[2], r[0], r[2], r[3]);
  else idx.push(r[0], r[2], r[1], r[0], r[3], r[2]);
}

function toGeometry(out) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(out.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(out.nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(out.uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(out.col, 3));
  g.setIndex(out.pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(out.idx, 1) : new THREE.Uint16BufferAttribute(out.idx, 1));
  g.computeBoundingSphere();
  return g;
}

const newOut = () => ({ pos: [], nrm: [], uv: [], col: [], idx: [] });

/** 障害物のビル（レールのローカル座標: x 右, y 上, z 後ろ）。幅 w・奥行き d、y0〜y1 */
export function buildingGeometry(w, d, y0, y1, seed = 1) {
  const rand = mulberry32(seed);
  const out = newOut();
  const hw = w / 2, hd = d / 2;
  const color = new THREE.Color('#8f98ab').multiplyScalar(0.8 + rand() * 0.3);
  pushBox(out, [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]], y0, y1, Math.floor(rand() * COLS) / COLS, Math.floor(rand() * 20) / ROWS, color);
  return toGeometry(out);
}

const TINTS = ['#8a94a8', '#a09486', '#6f7787', '#9aa6b5', '#7d8696'].map((c) => new THREE.Color(c));

const lightVert = /* glsl */ `
  attribute vec3 color;
  attribute float size;
  attribute float blink;
  uniform float time, scale, ratio, fogNear, fogFar;
  varying vec3 vColor;
  varying float vA;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float d = -mv.z;
    gl_PointSize = clamp(size * scale / max(d, 1.0), 1.6 * ratio, 16.0 * ratio);
    float on = blink > 0.0 ? step(0.2, sin(time * 2.6 + blink * 6.283)) : 1.0;
    vColor = color;
    vA = on * (1.0 - smoothstep(fogNear, fogFar * 1.15, d) * 0.85);
  }`;
const lightFrag = /* glsl */ `
  varying vec3 vColor;
  varying float vA;
  void main() {
    float r = length(gl_PointCoord - 0.5);
    float a = (smoothstep(0.5, 0.0, r) * 0.6 + smoothstep(0.18, 0.0, r)) * vA;
    if (a < 0.01) discard;
    gl_FragColor = vec4(vColor * a, a);
  }`;

/**
 * stage の 'city' 区間に街を作る。heightAt: 地形の高さ（川の区間はビルを川から離す）。
 * detail: 'high' | 'medium' | 'low'（奥行きと街灯の数を減らす）
 */
export function createCity(stage, rail, heightAt, { detail = 'high', anisotropy = 4 } = {}) {
  const group = new THREE.Group();
  const zones = stage.terrain;
  const spans = [];
  zones.forEach((z, i) => {
    if (z.type !== 'city') return;
    const end = zones[i + 1] ? zones[i + 1].from : z.from + 20000;
    // 区間の境目は地形がなめらかに変わるので、ビルは少し内側から建てる
    const prevCity = i > 0 && zones[i - 1].type === 'city';
    const nextCity = zones[i + 1]?.type === 'city';
    spans.push({ from: z.from + (prevCity ? 0 : 320), to: end - (nextCity ? 0 : 320), river: z.width > 0 ? z.width : 0 });
  });
  const reach = detail === 'low' ? 430 : detail === 'medium' ? 720 : 950;
  const rand = mulberry32(stage.id * 977 + 13);
  const frame = { pos: new THREE.Vector3(), fwd: new THREE.Vector3(), right: new THREE.Vector3(), up: new THREE.Vector3() };
  const chunks = new Map();
  const lights = { pos: [], col: [], size: [], blink: [] };
  const red = new THREE.Color('#ff2a1a');
  const lamp = new THREE.Color('#ffb062');
  const color = new THREE.Color();

  const chunkOut = (s) => {
    const k = Math.floor(s / CHUNK);
    if (!chunks.has(k)) chunks.set(k, newOut());
    return chunks.get(k);
  };
  const corner = (s, x) => {
    rail.frame(s, frame);
    return [frame.pos.x + frame.right.x * x, frame.pos.z + frame.right.z * x];
  };

  for (const span of spans) {
    const inner = span.river ? span.river + 48 : 96;
    for (let b = Math.ceil(span.from / 150); b * 150 + 150 <= span.to; b++) {
      // 横の通り（18m）を空けたブロック
      const s0 = b * 150 + 9, s1 = b * 150 + 141;
      for (const side of [-1, 1]) {
        let x = inner + rand() * 6;
        while (x < reach) {
          const D = 22 + rand() * 32;
          const far = x > 520;
          let sc = s0;
          while (sc < s1 - 14) {
            const L = Math.min(s1 - sc, 26 + rand() * 46);
            const skip = far && rand() < 0.35;
            if (!skip && L > 12) {
              const near = x < 220;
              const r = rand();
              let H = near ? 36 + Math.pow(r, 1.4) * 170 : x < 520 ? 30 + Math.pow(r, 2) * 250 : 24 + Math.pow(r, 3) * 400;
              const sm = sc + L / 2;
              const h = heightAt(sm, side * (x + D / 2));
              const ground = Math.max(GROUND, h);
              const xa = side * (x + 2), xb = side * (x + D - 2);
              const sa = sc + 2, sb = sc + L - 2;
              color.copy(TINTS[Math.floor(rand() * TINTS.length)]).multiplyScalar(0.75 + rand() * 0.4);
              pushBox(chunkOut(sm), [corner(sa, xa), corner(sb, xa), corner(sb, xb), corner(sa, xb)], Math.min(GROUND, h) - 3, ground + H,
                Math.floor(rand() * COLS) / COLS, Math.floor(rand() * ROWS) / ROWS, color);
              // 段のある高層ビル: 上に細い塔を重ねる
              if (H > 150 && rand() < 0.5) {
                const t = 0.28 + rand() * 0.12;
                const H2 = H + 20 + rand() * 60;
                const ia = sc + L * t, ib = sc + L * (1 - t);
                const ja = side * (x + D * t), jb = side * (x + D * (1 - t));
                pushBox(chunkOut(sm), [corner(ia, ja), corner(ib, ja), corner(ib, jb), corner(ia, jb)], ground + H - 1, ground + H2,
                  Math.floor(rand() * COLS) / COLS, Math.floor(rand() * ROWS) / ROWS, color);
                H = H2;
              }
              if (H > 110) {
                rail.toWorld(sm, side * (x + D / 2), ground + H + 2, frame.pos);
                lights.pos.push(frame.pos.x, frame.pos.y, frame.pos.z);
                lights.col.push(red.r, red.g, red.b);
                lights.size.push(10);
                lights.blink.push(0.05 + rand());
              }
            }
            sc += L + 4 + rand() * 7;
          }
          x += D + 8 + rand() * 9;
        }
      }
    }
    // 歩道の街灯（大通りの両側、40m ごと）
    if (!span.river) {
      const step = detail === 'low' ? 80 : 40;
      for (let s = Math.ceil(span.from / step) * step + 20; s < span.to; s += step) {
        for (const side of [-1, 1]) {
          rail.toWorld(s, side * 66, GROUND + 9, frame.pos);
          lights.pos.push(frame.pos.x, frame.pos.y, frame.pos.z);
          lights.col.push(lamp.r, lamp.g, lamp.b);
          lights.size.push(7);
          lights.blink.push(0);
        }
      }
    }
  }

  const mat = buildingMaterial(anisotropy);
  const meshes = [];
  for (const [k, out] of chunks) {
    if (!out.idx.length) continue;
    const m = new THREE.Mesh(toGeometry(out), mat);
    m.matrixAutoUpdate = false;
    m.userData.s0 = k * CHUNK;
    group.add(m);
    meshes.push(m);
  }

  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.Float32BufferAttribute(lights.pos, 3));
  lg.setAttribute('color', new THREE.Float32BufferAttribute(lights.col, 3));
  lg.setAttribute('size', new THREE.Float32BufferAttribute(lights.size, 1));
  lg.setAttribute('blink', new THREE.Float32BufferAttribute(lights.blink, 1));
  const lightMat = new THREE.ShaderMaterial({
    uniforms: {
      time: { value: 0 }, scale: { value: 500 }, ratio: { value: 1 }, fogNear: { value: 450 }, fogFar: { value: 4100 },
    },
    vertexShader: lightVert,
    fragmentShader: lightFrag,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
  const points = new THREE.Points(lg, lightMat);
  points.frustumCulled = false;
  points.renderOrder = 4;
  if (lights.pos.length) group.add(points);

  return {
    group,
    buildingCount: meshes.length,
    /** ps: 自機の s。霧の向こうと後ろのかたまりは描かない */
    update(ps, time, { scale, ratio, fog }) {
      for (const m of meshes) {
        const rel = m.userData.s0 - ps;
        m.visible = rel < fog.far + 400 && rel > -CHUNK - 400;
      }
      const u = lightMat.uniforms;
      u.time.value = time;
      u.scale.value = scale;
      u.ratio.value = ratio;
      u.fogNear.value = fog.near;
      u.fogFar.value = fog.far;
    },
    dispose() {
      for (const m of meshes) m.geometry.dispose();
      lg.dispose();
      lightMat.dispose();
    },
  };
}
