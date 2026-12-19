// 描画環境: 空・太陽・霧・地形・海・雲（すべてプロシージャル生成）
import * as THREE from 'three';
import { mulberry32, clamp } from '../util.js';
import { createNoise2D, fbm } from '../noise.js';

export const SUN_DIR = new THREE.Vector3(-0.45, 0.36, -0.82).normalize();
export const FOG_COLOR = new THREE.Color('#a9c3d9');
const DUSK_DIR = new THREE.Vector3(1, 0.14, -0.24).normalize();
const dir = (x, y, z) => new THREE.Vector3(x, y, z).normalize();

/**
 * 空と光の設定。sun は太陽（夜は月）、fog は霧、cloud は雲の色（null で雲なし）、
 * floor は足もとの面（雲海の明るい色と影の色）、below は映り込み用の下半分の色。
 */
const SKY_DEFAULTS = {
  sunDir: SUN_DIR, zenith: '#074caa', horizon: '#a8deff', sun: '#fff1d6', fog: '#a9c3d9', fogNear: 800, fogFar: 5300,
  cloud: '#ffffff', cloudShade: [0.16, 0.25, 0.42], light: '#fff3dd', lightI: 2.6, hemi: '#cfe3ff', ground: '#5b5a48', hemiI: 1.25,
  fill: '#dfe9ff', fillI: 1.1, deep: '#0b3a5e', reflect: 1, below: '#16466a', veil: 0.42, disc: 0.99972, glow: 1, exposure: 1.05,
  stars: 0, starCut: 0, nebulaA: '#000000', nebulaB: '#000000', planet: null, floorLit: '#ffffff', floorShade: '#8a94b8', embers: false,
};
export const SKIES = {
  day: { ...SKY_DEFAULTS },
  dusk: {
    ...SKY_DEFAULTS, sunDir: DUSK_DIR, zenith: '#282452', horizon: '#ff9562', sun: '#ffb574', fog: '#ca888a', fogNear: 600, fogFar: 4700,
    cloud: '#ffa881', light: '#ffab6e', hemi: '#a69edb', fill: '#c7a6d8', deep: '#1b2547', reflect: 0.45, below: '#2a2c48',
  },
  // 夜明けの雲海: 低い朝日、桃色の地平線
  dawn: {
    ...SKY_DEFAULTS, sunDir: dir(0.62, 0.1, -0.78), zenith: '#2c5aa6', horizon: '#ffcfa6', sun: '#ffe2bc', fog: '#d4b7b8', fogNear: 900, fogFar: 6200,
    cloud: '#ffe2d0', cloudShade: [0.3, 0.27, 0.42], light: '#ffd6ae', lightI: 2.4, hemi: '#c4cdf2', ground: '#a49ab8', fill: '#e2d2ee',
    below: '#b0aed0', veil: 0.5, floorLit: '#fff0e4', floorShade: '#8d90c6',
  },
  // 夜の都市: 月明かりと星
  night: {
    ...SKY_DEFAULTS, sunDir: dir(-0.32, 0.42, -0.85), zenith: '#02040c', horizon: '#1a2442', sun: '#d4e0ff', fog: '#0c1222', fogNear: 450, fogFar: 4100,
    cloud: '#56658c', cloudShade: [0.012, 0.016, 0.035], light: '#a6b8ec', lightI: 0.95, hemi: '#3d4c7c', ground: '#1a1a24', hemiI: 0.75,
    fill: '#6a7ab0', fillI: 0.65, deep: '#02050c', reflect: 0.55, below: '#05070e', veil: 0.06, disc: 0.99955, glow: 0.3, exposure: 1.15,
    stars: 0.85,
  },
  // 火山: 赤黒い空と灰
  volcano: {
    ...SKY_DEFAULTS, sunDir: dir(0.3, 0.16, -0.94), zenith: '#1c0b0c', horizon: '#a33d1f', sun: '#ff8c44', fog: '#45201a', fogNear: 400, fogFar: 3900,
    cloud: '#6e3426', cloudShade: [0.035, 0.012, 0.01], light: '#ffa478', lightI: 1.7, hemi: '#8c524a', ground: '#3c1208', hemiI: 0.95,
    fill: '#b2645a', fillI: 0.85, below: '#200a06', veil: 0.22, disc: 0.99988, glow: 0.7, exposure: 1.1, embers: true,
  },
  // 宇宙: 黒い空、星、星雲、惑星
  space: {
    ...SKY_DEFAULTS, sunDir: dir(-0.5, 0.28, -0.82), zenith: '#000004', horizon: '#05040e', sun: '#ffffff', fog: '#020208', fogNear: 2600, fogFar: 12500,
    cloud: null, light: '#ffffff', lightI: 2.8, hemi: '#4c5684', ground: '#1c1630', hemiI: 0.65, fill: '#8e7ed6', fillI: 0.95,
    below: '#03030a', veil: 0, disc: 0.99985, glow: 1.3, exposure: 1.1, stars: 1, starCut: -2,
    nebulaA: '#3c1760', nebulaB: '#0b3150', planet: { dir: dir(0.42, 0.16, -0.89), radius: 0.2, color: '#c98a64', band: '#7d4a3a', rim: '#7fb6ff' },
  },
};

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
      veil: { value: 0.42 },
      disc: { value: 0.99972 },
      glow: { value: 1 },
      nebulaA: { value: new THREE.Color(0, 0, 0) },
      nebulaB: { value: new THREE.Color(0, 0, 0) },
      planet: { value: new THREE.Vector4(0, 0, -1, 0) },
      planetColor: { value: new THREE.Color() },
      planetBand: { value: new THREE.Color() },
      planetRim: { value: new THREE.Color() },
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
      uniform vec3 sunDir, zenith, horizon, haze, sunColor, nebulaA, nebulaB, planetColor, planetBand, planetRim;
      uniform sampler2D cirrus;
      uniform float veil, disc, glow;
      uniform vec4 planet;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        vec3 col = mix(zenith, horizon, exp(-5.2 * max(0.0, h)));
        if (veil > 0.0) {
          vec2 uv = d.xz / max(0.045, h) * vec2(0.065, 0.12);
          float v = texture2D(cirrus, uv).r * 0.7 + texture2D(cirrus, uv * 2.7).r * 0.3;
          col = mix(col, sunColor, smoothstep(0.53, 0.86, v) * smoothstep(0.04, 0.22, h) * veil);
        }
        // 星雲（宇宙）: 方向をそのまま平面に写して色のもやを重ねる（継ぎ目が出ない）
        if (nebulaA.r + nebulaA.g + nebulaA.b > 0.0) {
          vec2 q = d.xy * 0.55 + d.zx * 0.32;
          float n1 = texture2D(cirrus, q).r;
          float n2 = texture2D(cirrus, q * 1.7 + 0.41).r;
          col += nebulaA * smoothstep(0.42, 0.95, n1) * 1.6 + nebulaB * smoothstep(0.5, 0.95, n2) * 1.4;
        }
        col = mix(haze, col, smoothstep(-0.03, 0.05, h));
        // 惑星（宇宙）: 方向 planet.xyz、見かけの半径 planet.w の球を、太陽の向きで照らす
        if (planet.w > 0.0) {
          vec3 C = planet.xyz;
          float r = sin(planet.w);
          float b = dot(d, C);
          float k = b * b - (1.0 - r * r);
          float edge = smoothstep(-0.0004, 0.0004, k);
          if (k > -0.0004 && b > 0.0) {
            vec3 hit = d * (b - sqrt(max(k, 0.0)));
            vec3 N = normalize(hit - C);
            float lit = smoothstep(-0.15, 0.6, dot(N, sunDir));
            float bands = texture2D(cirrus, vec2(N.y * 1.4 + N.x * 0.2, N.x * 0.15)).r;
            vec3 surf = mix(planetBand, planetColor, smoothstep(0.35, 0.7, bands));
            float rim = pow(1.0 - max(dot(N, -d), 0.0), 3.0);
            vec3 pc = surf * (0.04 + lit) + planetRim * rim * (0.25 + lit);
            col = mix(col, pc, edge);
          }
          float halo = smoothstep(r * 1.25, r, length(d - C * b)) * step(0.0, b) * (1.0 - edge);
          col += planetRim * halo * 0.25;
        }
        float s = max(dot(d, sunDir), 0.0);
        col += sunColor * (smoothstep(disc, disc + 0.00008, s) * 7.0 + (pow(s, 500.0) * 0.85 + pow(s, 18.0) * 0.24) * glow);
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

