// 自動操縦: タイトル画面のデモと、ステージがクリア可能かを確かめるテストで使う
import { clamp } from './util.js';
import { PLAYER } from './game.js';

const MID_Y = (PLAYER.minY + PLAYER.maxY) / 2;

/** 球（岩）や横一文字の帯から離れる目標。範囲内で今の位置から近い逃げ道を選ぶ */
function escapeSphere(p, o, margin) {
  const R = o.r + margin;
  const options = [
    [o.x - R, p.y], [o.x + R, p.y], [p.x, o.y - R], [p.x, o.y + R],
  ].filter(([x, y]) => x >= PLAYER.minX && x <= PLAYER.maxX && y >= PLAYER.minY && y <= PLAYER.maxY);
  let best = null, bestD = Infinity;
  for (const [x, y] of options) {
    const d = Math.hypot(x - p.x, y - p.y);
    if (d < bestD) { bestD = d; best = [x, y]; }
  }
  return best;
}

export function createAutopilot({ skill = 1 } = {}) {
  let lockT = 1.5;
  let holding = 0;
  const look = 120 + 160 * skill;
  return function autopilot(game) {
    const p = game.player;
    const dt = 1 / 60;
    let tx = null, ty = null, urgent = false;

    // 障害物を避ける（近いものから）
    let nearest = Infinity;
    for (const o of game.obstacles) {
      const ds = o.s - p.s;
      const reach = o.type === 'rock' ? o.r : 0;
      if (ds < -12 - reach || ds > look + reach || ds > nearest) continue;
      let ax = null, ay = null;
      if (o.type === 'gate') {
        ax = o.gx; ay = o.gy;
      } else if (o.type === 'arch') {
        ay = o.y0 - PLAYER.minY > 22 ? (o.y0 + PLAYER.minY) / 2 : (o.y1 + PLAYER.maxY) / 2;
      } else if (o.type === 'laser') {
        const ly = o.cy ?? o.y;
        if (Math.abs(p.y - ly) < 20) ay = ly > MID_Y ? ly - 22 : ly + 22;
      } else if (o.type === 'rock') {
        if (Math.abs(p.x - o.x) < o.r + 13 && Math.abs(p.y - o.y) < o.r + 13) {
          const to = escapeSphere(p, o, 15);
          if (to) [ax, ay] = to;
        }
      } else {
        const half = (o.r ?? o.w / 2) + 15;
        if (Math.abs(p.x - o.x) < half && p.y - 8 < o.top) {
          if (o.top < PLAYER.maxY - 18) ay = o.top + 14;
          else ax = o.x > 0 ? (o.x - half < PLAYER.minX ? o.x + half : o.x - half) : (o.x + half > PLAYER.maxX ? o.x - half : o.x + half);
        }
      }
      if (ax === null && ay === null) continue;
      nearest = ds;
      tx = ax; ty = ay;
      urgent = true;
    }

    // ボスのビームの射線から離れる（横一文字のレーザーは上下へ）
    for (const bm of game.beams) {
      if (bm.shape === 'h') {
        if (Math.abs(p.y - bm.ty) < 15) {
          ty = bm.ty + (p.y >= bm.ty ? 22 : -22);
          if (ty > PLAYER.maxY || ty < PLAYER.minY) ty = bm.ty + (p.y >= bm.ty ? -22 : 22);
          urgent = true;
        }
      } else if (Math.hypot(p.x - bm.tx, p.y - bm.ty) < 16) {
        tx = bm.tx + (p.x >= bm.tx ? 24 : -24);
        if (tx > PLAYER.maxX || tx < PLAYER.minX) tx = bm.tx + (p.x >= bm.tx ? -24 : 24);
        urgent = true;
      }
    }

    // 敵を狙う
    if (!urgent) {
      let best = null, bestScore = Infinity;
      for (const e of game.enemies) {
        if (!e.alive || e.removed || e.shielded) continue;
        const rel = e.s - p.s;
        if (rel < 40 || rel > 720) continue;
        const score = rel + Math.abs(e.x - p.x) * 2 + Math.abs(e.y - p.y) * 2;
        if (score < bestScore) { bestScore = score; best = e; }
      }
      if (best) { tx = best.x; ty = best.y; }
    }

    // 迫る敵弾はロールで弾く
    let roll = false, rollDir = 0;
    for (const b of game.enemyShots) {
      const rel = b.s - p.s;
      if (rel < 0 || rel > 40) continue;
      if (skill >= 0.8 && Math.hypot(b.x - p.x, b.y - p.y) < 9) {
        roll = true;
        rollDir = b.x > p.x ? -1 : 1;
        break;
      }
    }

    // まとまった敵がいればロックオンして誘導ミサイル
    lockT -= dt;
    let lock = false;
    if (holding > 0) {
      holding -= dt;
      lock = holding > 0;
    } else if (skill >= 0.5 && lockT <= 0 && game.missileCd <= 0) {
      let n = 0;
      for (const e of game.enemies) {
        const rel = e.s - p.s;
        if (e.alive && !e.removed && !e.shielded && rel > 60 && rel < 800) n++;
      }
      if (n >= 2 || game.boss) {
        holding = 0.75;
        lock = true;
        lockT = 2.6;
      }
    }

    const gain = (urgent ? 0.12 : 0.07) * (0.35 + 0.65 * skill);
    return {
      x: tx === null ? clamp(-p.x * 0.02, -1, 1) : clamp((clamp(tx, PLAYER.minX, PLAYER.maxX) - p.x) * gain, -1, 1),
      y: ty === null ? clamp((46 - p.y) * 0.03, -1, 1) : clamp((clamp(ty, PLAYER.minY, PLAYER.maxY) - p.y) * gain, -1, 1),
      fire: true,
      lock,
      roll,
      rollDir,
    };
  };
}
