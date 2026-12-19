// 描画環境: 空・太陽・霧・地形・海・雲（すべてプロシージャル生成）
import * as THREE from 'three';
import { mulberry32, clamp } from '../util.js';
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

export function setDaylight({ scene, lights, sky, clouds, sea }, dusk) {
  const u = sky.material.uniforms;
  if (sea) {
    sea.material.uniforms.deep.value.set(dusk ? '#1b2547' : '#0b3a5e');
    // 夕方は空の橙が強いので、映り込みを控えめにして水面を締める
    sea.material.uniforms.skyReflect.value = dusk ? 0.45 : 1;
  }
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
  if (lights.fill) lights.fill.color.set(dusk ? '#c7a6d8' : '#dfe9ff');
}

export function createLights(scene) {
  const hemi = new THREE.HemisphereLight('#cfe3ff', '#5b5a48', 1.25);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#fff3dd', 2.6);
  sun.position.copy(SUN_DIR).multiplyScalar(1000);
  scene.add(sun);
  scene.add(sun.target);
  // 後ろ上からの補助光（太陽が正面にあっても敵や障害物が真っ黒にならないように）
  const fill = new THREE.DirectionalLight('#dfe9ff', 1.1);
  fill.position.set(250, 600, 900);
  scene.add(fill);
  scene.add(fill.target);
  return { hemi, sun, fill };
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

/**
 * 海面: 3つの大きさの波を重ね、見る角度で空の映り込みと水の色を混ぜる。
 * 遠くでは波を弱めて、細かい波のちらつき（白いノイズ）を抑える。
 */
export function createSea(anisotropy = 4, sky = null) {
  const geo = new THREE.PlaneGeometry(240000, 240000, 1, 1);
  geo.rotateX(-Math.PI / 2);
  const normalMap = waveNormalTexture();
  normalMap.anisotropy = anisotropy;
  normalMap.generateMipmaps = true;
  normalMap.minFilter = THREE.LinearMipmapLinearFilter;
  const su = sky ? sky.material.uniforms : null;
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      normalMap: { value: normalMap },
      time: { value: 0 },
      sunDir: su ? su.sunDir : { value: SUN_DIR.clone() },
      sunColor: su ? su.sunColor : { value: new THREE.Color('#fff1d6') },
      zenith: su ? su.zenith : { value: new THREE.Color('#074caa') },
      horizon: su ? su.horizon : { value: new THREE.Color('#a8deff') },
      deep: { value: new THREE.Color('#0b3a5e') },
      skyReflect: { value: 1 },
    },
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      varying vec3 vWorld;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D normalMap;
      uniform float time;
      uniform vec3 sunDir, sunColor, zenith, horizon, deep;
      uniform float skyReflect;
      varying vec3 vWorld;
      #include <fog_pars_fragment>
      vec2 slopeAt(vec2 uv) {
        return texture2D(normalMap, uv).xy * 2.0 - 1.0;
      }
      void main() {
        vec3 toEye = cameraPosition - vWorld;
        float dist = length(toEye);
        vec3 V = toEye / dist;
        vec2 p = vWorld.xz;
        vec2 slope = slopeAt(p / 610.0 + vec2(time * 0.0030, -time * 0.0042)) * 0.2
                   + slopeAt(p / 150.0 + vec2(time * 0.0105, time * 0.0060)) * 0.16
                   + slopeAt(p / 43.0 + vec2(-time * 0.0190, time * 0.0120)) * 0.1;
        // 遠くでは細かい波を弱める（ちらつき防止）
        float fade = 1.0 - smoothstep(150.0, 1800.0, dist);
        slope *= 0.22 + 0.78 * fade;
        vec3 N = normalize(vec3(slope.x, 1.0, slope.y));
        // 映り込みの強さはほぼ平らな水面として決める（波ごとに白黒が反転してざらつくのを防ぐ）
        float cosT = clamp(V.y + (slope.x * V.x + slope.y * V.z) * 0.15, 0.0, 1.0);
        float fres = (0.03 + 0.5 * pow(1.0 - cosT, 5.0)) * skyReflect;
        vec3 R = reflect(-V, N);
        // 空の映り込みは波を弱めた法線で（夕方の橙と紫が細かく入り混じってざらつかないように）
        vec3 Rs = reflect(-V, normalize(vec3(slope.x * 0.45, 1.0, slope.y * 0.45)));
        vec3 sky = mix(horizon * 0.85, zenith, smoothstep(-0.02, 0.4, Rs.y));
        // 水の色: 波の斜面で少し明るさを変える
        float crest = clamp((1.0 - N.y) * 40.0, 0.0, 1.0);
        vec3 water = deep * (0.9 + 0.5 * crest) + vec3(0.0, 0.025, 0.03) * crest;
        vec3 col = mix(water, sky * 0.8, fres);
        // 太陽のきらめき（鋭い芯と柔らかい広がり）
        float rs = max(dot(R, sunDir), 0.0);
        col += sunColor * (pow(rs, 900.0) * 9.0 + pow(rs, 140.0) * 0.18) * (0.35 + 0.65 * fade);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
    fog: true,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = -1;
  mesh.update = (t) => {
    mat.uniforms.time.value = t;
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

/**
 * 雲。place(rand) で雲のかたまりの中心 { x, y, z, spread, size } を決める（省略時は広い範囲の高い雲）。
 */
export function createClouds({ count = 520, seed = 9, fogNear = 6000, fogFar = 26000, place = null } = {}) {
  const rand = mulberry32(seed);
  const base = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = base.index;
  geo.setAttribute('position', base.attributes.position);
  geo.setAttribute('uv', base.attributes.uv);
  const offs = [], scales = [], shades = [];
  let placed = 0;
  while (placed < count) {
    const c = place ? place(rand) : {
      x: (rand() - 0.5) * 34000, z: (rand() - 0.5) * 34000, y: 1700 + rand() * 2300, spread: 500 + rand() * 900, size: 1,
    };
    const puffs = 6 + Math.floor(rand() * 12);
    const spread = c.spread;
    const size = c.size ?? 1;
    for (let i = 0; i < puffs && placed < count; i++, placed++) {
      const dx = (rand() - 0.5) * spread * 2, dz = (rand() - 0.5) * spread;
      const dy = (rand() - 0.3) * 430 * size;
      offs.push(c.x + dx, c.y + dy, c.z + dz);
      scales.push((620 + rand() * 780) * size);
      shades.push(clamp(0.78 + (dy / size + 60) / 400, 0.72, 1.05));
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