/** 空・霧・光・海・雲を、ステージの空の設定（SKIES の名前）に合わせる */
export function setSky(view, name) {
  const k = SKIES[name] || SKIES.day;
  const { scene, lights, sky, clouds, floor, stars, embers } = view;
  const u = sky.material.uniforms;
  u.sunDir.value.copy(k.sunDir);
  u.zenith.value.set(k.zenith);
  u.horizon.value.set(k.horizon);
  u.sunColor.value.set(k.sun);
  u.veil.value = k.veil;
  u.disc.value = k.disc;
  u.glow.value = k.glow;
  u.nebulaA.value.set(k.nebulaA);
  u.nebulaB.value.set(k.nebulaB);
  if (k.planet) {
    u.planet.value.set(k.planet.dir.x, k.planet.dir.y, k.planet.dir.z, k.planet.radius);
    u.planetColor.value.set(k.planet.color);
    u.planetBand.value.set(k.planet.band);
    u.planetRim.value.set(k.planet.rim);
  } else {
    u.planet.value.w = 0;
  }
  scene.fog.color.set(k.fog);
  scene.fog.near = k.fogNear;
  scene.fog.far = k.fogFar;
  u.haze.value.copy(scene.fog.color);
  if (clouds) {
    clouds.visible = !!k.cloud;
    clouds.material.uniforms.fogColor.value.copy(scene.fog.color);
    clouds.material.uniforms.tint.value.set(k.cloud || '#ffffff');
    clouds.material.uniforms.shadow.value.setRGB(...k.cloudShade);
  }
  if (floor) floor.setColors(k);
  if (stars) {
    stars.visible = k.stars > 0;
    stars.material.uniforms.amount.value = k.stars;
    stars.material.uniforms.cut.value = k.starCut;
  }
  if (embers) embers.visible = k.embers;
  lights.sun.position.copy(k.sunDir).multiplyScalar(1000);
  lights.sun.color.set(k.light);
  lights.sun.intensity = k.lightI;
  lights.hemi.color.set(k.hemi);
  lights.hemi.groundColor.set(k.ground);
  lights.hemi.intensity = k.hemiI;
  if (lights.fill) {
    lights.fill.color.set(k.fill);
    lights.fill.intensity = k.fillI;
  }
  view.renderer.toneMappingExposure = k.exposure;
  return k;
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
function seaMaterial(anisotropy, sky, time) {
  const normalMap = waveNormalTexture();
  normalMap.anisotropy = anisotropy;
  normalMap.generateMipmaps = true;
  normalMap.minFilter = THREE.LinearMipmapLinearFilter;
  const su = sky ? sky.material.uniforms : null;
  return new THREE.ShaderMaterial({
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      normalMap: { value: normalMap },
      time,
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
}

let floorTex = null;
/** 雲海・溶岩の模様: B = もこもこした高さ（ノイズの絶対値の和）、RG = その傾き */
function floorTexture() {
  if (floorTex) return floorTex;
  const s = 256;
  const n = createNoise2D(mulberry32(41));
  const hgt = new Float32Array(s * s);
  let lo = Infinity, hi = -Infinity;
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const u = (x / s) * Math.PI * 2, v = (y / s) * Math.PI * 2;
      const a = Math.cos(u), b = Math.sin(u), c = Math.cos(v), d = Math.sin(v);
      const h = Math.abs(n(a * 1.3 + c * 0.7, b * 1.3 + d * 0.7)) * 0.55
        + Math.abs(n(a * 3 + d * 2.1 + 7, b * 3 + c * 2.1)) * 0.3
        + Math.abs(n(a * 7 + c * 4.3, b * 7 + d * 4.3 + 3)) * 0.15;
      hgt[y * s + x] = h;
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
    }
  }
  const data = new Uint8Array(s * s * 4);
  const at = (x, y) => (hgt[((y + s) % s) * s + ((x + s) % s)] - lo) / (hi - lo);
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const i = (y * s + x) * 4;
      data[i] = clamp(0.5 - (at(x + 1, y) - at(x - 1, y)) * 4, 0, 1) * 255;
      data[i + 1] = clamp(0.5 - (at(x, y + 1) - at(x, y - 1)) * 4, 0, 1) * 255;
      data[i + 2] = at(x, y) * 255;
      data[i + 3] = 255;
    }
  }
  floorTex = new THREE.DataTexture(data, s, s, THREE.RGBAFormat);
  floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping;
  floorTex.generateMipmaps = true;
  floorTex.minFilter = THREE.LinearMipmapLinearFilter;
  floorTex.magFilter = THREE.LinearFilter;
  floorTex.needsUpdate = true;
  return floorTex;
}

