// 地形: レール座標 (s, x) の高さ。区間（海・峡谷・基地・雲海・都市・溶岩・火口・宇宙）ごとの形をなめらかにつなぐ。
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
      case 'peaks': {
        // 雲海: 山はほとんど雲（高さ0の面）の下。ところどころの峰だけが雲を突き抜ける
        const reach = smoothstep(220, 900, ax);
        const lump = fbm(n3, s / 1300, x / 1300, 4) * 0.5 + 0.5;
        return -150 + reach * (Math.pow(smoothstep(0.35, 0.95, lump), 1.5) * 950 + ridged(s, x) * 170);
      }
      case 'city': {
        // 夜の都市: 平らな地面（ビルは描画側で建てる）。width > 0 なら中央に川が流れる
        if (z.width > 0) {
          const w = z.width + n2(s / 600, 2.3) * 20;
          return -22 + smoothstep(w, w + 24, ax) * 27;
        }
        return 5;
      }
      case 'magma': {
        // 溶岩の平原: 高さ0の面が溶岩。冷えた溶岩の島と、両側の黒い岩場、遠くの火山
        const w = z.width + n2(s / 800, 3.3) * 40;
        const crust = Math.min(6, Math.max(0, n3(s / 140, x / 140) + 0.15) * 15 - 8);
        const bank = smoothstep(w, w + 160, ax) * (50 + ridged(s, x) * 230);
        const cone = smoothstep(w + 450, w + 1150, ax) * Math.pow(fbm(n1, s / 2200, x / 2200, 3) * 0.5 + 0.5, 2) * 900;
        return crust + bank + cone;
      }
      case 'caldera': {
        // 火口: 溶岩の底と、切り立った火口壁
        const w = z.width + n2(s / 700, 5.1) * 30;
        const floor = Math.min(5, Math.max(0, n3(s / 110, x / 110) + 0.1) * 12 - 7);
        const wall = smoothstep(w, w + 60, ax);
        return floor + wall * (190 + ridged(s, x) * 300 + n3(s / 260, x / 260) * 40);
      }
      case 'void':
        return -900;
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
