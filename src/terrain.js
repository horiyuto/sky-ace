// 地形: 島と山脈のハイトマップ。描画と当たり判定で同じグリッドを共有する
import { mulberry32, smoothstep } from './util.js';
import { createNoise2D, fbm } from './noise.js';

export const TERRAIN_SIZE = 32000;
export const SEA_FLOOR = -300;

export function createTerrain({ seed = 7, segments = 200 } = {}) {
  const rand = mulberry32(seed);
  const n1 = createNoise2D(rand);
  const n2 = createNoise2D(rand);
  const n3 = createNoise2D(rand);

  function sample(x, z) {
    const r = Math.hypot(x, z);
    const coast = 10500 + n2(x / 6000, z / 6000) * 4000;
    const land = smoothstep(coast + 2200, coast - 1800, r);
    let ridged = 0, amp = 1, norm = 0, f = 1 / 7500;
    for (let o = 0; o < 5; o++) {
      let v = 1 - Math.abs(n1(x * f + 13.1, z * f - 7.7));
      v *= v;
      ridged += v * amp;
      norm += amp;
      amp *= 0.5;
      f *= 2.1;
    }
    ridged /= norm;
    const hills = fbm(n3, x / 2600, z / 2600, 3) * 0.5 + 0.5;
    // 中央付近を南北に走る谷（低空で抜けられる峡谷）
    const valley = 1 - 0.75 * Math.exp(-Math.pow((x + n2(z / 3000, 3.3) * 1500) / 1400, 2));
    const mountain = Math.pow(ridged, 1.6) * 2100 * land * valley;
    return land * (mountain + hills * 260 + 40) - (1 - land) * 320;
  }

  const n = segments + 1;
  const cell = TERRAIN_SIZE / segments;
  const half = TERRAIN_SIZE / 2;
  const heights = new Float32Array(n * n);
  let maxHeight = -Infinity;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const h = sample(-half + i * cell, -half + j * cell);
      heights[j * n + i] = h;
      if (h > maxHeight) maxHeight = h;
    }
  }

  function heightAt(x, z) {
    const gx = (x + half) / cell;
    const gz = (z + half) / cell;
    if (!(gx >= 0 && gz >= 0 && gx < segments && gz < segments)) return SEA_FLOOR;
    const i = Math.floor(gx), j = Math.floor(gz);
    const fx = gx - i, fz = gz - j;
    const h00 = heights[j * n + i], h10 = heights[j * n + i + 1];
    const h01 = heights[(j + 1) * n + i], h11 = heights[(j + 1) * n + i + 1];
    if (fx + fz <= 1) return h00 + (h10 - h00) * fx + (h01 - h00) * fz;
    return h11 + (h01 - h11) * (1 - fx) + (h10 - h11) * (1 - fz);
  }

  // 海面を含めた「ぶつかる高さ」
  const groundAt = (x, z) => Math.max(0, heightAt(x, z));

  return { size: TERRAIN_SIZE, segments, cell, heights, maxHeight, heightAt, groundAt };
}