const FLOOR_VERT = /* glsl */ `
  #include <fog_pars_vertex>
  varying vec3 vWorld;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;

/** 雲海: 朝日に照らされたもこもこの雲の上面。太陽の方向を見ると縁が明るく光る */
function cloudFloorMaterial(sky, time, anisotropy) {
  const tex = floorTexture();
  tex.anisotropy = anisotropy;
  const su = sky.material.uniforms;
  return new THREE.ShaderMaterial({
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      tex: { value: tex },
      time,
      sunDir: su.sunDir,
      sunColor: su.sunColor,
      horizon: su.horizon,
      lit: { value: new THREE.Color('#ffffff') },
      shade: { value: new THREE.Color('#8a94b8') },
    },
    vertexShader: FLOOR_VERT,
    fragmentShader: /* glsl */ `
      uniform sampler2D tex;
      uniform float time;
      uniform vec3 sunDir, sunColor, horizon, lit, shade;
      varying vec3 vWorld;
      #include <fog_pars_fragment>
      void main() {
        vec3 toEye = cameraPosition - vWorld;
        float dist = length(toEye);
        vec3 V = toEye / dist;
        vec2 p = vWorld.xz;
        vec4 A = texture2D(tex, p / 1500.0 + vec2(time * 0.0016, time * 0.0007));
        vec4 B = texture2D(tex, p / 380.0 + vec2(-time * 0.0035, time * 0.0024));
        float fade = 1.0 - smoothstep(400.0, 4000.0, dist);
        float h = A.b * 0.68 + B.b * 0.32;
        vec2 sl = (A.rg * 2.0 - 1.0) + (B.rg * 2.0 - 1.0) * 0.7 * fade;
        vec3 N = normalize(vec3(sl.x, 0.9, sl.y));
        float diff = clamp(dot(N, sunDir) * 0.8 + 0.35, 0.0, 1.0);
        float tops = smoothstep(0.15, 0.8, h);
        vec3 col = mix(shade, lit * 1.3, diff * (0.45 + 0.55 * tops));
        // 太陽の方向を見ると、雲の盛り上がりの縁が光る
        vec2 az = normalize(-V.xz + 1e-4);
        float fs = pow(max(dot(az, normalize(sunDir.xz + 1e-4)), 0.0), 6.0);
        col += sunColor * fs * tops * 0.4;
        col = mix(col, horizon, smoothstep(1500.0, 9000.0, dist) * 0.7);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
    fog: true,
  });
}

