// 地形メッシュ: レールに沿ってチャンク単位で作る。自機の前方だけ作り、後ろに流れたものは捨てる。
// 1チャンクの計算は数フレームに分けて行い、プレイ中に引っかからないようにする。
import * as THREE from 'three';
import { mulberry32, clamp, smoothstep } from '../util.js';
import { createNoise2D } from '../noise.js';

export const CHUNK = 300;
const AHEAD = 5400, BEHIND = 300;
const HALF_WIDTH = 1400;

/** 詳細度ごとの、1チャンクの行数（進行方向）と列の間隔の倍率 */
export const TERRAIN_DETAIL = {
  high: { rows: 41, spacing: 1 },
  medium: { rows: 29, spacing: 1.65 },
  low: { rows: 13, spacing: 0 },
};

/**
 * 横方向の頂点の位置（レール中心からの距離, m）。崖が立ち上がる 70〜680m の範囲を細かく、遠くを粗くする。
 */
export function terrainColumns(detail = 'high') {
  if (detail === 'low') {
    const xs = [];
    for (let i = 0; i <= 30; i++) {
      const u = -1 + (2 * i) / 30;
      xs.push(Math.sign(u) * Math.pow(Math.abs(u), 1.7) * HALF_WIDTH);
    }
    return xs;
  }
  const k = TERRAIN_DETAIL[detail].spacing;
  const half = [0];
  let x = 0;
  while (x < HALF_WIDTH - 1e-6) {
    const sp = (x < 70 ? 10 : x < 680 ? 5.5 : 5.5 + (x - 680) * 0.075) * k;
    x = Math.min(HALF_WIDTH, x + sp);
    half.push(x);
  }
  return [...half.slice(1).reverse().map((v) => -v), ...half];
}

