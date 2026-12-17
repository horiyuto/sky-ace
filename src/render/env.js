// 描画環境: 空・太陽・霧・地形・海・雲（すべてプロシージャル生成）
import * as THREE from 'three';
import { mulberry32, clamp, smoothstep } from '../util.js';
import { createNoise2D, fbm } from '../noise.js';

export const SUN_DIR = new THREE.Vector3(-0.45, 0.36, -0.82).normalize();
export const FOG_COLOR = new THREE.Color('#a9c3d9');
const DUSK_DIR = new THREE.Vector3(1, 0.14, -0.24).normalize();

function canvasTexture(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  draw(ctx, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function cirrusTexture() {
  const noise = createNoise2D(mulberry32(29));
  const size = 256;
  const data = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const a = x * 2 * Math.PI / size, b = y * 2 * Math.PI / size;
      const v = fbm(noise, 3 * Math.sin(a) + 5 * Math.cos(b), 4 * Math.cos(a) + 6 * Math.sin(b), 5);
      data[y * size + x] = clamp(0.5 + v, 0, 1) * 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RedFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export function createSky() {
  const geo = new THREE.SphereGeometry(1, 32, 16);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      sunDir: { value: SUN_DIR.clone() },
      zenith: { value: new THREE.Color() },
      horizon: { value: new THREE.Color() },
      haze: { value: new THREE.Color() },
      sunColor: { value: new THREE.Color() },
      cirrus: { value: cirrusTexture() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        // 回転成分だけを使い、常にカメラ中心の球として描く
        vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
        gl_Position = vec4(p.xy, p.w * 0.9999, p.w);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 sunDir, zenith, horizon, haze, sunColor;
      uniform sampler2D cirrus;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        vec3 col = mix(zenith, horizon, exp(-5.2 * max(0.0, h)));
        vec2 uv = d.xz / max(0.045, h) * vec2(0.065, 0.12);
        float veil = texture2D(cirrus, uv).r * 0.7 + texture2D(cirrus, uv * 2.7).r * 0.3;
        col = mix(col, sunColor, smoothstep(0.53, 0.86, veil) * smoothstep(0.04, 0.22, h) * 0.42);
        col = mix(haze, col, smoothstep(-0.03, 0.05, h));
        float s = max(dot(d, sunDir), 0.0);
        col += sunColor * (smoothstep(0.99972, 0.9998, s) * 7.0 + pow(s, 500.0) * 0.85 + pow(s, 18.0) * 0.24);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.scale.setScalar(10);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return mesh;
}

export function setDaylight({ scene, lights, sky, clouds }, dusk) {
  const u = sky.material.uniforms;
  u.sunDir.value.copy(dusk ? DUSK_DIR : SUN_DIR);
  u.zenith.value.set(dusk ? '#282452' : '#074caa');
  u.horizon.value.set(dusk ? '#ff9562' : '#a8deff');
  u.sunColor.value.set(dusk ? '#ffb574' : '#fff1d6');
  scene.fog.color.set(dusk ? '#ca888a' : FOG_COLOR);
  u.haze.value.copy(scene.fog.color);
  clouds.material.uniforms.fogColor.value.copy(scene.fog.color);
  clouds.material.uniforms.tint.value.set(dusk ? '#ffa881' : '#ffffff');
  lights.sun.position.copy(u.sunDir.value).multiplyScalar(1000);
  lights.sun.color.set(dusk ? '#ffab6e' : '#fff3dd');
  lights.hemi.color.set(dusk ? '#a69edb' : '#cfe3ff');
}

export function createLights(scene) {
  const hemi = new THREE.HemisphereLight('#cfe3ff', '#5b5a48', 1.25);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#fff3dd', 2.6);
  sun.position.copy(SUN_DIR).multiplyScalar(1000);
  scene.add(sun);
  scene.add(sun.target);
  return { hemi, sun };
}

function detailTexture() {
  const rand = mulberry32(11);
  const tex = canvasTexture(256, (ctx, s) => {
    const img = ctx.createImageData(s, s);
    const n = createNoise2D(rand);
    for (let y = 0; y < s; y++) {
      for (let x = 0; x < s; x++) {
        // タイル可能にするため周期的にサンプル
        const u = x / s, v = y / s;
        const a = Math.cos(u * Math.PI * 2), b = Math.sin(u * Math.PI * 2);
        const c = Math.cos(v * Math.PI * 2), d = Math.sin(v * Math.PI * 2);
        let val = n(a * 2 + c * 1.3, b * 2 + d * 1.3) * 0.5 + n(a * 6 + d * 5, b * 6 + c * 5) * 0.3 + (rand() - 0.5) * 0.25;
        val = 0.86 + val * 0.22;
        const i = (y * s + x) * 4;
        const g = clamp(val, 0, 1) * 255;
        img.data[i] = g; img.data[i + 1] = g; img.data[i + 2] = g; img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  });
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

const C = (hex) => new THREE.Color(hex);
const PALETTE = {
  sand: C('#cdbd8c'),
  shallow: C('#9a8b62'),
  grass: C('#5f7f37'),
  forest: C('#34502a'),
  dry: C('#8a8450'),
  rock: C('#6f675c'),
  highRock: C('#857f78'),
  snow: C('#f1f4f8'),
};

export function createTerrainMesh(terrain, anisotropy = 4) {
  const { segments, cell, heights, size } = terrain;
  const n = segments + 1;
  const half = size / 2;
  const pos = new Float32Array(n * n * 3);
  const uv = new Float32Array(n * n * 2);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      pos[k * 3] = -half + i * cell;
      pos[k * 3 + 1] = heights[k];
      pos[k * 3 + 2] = -half + j * cell;
      uv[k * 2] = i * 0.5;
      uv[k * 2 + 1] = j * 0.5;
    }
  }
  // heightAt と同じ三角形分割: (a,c,b) と (b,c,d)
  const idx = new Uint32Array(segments * segments * 6);
  let t = 0;
  for (let j = 0; j < segments; j++) {
    for (let i = 0; i < segments; i++) {
      const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
      idx[t++] = a; idx[t++] = c; idx[t++] = b;
      idx[t++] = b; idx[t++] = c; idx[t++] = d;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();

  const nrm = geo.attributes.normal.array;
  const col = new Float32Array(n * n * 3);
  const rand = mulberry32(5);
  const nz = createNoise2D(rand);
  const tmp = new THREE.Color();
  for (let k = 0; k < n * n; k++) {
    const h = heights[k];
    const x = pos[k * 3], z = pos[k * 3 + 2];
    const up = nrm[k * 3 + 1];
    const v = nz(x / 1800, z / 1800);
    if (h < 0) {
      tmp.copy(PALETTE.shallow).lerp(PALETTE.sand, smoothstep(-60, 0, h));
    } else if (h < 22 + v * 10) {
      tmp.copy(PALETTE.sand);
    } else {
      tmp.copy(PALETTE.grass).lerp(PALETTE.forest, smoothstep(-0.25, 0.45, v));
      tmp.lerp(PALETTE.dry, smoothstep(0.35, 0.8, nz(x / 900 + 40, z / 900)) * 0.6);
      tmp.lerp(PALETTE.rock, smoothstep(0.9, 0.72, up));
      tmp.lerp(PALETTE.highRock, smoothstep(950, 1400, h + v * 150));
      const snow = smoothstep(1500, 1700, h + v * 180) * smoothstep(0.62, 0.8, up);
      tmp.lerp(PALETTE.snow, snow);
    }
    col[k * 3] = tmp.r; col[k * 3 + 1] = tmp.g; col[k * 3 + 2] = tmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeBoundingSphere();

  const map = detailTexture();
  map.anisotropy = anisotropy;
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, map });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.matrixAutoUpdate = false;
  return mesh;
}

function waveNormalTexture() {
  const s = 256;
  const rand = mulberry32(21);
  const n = createNoise2D(rand);
  const hgt = new Float32Array(s * s);
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const u = x / s, v = y / s;
      const a = Math.cos(u * Math.PI * 2), b = Math.sin(u * Math.PI * 2);
      const c = Math.cos(v * Math.PI * 2), d = Math.sin(v * Math.PI * 2);
      hgt[y * s + x] = n(a * 3 + c, b * 3 + d) * 0.6 + n(a * 8 + d * 4, b * 8 + c * 4) * 0.3 + n(a * 16 + c * 9, b * 16 + d * 9) * 0.1;
    }
  }
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(s, s);
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const hx = hgt[y * s + ((x + 1) % s)] - hgt[y * s + ((x - 1 + s) % s)];
      const hy = hgt[((y + 1) % s) * s + x] - hgt[((y - 1 + s) % s) * s + x];
      const nx = -hx * 3, ny = -hy * 3, nz2 = 1;
      const l = Math.hypot(nx, ny, nz2);
      const i = (y * s + x) * 4;
      img.data[i] = ((nx / l) * 0.5 + 0.5) * 255;
      img.data[i + 1] = ((ny / l) * 0.5 + 0.5) * 255;
      img.data[i + 2] = ((nz2 / l) * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

export function createSea(anisotropy = 4) {
  const geo = new THREE.PlaneGeometry(240000, 240000, 1, 1);
  geo.rotateX(-Math.PI / 2);
  const normalMap = waveNormalTexture();
  normalMap.repeat.set(1600, 1600);
  normalMap.anisotropy = anisotropy;
  const mat = new THREE.MeshPhongMaterial({
    color: '#16466b',
    specular: '#d8e6f2',
    shininess: 120,
    normalMap,
    normalScale: new THREE.Vector2(0.45, 0.45),
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = -1;
  mesh.update = (t) => {
    normalMap.offset.set(t * 0.012, t * 0.007);
  };
  return mesh;
}

function cloudTexture() {
  const rand = mulberry32(3);
  return canvasTexture(128, (ctx, s) => {
    ctx.clearRect(0, 0, s, s);
    for (let i = 0; i < 42; i++) {
      const r = s * (0.055 + rand() * 0.14);
      const a = rand() * Math.PI * 2;
      const d = rand() * s * 0.29;
      const x = s / 2 + Math.cos(a) * d, y = s / 2 + Math.sin(a) * d * 0.8;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(255,255,255,0.85)');
      g.addColorStop(0.65, 'rgba(255,255,255,0.55)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, s, s);
    }
  });
}

export function createClouds({ count = 520, seed = 9, fogNear = 6000, fogFar = 26000 } = {}) {
  const rand = mulberry32(seed);
  const base = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = base.index;
  geo.setAttribute('position', base.attributes.position);
  geo.setAttribute('uv', base.attributes.uv);
  const offs = [], scales = [], shades = [];
  let placed = 0;
  while (placed < count) {
    const cx = (rand() - 0.5) * 34000, cz = (rand() - 0.5) * 34000;
    const cy = 1700 + rand() * 2300;
    const puffs = 6 + Math.floor(rand() * 12);
    const spread = 500 + rand() * 900;
    for (let i = 0; i < puffs && placed < count; i++, placed++) {
      const dx = (rand() - 0.5) * spread * 2, dz = (rand() - 0.5) * spread;
      const dy = (rand() - 0.3) * 430;
      offs.push(cx + dx, cy + dy, cz + dz);
      scales.push(620 + rand() * 780);
      shades.push(clamp(0.78 + (dy + 60) / 400, 0.72, 1.05));
    }
  }
  geo.setAttribute('offset', new THREE.InstancedBufferAttribute(new Float32Array(offs), 3));
  geo.setAttribute('scale', new THREE.InstancedBufferAttribute(new Float32Array(scales), 1));
  geo.setAttribute('shade', new THREE.InstancedBufferAttribute(new Float32Array(shades), 1));
  geo.instanceCount = placed;
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      map: { value: cloudTexture() },
      fogColor: { value: FOG_COLOR.clone() },
      fogNear: { value: fogNear },
      fogFar: { value: fogFar },
      tint: { value: new THREE.Color() },
    },
    vertexShader: /* glsl */ `
      attribute vec3 offset;
      attribute float scale;
      attribute float shade;
      varying vec2 vUv;
      varying float vFog;
      varying float vShade;
      varying float vNear;
      uniform float fogNear, fogFar;
      void main() {
        vec4 mv = modelViewMatrix * vec4(offset, 1.0);
        mv.xy += position.xy * scale;
        gl_Position = projectionMatrix * mv;
        vUv = uv;
        float d = -mv.z;
        vFog = smoothstep(fogNear, fogFar, d);
        vNear = smoothstep(scale * 0.65, scale * 2.3, d);
        vShade = shade;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D map;
      uniform vec3 fogColor, tint;
      varying vec2 vUv;
      varying float vFog;
      varying float vShade;
      varying float vNear;
      void main() {
        vec4 t = texture2D(map, vUv);
        vec3 c = mix(vec3(0.16, 0.25, 0.42), tint * 1.65, smoothstep(0.32, 0.82, vUv.y + (vShade - 0.9) * 0.5));
        c = mix(c, fogColor, vFog * 0.85);
        float a = t.a * vNear * (1.0 - vFog * 0.6);
        if (a < 0.01) discard;
        gl_FragColor = vec4(c, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    fog: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  return mesh;
}

export function puffTexture() {
  return canvasTexture(64, (ctx, s) => {
    const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.55)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
  });
}