/** 溶岩: 冷えて黒くなった岩の板のすき間で、溶岩がゆっくり流れて脈打つ */
function lavaFloorMaterial(time, anisotropy) {
  const tex = floorTexture();
  tex.anisotropy = anisotropy;
  return new THREE.ShaderMaterial({
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      tex: { value: tex },
      time,
    },
    vertexShader: FLOOR_VERT,
    fragmentShader: /* glsl */ `
      uniform sampler2D tex;
      uniform float time;
      varying vec3 vWorld;
      #include <fog_pars_fragment>
      void main() {
        vec2 p = vWorld.xz;
        float a = texture2D(tex, p / 640.0 + vec2(time * 0.004, -time * 0.0025)).b;
        float b = texture2D(tex, p / 150.0 + vec2(-time * 0.009, time * 0.006)).b;
        float h = a * 0.7 + b * 0.3;
        float crust = smoothstep(0.34, 0.52, h);
        float heat = 1.0 - smoothstep(0.08, 0.4, h);
        float pulse = 0.82 + 0.18 * sin(time * 1.3 + a * 12.0);
        vec3 hot = mix(vec3(0.95, 0.22, 0.03), vec3(1.9, 1.0, 0.35), heat) * pulse;
        vec3 rock = vec3(0.07, 0.04, 0.035) + vec3(0.28, 0.05, 0.0) * (1.0 - smoothstep(0.52, 0.7, h));
        gl_FragColor = vec4(mix(hot, rock, crust), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
    fog: true,
  });
}

/**
 * 足もとの面: kind = 'sea'（海）/ 'clouds'（雲海）/ 'lava'（溶岩）/ 'none'（宇宙: なし）。
 * 材質は使うときに作る（使わない面のシェーダーはコンパイルしない）。
 */
export function createFloor(anisotropy = 4, sky) {
  const geo = new THREE.PlaneGeometry(240000, 240000, 1, 1);
  geo.rotateX(-Math.PI / 2);
  const time = { value: 0 };
  const mats = {};
  const build = {
    sea: () => seaMaterial(anisotropy, sky, time),
    clouds: () => cloudFloorMaterial(sky, time, anisotropy),
    lava: () => lavaFloorMaterial(time, anisotropy),
  };
  const mesh = new THREE.Mesh(geo, null);
  mesh.renderOrder = -1;
  const floor = {
    mesh,
    kind: 'sea',
    setKind(kind) {
      this.kind = build[kind] ? kind : 'none';
      mesh.visible = this.kind !== 'none';
      if (mesh.visible) mesh.material = mats[this.kind] || (mats[this.kind] = build[this.kind]());
    },
    setColors(k) {
      const u = mesh.material?.uniforms;
      if (!u || !mesh.visible) return;
      if (this.kind === 'sea') {
        u.deep.value.set(k.deep);
        // 夕方・夜は空の色が強いので、映り込みを控えめにして水面を締める
        u.skyReflect.value = k.reflect;
      } else if (this.kind === 'clouds') {
        u.lit.value.set(k.floorLit);
        u.shade.value.set(k.floorShade);
      }
    },
    update(t) {
      time.value = t;
    },
  };
  floor.setKind('sea');
  return floor;
}

/** 星空（夜・宇宙）: カメラ中心の球面に置いた点。惑星の後ろと、夜の地平線近くは消す */
export function createStars(sky, count = 1600) {
  const rand = mulberry32(77);
  const pos = new Float32Array(count * 3);
  const size = new Float32Array(count);
  const tw = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const y = rand() * 2 - 1;
    const a = rand() * Math.PI * 2;
    const r = Math.sqrt(1 - y * y);
    pos[i * 3] = Math.cos(a) * r * 9;
    pos[i * 3 + 1] = y * 9;
    pos[i * 3 + 2] = Math.sin(a) * r * 9;
    size[i] = 0.9 + Math.pow(rand(), 5) * 2.6;
    tw[i] = rand();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('size', new THREE.BufferAttribute(size, 1));
  geo.setAttribute('tw', new THREE.BufferAttribute(tw, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      amount: { value: 0 },
      time: { value: 0 },
      ratio: { value: 1 },
      cut: { value: 0 },
      planet: sky.material.uniforms.planet,
    },
    vertexShader: /* glsl */ `
      attribute float size;
      attribute float tw;
      uniform float amount, time, ratio, cut;
      uniform vec4 planet;
      varying float vA;
      void main() {
        vec3 d = normalize(position);
        vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
        gl_Position = vec4(p.xy, p.w * 0.9999, p.w);
        float twinkle = 0.7 + 0.3 * sin(time * (1.3 + tw * 3.0) + tw * 40.0);
        float hidden = (planet.w > 0.0 && dot(d, planet.xyz) > cos(planet.w * 1.05)) ? 0.0 : 1.0;
        vA = amount * twinkle * hidden * smoothstep(cut, cut + 0.12, d.y);
        gl_PointSize = size * ratio;
      }`,
    fragmentShader: /* glsl */ `
      varying float vA;
      void main() {
        float a = smoothstep(0.5, 0.1, length(gl_PointCoord - 0.5)) * vA;
        if (a < 0.01) discard;
        gl_FragColor = vec4(vec3(0.86, 0.9, 1.0) * a, 1.0);
      }`,
    blending: THREE.AdditiveBlending,
    depthTest: false,
    depthWrite: false,
    fog: false,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = -9;
  points.visible = false;
  return points;
}

/**
 * 漂う火の粉（火山）: カメラのまわりの箱の中で、ワールドに固定した粒を繰り返し並べる。
 * 自機が進むと粒が後ろへ流れ、ゆっくり舞い上がる。
 */
export function createEmbers(count = 260) {
  const rand = mulberry32(53);
  const seed = new Float32Array(count * 3);
  const size = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    seed[i * 3] = rand();
    seed[i * 3 + 1] = rand();
    seed[i * 3 + 2] = rand();
    size[i] = 0.5 + rand() * 0.9;
  }
  const geo = new THREE.BufferGeometry();
  // position は使わないが、描画する点の数を決めるために置く
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geo.setAttribute('seed', new THREE.BufferAttribute(seed, 3));
  geo.setAttribute('size', new THREE.BufferAttribute(size, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      origin: { value: new THREE.Vector3() },
      box: { value: new THREE.Vector3(420, 170, 420) },
      time: { value: 0 },
      scale: { value: 500 },
      ratio: { value: 1 },
      color: { value: new THREE.Color('#ff8a3a') },
    },
    vertexShader: /* glsl */ `
      attribute vec3 seed;
      attribute float size;
      uniform vec3 origin, box;
      uniform float time, scale, ratio;
      varying float vA;
      void main() {
        vec3 drift = vec3(sin(time * 0.6 + seed.x * 20.0) * 6.0, time * (4.0 + seed.y * 7.0), cos(time * 0.5 + seed.z * 15.0) * 6.0);
        vec3 wp = origin + mod(seed * box + drift - origin, box) - box * 0.5;
        vec4 mv = viewMatrix * vec4(wp, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(size * scale / max(-mv.z, 1.0), 1.0, 9.0 * ratio);
        vec3 q = abs(wp - origin) / (box * 0.5);
        float edge = 1.0 - smoothstep(0.7, 1.0, max(q.x, max(q.y, q.z)));
        vA = edge * (0.55 + 0.45 * sin(time * (3.0 + seed.x * 5.0) + seed.z * 30.0));
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 color;
      varying float vA;
      void main() {
        float a = smoothstep(0.5, 0.0, length(gl_PointCoord - 0.5)) * vA;
        if (a < 0.01) discard;
        gl_FragColor = vec4(mix(color, vec3(1.0, 0.95, 0.7), a * 0.5) * a, a);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = 6;
  points.visible = false;
  return points;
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
      shadow: { value: new THREE.Color().setRGB(0.16, 0.25, 0.42) },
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
      uniform vec3 fogColor, tint, shadow;
      varying vec2 vUv;
      varying float vFog;
      varying float vShade;
      varying float vNear;
      void main() {
        vec4 t = texture2D(map, vUv);
        vec3 c = mix(shadow, tint * 1.65, smoothstep(0.32, 0.82, vUv.y + (vShade - 0.9) * 0.5));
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