/** タイルできる岩肌の濃淡（地形の色の掛け算と凹凸に使う） */
function rockTexture() {
  const s = 256;
  const rand = mulberry32(11);
  const n = createNoise2D(rand);
  const data = new Uint8Array(s * s * 4);
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const u = x / s, v = y / s;
      const a = Math.cos(u * Math.PI * 2), b = Math.sin(u * Math.PI * 2);
      const c = Math.cos(v * Math.PI * 2), d = Math.sin(v * Math.PI * 2);
      const big = n(a * 1.6 + c * 1.1, b * 1.6 + d * 1.1);
      const mid = n(a * 4 + d * 3.3, b * 4 + c * 3.3);
      // 割れ目: ノイズの0付近を細い溝にする
      const crack = 1 - Math.min(1, Math.abs(n(a * 7 + c * 5, b * 7 + d * 5)) * 6);
      const fine = n(a * 15 + c * 11, b * 15 + d * 11);
      // 地層: 斜面方向（u）にそって細かな縞
      const strata = Math.sin(u * Math.PI * 2 * 9 + big * 2.5) * 0.5 + 0.5;
      let val = 0.55 + big * 0.18 + mid * 0.13 + fine * 0.08 + strata * 0.12 - crack * 0.22;
      val = clamp(val, 0, 1) * 255;
      const i = (y * s + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = val;
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, s, s, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

const C = (hex) => new THREE.Color(hex);
const PALETTE = {
  sand: C('#cdbd8c'),
  wetSand: C('#8e8160'),
  shallow: C('#9a8b62'),
  grass: C('#5f7f37'),
  forest: C('#34502a'),
  rock: C('#6f675c'),
  darkRock: C('#4e4840'),
  snow: C('#f1f4f8'),
  canyonA: C('#a5704a'),
  canyonB: C('#c48f62'),
  canyonC: C('#8c5a3a'),
  canyonTop: C('#b59a6e'),
  canyonFloor: C('#6f5a45'),
  concrete: C('#6d727b'),
  concreteDark: C('#4f535b'),
  marking: C('#d9a43a'),
  granite: C('#7b8189'),
  graniteDark: C('#565b65'),
  asphalt: C('#23262d'),
  asphaltLight: C('#2e3139'),
  embank: C('#4a4d55'),
  basalt: C('#1f1b1a'),
  basaltWarm: C('#3b2923'),
  scoria: C('#5c2a1d'),
  ash: C('#4d4541'),
  sulfur: C('#8f7d3c'),
};

// 溶岩の照り返し（線形の RGB）
const LAVA_GLOW = [1.0, 0.3, 0.05];

/** glow: 頂点ごとの発光（rgb）と、都市の地面の印（a: 街灯と車線を描く） */
function terrainMaterial(anisotropy, glow = false) {
  const map = rockTexture();
  map.anisotropy = anisotropy;
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, map, bumpMap: map, bumpScale: 2.2 });
  mat.onBeforeCompile = (shader) => {
    // 2つの大きさで岩肌を重ね、同じ模様の繰り返しを目立たなくする
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', /* glsl */ `
      #ifdef USE_MAP
        float rock1 = texture2D(map, vMapUv).r;
        float rock2 = texture2D(map, vMapUv * 0.173 + vec2(0.37, 0.71)).r;
        diffuseColor.rgb *= mix(0.5, 1.12, rock1) * mix(0.78, 1.1, rock2);
      #endif
    `);
    if (!glow) return;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 glow;\nvarying vec4 vGlow;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = glow;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vGlow;')
      .replace('#include <emissivemap_fragment>', /* glsl */ `
        #include <emissivemap_fragment>
        totalEmissiveRadiance += vGlow.rgb;
        if (vGlow.a > 0.01) {
          // 都市の大通り: 歩道の街灯が 40m ごとに路面を照らし、車線の破線がうっすら光る
          vec2 st = vMapUv * 26.0;
          float ax = abs(st.x);
          float ls = mod(st.y, 40.0) - 20.0;
          float lx = ax - 66.0;
          float pool = exp(-(ls * ls + lx * lx) / 110.0);
          float lane = (1.0 - smoothstep(0.25, 0.55, abs(mod(ax, 18.0) - 9.0))) * step(ax, 50.0) * step(0.0, sin(st.y * 0.26));
          totalEmissiveRadiance += vGlow.a * (vec3(1.0, 0.6, 0.28) * pool * 0.8 + vec3(0.55, 0.55, 0.5) * lane * 0.14);
        }
      `);
  };
  mat.customProgramCacheKey = () => (glow ? 'rail-terrain-v3-glow' : 'rail-terrain-v2');
  return mat;
}

/** 遠くの地形の間引き: 自機からの距離（チャンクの手前の端まで）と、行・列を何本おきに使うか */
export const TERRAIN_LOD = [
  { until: 700, step: 1 },
  { until: 1800, step: 2 },
  { until: Infinity, step: 4 },
];

const pick = (n, step) => {
  const out = [];
  for (let i = 0; i < n - 1; i += step) out.push(i);
  out.push(n - 1);
  return out;
};

/**
 * 1チャンク分のインデックス。詳細度ごとの三角形を1本のバッファに並べ、ranges[詳細度] = { start, count } で描き分ける。
 * 間引いた詳細度でも、隣のチャンクと接する最初と最後の行は全部の列を使う（詳細度の違うチャンクの間にすき間ができない）。
 */
export function terrainIndex(rows, cols, steps = TERRAIN_LOD.map((l) => l.step)) {
  const all = pick(cols, 1);
  const out = [];
  const ranges = [];
  for (const step of steps) {
    const start = out.length;
    const rs = pick(rows, step);
    const coarse = pick(cols, step);
    for (let r = 0; r < rs.length - 1; r++) {
      const ra = rs[r], rb = rs[r + 1];
      const A = ra === 0 ? all : coarse;
      const B = rb === rows - 1 ? all : coarse;
      // 2本の行を左から順に三角形でつなぐ（列の数が違っても穴なく埋まる）
      let p = 0, q = 0;
      while (p < A.length - 1 || q < B.length - 1) {
        const advanceA = p < A.length - 1 && (q >= B.length - 1 || A[p + 1] <= B[q + 1]);
        if (advanceA) {
          out.push(ra * cols + A[p], ra * cols + A[p + 1], rb * cols + B[q]);
          p++;
        } else {
          out.push(ra * cols + A[p], rb * cols + B[q + 1], rb * cols + B[q]);
          q++;
        }
      }
    }
    ranges.push({ start, count: out.length - start });
  }
  return { index: Uint16Array.from(out), ranges };
}

/**
 * detail: 'high' | 'medium' | 'low'
 * 地形の高さはレール座標で決まっているので、ボス戦が長引いても地面が途切れない。
 */
export function createRailTerrain(terrain, rail, { detail = 'high', anisotropy = 4, glow = false } = {}) {
  const ROWS = TERRAIN_DETAIL[detail].rows;
  const us = terrainColumns(detail);
  const nc = us.length;
  const center = us.indexOf(0) >= 0 ? us.indexOf(0) : Math.floor(nc / 2);
  const nz = createNoise2D(mulberry32(5));
  const mat = terrainMaterial(anisotropy, glow);
  const group = new THREE.Group();
  const chunks = new Map();
  const frame = { pos: new THREE.Vector3(), fwd: new THREE.Vector3(), right: new THREE.Vector3(), up: new THREE.Vector3() };
  const tmp = new THREE.Color();
  const { index: indexTemplate, ranges: LOD_RANGES } = terrainIndex(ROWS, nc);

  function zoneAt(s) {
    const zs = terrain.zones;
    let i = 0;
    while (i + 1 < zs.length && zs[i + 1].from <= s) i++;
    return zs[i];
  }

  function colorFor(zone, s, x, h, slope) {
    const v = nz(s / 700, x / 700);
    const w = nz(s / 90, x / 90);
    if (zone.type === 'peaks') {
      // 雲の上に出た峰: 青みがかった岩と雪
      tmp.copy(PALETTE.granite).lerp(PALETTE.graniteDark, smoothstep(-0.3, 0.5, v + w * 0.3));
      tmp.lerp(PALETTE.darkRock, smoothstep(1.3, 2.4, slope) * 0.5);
      return tmp.lerp(PALETTE.snow, smoothstep(20, 150, h + v * 50) * (1 - smoothstep(0.8, 1.6, slope)));
    }
    if (zone.type === 'city') {
      if (h < 4.5) return tmp.copy(PALETTE.embank).multiplyScalar(0.8 + w * 0.08);
      return tmp.copy(Math.abs(x) < 58 ? PALETTE.asphalt : PALETTE.asphaltLight).multiplyScalar(0.92 + w * 0.08);
    }
    if (zone.type === 'magma' || zone.type === 'caldera') {
      // 黒い玄武岩。崖は赤茶の地層、ところどころ硫黄で黄ばむ
      if (h < 8) return tmp.copy(PALETTE.basalt).lerp(PALETTE.basaltWarm, smoothstep(-0.2, 0.5, w));
      const layer = Math.floor((h + v * 18 + w * 5) / 23) % 3;
      tmp.copy(layer === 0 ? PALETTE.basalt : layer === 1 ? PALETTE.scoria : PALETTE.ash);
      tmp.lerp(PALETTE.basaltWarm, smoothstep(0.4, 1.4, slope) * 0.3);
      return tmp.lerp(PALETTE.sulfur, smoothstep(0.55, 0.8, w + v * 0.3) * (1 - smoothstep(0.3, 0.9, slope)) * 0.45);
    }
    if (h < 0.5) return tmp.copy(PALETTE.shallow).lerp(PALETTE.sand, smoothstep(-40, 0, h));
    if (zone.type === 'canyon') {
      if (h < 8) return tmp.copy(PALETTE.canyonFloor).lerp(PALETTE.wetSand, 1 - smoothstep(0.5, 4, h));
      // 地層: 高さで3色の縞。ノイズで縞の高さを揺らす
      const layer = Math.floor((h + v * 14 + w * 4) / 17) % 3;
      tmp.copy(layer === 0 ? PALETTE.canyonA : layer === 1 ? PALETTE.canyonB : PALETTE.canyonC);
      tmp.lerp(PALETTE.rock, smoothstep(0.5, 1.6, slope) * 0.22);
      // 平らな上面は明るい砂岩
      return tmp.lerp(PALETTE.canyonTop, (1 - smoothstep(0.25, 0.6, slope)) * smoothstep(60, 140, h) * 0.7);
    }
    if (zone.type === 'base' && h < 12) {
      const stripe = Math.abs(x) < 3 && (Math.floor(s / 40) % 2 === 0);
      if (stripe) return tmp.copy(PALETTE.marking);
      return tmp.copy(Math.floor(s / 120 + 0.5 * Math.sign(x)) % 2 ? PALETTE.concrete : PALETTE.concreteDark).multiplyScalar(0.94 + w * 0.06);
    }
    if (h < 3) return tmp.copy(PALETTE.wetSand).lerp(PALETTE.sand, smoothstep(0.5, 3, h));
    if (h < 10 + v * 6) return tmp.copy(PALETTE.sand);
    tmp.copy(PALETTE.grass).lerp(PALETTE.forest, smoothstep(-0.25, 0.45, v + w * 0.25));
    tmp.lerp(PALETTE.rock, smoothstep(0.65, 1.2, slope));
    tmp.lerp(PALETTE.darkRock, smoothstep(1.2, 2.2, slope) * 0.5);
    return tmp.lerp(PALETTE.snow, smoothstep(430, 560, h + v * 60) * (1 - smoothstep(0.9, 1.4, slope)));
  }

  /** 1チャンクを作るジェネレーター。少しずつ進めて最後にメッシュを返す */
  function* build(index) {
    const s0 = index * CHUNK;
    const ds = CHUNK / (ROWS - 1);
    // 法線用に前後1行ずつ余分に高さを取る
    const H = new Float32Array((ROWS + 2) * nc);
    for (let j = 0; j < ROWS + 2; j++) {
      const s = s0 + (j - 1) * ds;
      for (let i = 0; i < nc; i++) H[j * nc + i] = terrain.heightAt(s, us[i]);
      if (j % 2 === 1) yield;
    }
    const n = ROWS * nc;
    const pos = new Float32Array(n * 3);
    const nrm = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    const uv = new Float32Array(n * 2);
    const glw = glow ? new Float32Array(n * 4) : null;
    const arc = new Float32Array(nc);
    const N = new THREE.Vector3();
    for (let j = 0; j < ROWS; j++) {
      const s = s0 + j * ds;
      rail.frame(s, frame);
      const zone = zoneAt(s);
      const row = (j + 1) * nc;
      // テクスチャ座標: 断面にそった長さ（崖でも模様が縦に伸びない）
      arc[center] = 0;
      for (let i = center + 1; i < nc; i++) arc[i] = arc[i - 1] + Math.hypot(us[i] - us[i - 1], H[row + i] - H[row + i - 1]);
      for (let i = center - 1; i >= 0; i--) arc[i] = arc[i + 1] - Math.hypot(us[i + 1] - us[i], H[row + i + 1] - H[row + i]);
      for (let i = 0; i < nc; i++) {
        const k = j * nc + i;
        const x = us[i];
        const h = H[row + i];
        const i0 = Math.max(0, i - 1), i1 = Math.min(nc - 1, i + 1);
        const dhdx = (H[row + i1] - H[row + i0]) / (us[i1] - us[i0]);
        const dhds = (H[row + nc + i] - H[row - nc + i]) / (2 * ds);
        N.copy(frame.up).addScaledVector(frame.right, -dhdx).addScaledVector(frame.fwd, -dhds).normalize();
        pos[k * 3] = frame.pos.x + frame.right.x * x;
        pos[k * 3 + 1] = h;
        pos[k * 3 + 2] = frame.pos.z + frame.right.z * x;
        nrm[k * 3] = N.x; nrm[k * 3 + 1] = N.y; nrm[k * 3 + 2] = N.z;
        const c = colorFor(zone, s, x, h, Math.hypot(dhdx, dhds));
        // くぼみは暗く、尾根は少し明るく（簡易的な陰影）
        const around = (H[row + i0] + H[row + i1] + H[row - nc + i] + H[row + nc + i]) * 0.25;
        const cav = clamp((around - h) / 5, -1, 1);
        const shade = 1 - Math.max(0, cav) * 0.28 + Math.max(0, -cav) * 0.07;
        col[k * 3] = c.r * shade; col[k * 3 + 1] = c.g * shade; col[k * 3 + 2] = c.b * shade;
        uv[k * 2] = arc[i] / 26;
        uv[k * 2 + 1] = s / 26;
        if (glw) {
          if (zone.type === 'magma' || zone.type === 'caldera') {
            // 溶岩に接する岩のふちが赤く焼ける
            const e = h > -1 ? (1 - smoothstep(0.3, 3.5, h)) * 1.2 : 0;
            glw[k * 4] = LAVA_GLOW[0] * e; glw[k * 4 + 1] = LAVA_GLOW[1] * e; glw[k * 4 + 2] = LAVA_GLOW[2] * e;
          } else if (zone.type === 'city' && h > 4.5 && Math.abs(x) < 100) {
            glw[k * 4 + 3] = 1;
          }
        }
      }
      if (j % 4 === 3) yield;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    if (glw) geo.setAttribute('glow', new THREE.BufferAttribute(glw, 4));
    geo.setIndex(new THREE.BufferAttribute(indexTemplate.slice(), 1));
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.matrixAutoUpdate = false;
    mesh.userData.lod = -1;
    return mesh;
  }

  let job = null;

  function setLod(mesh, dist) {
    let lod = 0;
    while (lod < TERRAIN_LOD.length - 1 && dist >= TERRAIN_LOD[lod].until) lod++;
    if (mesh.userData.lod === lod) return;
    mesh.userData.lod = lod;
    mesh.geometry.setDrawRange(LOD_RANGES[lod].start, LOD_RANGES[lod].count);
  }

  /** 自機の位置に合わせてチャンクを作る・捨てる。1回に使う時間は budgetMs まで */
  function update(s, budgetMs = 2) {
    const first = Math.floor((s - BEHIND) / CHUNK);
    const last = Math.floor((s + AHEAD) / CHUNK);
    for (const [i, m] of chunks) {
      if (i < first || i > last) {
        group.remove(m);
        m.geometry.dispose();
        chunks.delete(i);
      }
    }
    if (job && (job.index < first || job.index > last)) job = null;
    // 距離に応じて三角形の密度を切り替える（遠くの細かすぎる三角形は描画の負担が大きく、見た目はほとんど変わらない）
    for (const [i, m] of chunks) setLod(m, i * CHUNK - s);
    const t0 = performance.now();
    for (;;) {
      if (!job) {
        let next = null;
        for (let i = first; i <= last; i++) {
          if (!chunks.has(i)) { next = i; break; }
        }
        if (next === null) break;
        job = { index: next, it: build(next) };
      }
      const r = job.it.next();
      if (r.done) {
        setLod(r.value, job.index * CHUNK - s);
        chunks.set(job.index, r.value);
        group.add(r.value);
        job = null;
      }
      if (performance.now() - t0 >= budgetMs) break;
    }
  }

  function clear() {
    for (const m of chunks.values()) {
      group.remove(m);
      m.geometry.dispose();
    }
    chunks.clear();
    job = null;
  }

  return { group, update, clear, get chunkCount() { return chunks.size; } };
}
