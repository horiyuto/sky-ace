// 地形: レール座標 (s, x) の高さ。区間（海・峡谷・基地）ごとの形をなめらかにつなぐ。
// 自機の通り道（|x| が小さい範囲）は常に低く保ち、地形は景色として流れていく。
import { mulberry32, smoothstep } from './util.js';
import { createNoise2D, fbm } from './noise.js';

export const BLEND = 600;

export function createStageTerrain(stage, { seed = 7 } = {}) {
  const rand = mulberry32(seed + stage.id * 101);
  const n1 = createNoise2D(rand);
  const n2 = createNoise2D(rand);
  const n3 = createNoise2D(rand);
  const zones = stage.terrain;

  function ridged(s, x) {
    let v = 0, amp = 1, norm = 0, f = 1 / 900;
    for (let o = 0; o < 4; o++) {
      let r = 1 - Math.abs(n1(s * f + 5.3, x * f - 2.1));
      r *= r;
      v += r * amp;
      norm += amp;
      amp *= 0.5;
      f *= 2.05;
    }
    return v / norm;
  }

  function zoneHeight(z, s, x) {
    const ax = Math.abs(x);
    switch (z.type) {
      case 'canyon': {
        const w = z.width + n2(s / 700, 1.7) * 32;
        const wall = smoothstep(w, w + 70, ax);
        const bank = smoothstep(w - 55, w, ax) * 9;
        return -6 + bank + wall * (170 + ridged(s, x) * 280 + n3(s / 300, x / 300) * 30) + smoothstep(w + 400, w + 1200, ax) * 160;
      }
      case 'base': {
        const w = z.width + n2(s / 900, 4.1) * 50;
        const ground = 7 + n3(s / 260, x / 260) * 1.2;
        const wall = smoothstep(w, w + 140, ax);
        return ground + wall * (120 + ridged(s, x) * 200);
      }
      default: {
        const islands = fbm(n3, s / 1100, x / 1100, 4) * 0.5 + 0.5;
        const reach = smoothstep(420, 1150, ax);
        return -45 + reach * (40 + Math.pow(islands, 1.6) * 520 + ridged(s, x) * 120);
      }
    }
  }

  function heightAt(s, x) {
    let i = 0;
    while (i + 1 < zones.length && zones[i + 1].from <= s + BLEND / 2) i++;
    const z = zones[i];
    const h = zoneHeight(z, s, x);
    if (i === 0) return h;
    const t = smoothstep(z.from - BLEND / 2, z.from + BLEND / 2, s);
    if (t >= 1) return h;
    return zoneHeight(zones[i - 1], s, x) * (1 - t) + h * t;
  }

  return { heightAt, zones };
}
