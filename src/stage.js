// ステージ定義: レールの形、地形の区間、敵の出現スクリプト、障害物、アイテム、ボス、採点
import { makeRng } from './util.js';

// ---------- 出現スクリプト用のヘルパー（at: 自機がこの距離まで進んだら出現） ----------
const spawn = (at, list) => ({ at, type: 'spawn', list });
const notice = (at, id) => ({ at, type: 'notice', id });

const AIM = (every, first = 1.2, extra = {}) => ({ pattern: 'aim', every, first, ...extra });

/** 横一列（静止してこちらを待つ） */
function line(at, { n = 3, x0 = -30, x1 = 30, y0 = 46, y1 = y0, rel = 820, vs = 0, fire = null, kind = 'drone', drop } = {}) {
  const list = [];
  for (let i = 0; i < n; i++) {
    const u = n === 1 ? 0.5 : i / (n - 1);
    list.push({ kind, rel, vs, x: x0 + (x1 - x0) * u, y: y0 + (y1 - y0) * u, enter: 0, fire, drop: i === n - 1 ? drop : undefined });
  }
  return spawn(at, list);
}

/** 縦に連なって蛇行しながら近づく */
function snake(at, { n = 5, x = 0, y = 46, amp = 26, ay = 0, rel = 760, gap = 38, vs = -25, fire = null, drop } = {}) {
  const list = [];
  for (let i = 0; i < n; i++) {
    list.push({
      kind: 'drone', rel: rel + i * gap, vs, x, y, enter: 0, ax: amp, wx: 1.7, ay, wy: 1.3, ph: -i * 0.65,
      fire: fire && { ...fire, first: (fire.first ?? 1) + i * 0.35 }, drop: i === n - 1 ? drop : undefined,
    });
  }
  return spawn(at, list);
}

/** 後ろから追い越して前方に陣取り、しばらく撃ってから離脱する */
function swoop(at, { side = 1, slots, y = 78, stay = 5, fire = AIM(2.2, 1.4), hold = 240, drop } = {}) {
  return spawn(at, slots.map(([x1, y1], i) => ({
    kind: 'drone', rel: -70 - i * 14, hold: hold + i * 22, enter: 2.6 + i * 0.15, stay,
    x: side * (40 + i * 6), y, x1, y1, ax: 6, wx: 1.3, ph: i,
    fire: fire && { ...fire, first: (fire.first ?? 1) + i * 0.4 }, drop: i === slots.length - 1 ? drop : undefined,
  })));
}

/** 前方を横切る */
function cross(at, { n = 5, from = -1, rel = 430, y = 52, dy = 0, dur = 5.2, fire = null } = {}) {
  const list = [];
  for (let i = 0; i < n; i++) {
    list.push({
      kind: 'drone', delay: i * 0.4, rel, hold: rel - 120, enter: dur, stay: 0,
      x: from * 120, x1: -from * 120, y: y + i * dy, ay: 6, wy: 2, ph: i,
      fire: fire && { ...fire, first: (fire.first ?? 1.4) + i * 0.3 },
    });
  }
  return spawn(at, list);
}

/** 輪になって前方で滞空（マルチロックの的） */
function ring(at, { n = 6, x = 0, y = 48, r = 22, rel = 900, hold = 330, stay = 6, fire = null, drop } = {}) {
  const list = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    list.push({
      kind: 'drone', rel, hold, enter: 3.2, stay,
      x: x + Math.cos(a) * r * 2.2, y: y + Math.sin(a) * r * 1.6, x1: x + Math.cos(a) * r, y1: y + Math.sin(a) * r,
      ax: 3, wx: 1.1, ph: a, fire: fire && { ...fire, first: (fire.first ?? 2) + i * 0.5 }, drop: i === 0 ? drop : undefined,
    });
  }
  return spawn(at, list);
}

/** 正面から向かってくる戦闘機 */
function fighters(at, { xs = [-25, 25], y = 50, dy = 10, rel = 1050, vs = -70, fire = AIM(1.7, 1.2) } = {}) {
  return spawn(at, xs.map((x, i) => ({
    kind: 'fighter', rel: rel + i * 40, vs, x, y: y + (i % 2 ? dy : -dy), enter: 0, ax: 16, wx: 1.1, ay: 6, wy: 0.9, ph: i * 1.7,
    fire: { ...fire, first: (fire.first ?? 1) + i * 0.5 },
  })));
}

/** 地上の砲台（ワールドに固定） */
function turrets(at, spots, fire = AIM(2.6, 0.5, { lead: 0.3 })) {
  return spawn(at, spots.map(([s, x], i) => ({ kind: 'turret', abs: s, x, y: 11, enter: 0, fire: { ...fire, first: fire.first + i * 0.4 } })));
}

/** 機雷原（ワールドに固定、ゆっくり上下） */
function mines(at, { from, to, n, seed }) {
  const rng = makeRng(seed);
  const list = [];
  for (let i = 0; i < n; i++) {
    const s = from + ((to - from) * (i + rng.range(0.1, 0.9))) / n;
    list.push({ kind: 'mine', abs: s, x: rng.range(-52, 52), y: rng.range(22, 74), enter: 0, ay: 4, wy: rng.range(0.8, 1.6), ph: rng.range(0, 6) });
  }
  return spawn(at, list);
}

function heavy(at, { stay = 16, y = 56, fire } = {}) {
  return spawn(at, [{
    kind: 'heavy', rel: 1000, hold: 230, enter: 3.5, stay, x: 0, y: 70, y1: y, ax: 34, wx: 0.55, ay: 8, wy: 0.8, fire, drop: 'repair',
  }]);
}

// ---------- 障害物 ----------
const pillar = (s, x, r = 12, top = 160) => ({ type: 'pillar', s, x, r, top });
const tower = (s, x, w = 16, top = 140) => ({ type: 'tower', s, x, w, d: w, top });
const arch = (s, y0, y1) => ({ type: 'arch', s, y0, y1, d: 14 });
const gate = (s, gx, gy, gw = 46, gh = 34) => ({ type: 'gate', s, gx, gy, gw, gh, d: 8 });

const item = (s, kind, x = 0, y = 46) => ({ s, kind, x, y });

// ---------- ステージ1: 昼の海と峡谷 ----------
const STAGE1 = {
  id: 1,
  code: 'STAGE-1',
  title: 'STAGE 1　昼の海峡',
  short: '昼',
  dusk: false,
  railSpeed: 100,
  shotSpeed: 170,
  bossAt: 12000,
  rail: { curves: [{ amp: 220, wave: 9000 }, { amp: 80, wave: 4200, phase: 1.3 }] },
  terrain: [
    { from: -2000, type: 'sea' },
    { from: 2900, type: 'canyon', width: 150 },
    { from: 7800, type: 'base', width: 470 },
    { from: 11500, type: 'sea' },
  ],
  script: [
    notice(20, 'move'),
    line(60, { n: 3, x0: -30, x1: 30, y0: 46 }),
    notice(200, 'shoot'),
    line(420, { n: 4, x0: -45, x1: 45, y0: 36, y1: 60 }),
    snake(820, { x: 20, y: 50 }),
    snake(1220, { x: -25, y: 40, fire: AIM(3.5, 1.5) }),
    notice(1450, 'obstacle'),
    line(1900, { n: 3, x0: -50, x1: 50, y0: 64, rel: 760 }),
    notice(2380, 'behind'),
    swoop(2420, { side: 1, slots: [[-30, 56], [-10, 44], [10, 56], [30, 44]] }),
    notice(2650, 'roll'),
    turrets(3000, [[3550, -45], [3700, 48], [3850, -40], [4000, 42]]),
    snake(3450, { n: 4, x: 0, y: 62, amp: 32, fire: AIM(3.2, 1.2) }),
    notice(4150, 'arch'),
    notice(4500, 'mines'),
    mines(4300, { from: 4650, to: 5150, n: 9, seed: 41 }),
    fighters(5050, { xs: [-25, 25] }),
    notice(5480, 'lock'),
    ring(5500, { n: 6, fire: AIM(4, 2.5) }),
    notice(6050, 'gate'),
    swoop(6600, { side: -1, slots: [[-34, 60], [-12, 50], [12, 60], [34, 50], [0, 38]], drop: 'power' }),
    turrets(6900, [[7350, 45], [7450, -45], [7600, 40], [7700, -38]]),
    fighters(7150, { xs: [-30, 0, 30], dy: 8 }),
    notice(7700, 'heavy'),
    heavy(7750, { stay: 16, fire: [{ pattern: 'spread5', every: 2.4, first: 2 }, AIM(1.1, 3)] }),
    cross(8300, { n: 4, from: 1, y: 70 }),
    cross(8900, { n: 4, from: -1, y: 34, dy: 4 }),
    snake(9500, { x: -30, y: 58, fire: AIM(3, 1) }),
    turrets(9500, [[10000, -40], [10100, 40], [10250, 0], [10400, -45], [10500, 45]]),
    notice(9950, 'gate'),
    ring(10350, { n: 6, x: 0, y: 54, fire: AIM(3.2, 2), drop: 'repair' }),
    swoop(10900, { side: 1, slots: [[-28, 40], [-8, 56], [12, 40], [32, 56]] }),
    mines(11000, { from: 11400, to: 11800, n: 7, seed: 77 }),
    notice(11600, 'boss'),
  ],
  obstacles: [
    pillar(1800, -25, 12), pillar(1950, 30, 14), pillar(2100, -5, 10, 34), pillar(2250, -42, 12), pillar(2320, 40, 11),
    pillar(3200, 50, 10), pillar(3260, -52, 10),
    arch(4400, 48, 60),
    gate(6200, -22, 38), gate(6550, 25, 58),
    tower(8500, -40, 18), tower(8650, 40, 18), tower(8800, -8, 16, 36), tower(9000, 34, 16), tower(9200, -32, 16),
    tower(9350, 10, 14, 34), arch(9700, 54, 66),
    gate(10150, 0, 32, 44, 28), gate(10700, -28, 60),
  ],
  items: [item(2950, 'power', 0, 46), item(6800, 'repair', 10, 52), item(9600, 'power', -10, 44)],
  boss: {
    hold: 240,
    sway: 28,
    pods: [[-30, 6], [30, 6], [-15, -10], [15, -10]],
    podHp: 50,
    coreHp: 220,
    podFire: { pattern: 'aim', every: 2.2, first: 1.2 },
    ring: { every: 3.4, count: 10, first: 2 },
    beam: { every: 7.5, count: 1, warn: 1.1, dur: 0.9, first: 5 },
    rockets: { every: 7, count: 2, first: 5 },
    burstEvery: 2.6,
  },
  clearBonus: 5000,
  ranks: { S: 65000, A: 55000, B: 42000 },
};

// ---------- ステージ2: 夕暮れの峡谷と要塞 ----------
const STAGE2 = {
  id: 2,
  code: 'STAGE-2',
  title: 'STAGE 2　夕暮れの峡谷',
  short: '夕暮れ',
  dusk: true,
  railSpeed: 112,
  shotSpeed: 185,
  bossAt: 13000,
  rail: { curves: [{ amp: 260, wave: 10000, phase: 2.2 }, { amp: 70, wave: 3600 }] },
  terrain: [
    { from: -2000, type: 'sea' },
    { from: 1800, type: 'canyon', width: 140 },
    { from: 6200, type: 'base', width: 420 },
    { from: 8600, type: 'canyon', width: 160 },
    { from: 12400, type: 'sea' },
  ],
  script: [
    notice(20, 'move'),
    snake(60, { x: 0, y: 46, amp: 30 }),
    line(500, { n: 5, x0: -48, x1: 48, y0: 52, y1: 52, fire: AIM(4, 2) }),
    swoop(900, { side: -1, slots: [[-24, 52], [0, 42], [24, 52]] }),
    turrets(1700, [[2300, -45], [2400, 45], [2550, -40], [2650, 40], [2800, 0]]),
    fighters(2300, { xs: [-30, 30] }),
    notice(2950, 'mines'),
    mines(2900, { from: 3300, to: 3900, n: 12, seed: 5 }),
    snake(3600, { x: 30, y: 60, fire: AIM(3, 1) }),
    snake(3700, { x: -30, y: 36, fire: AIM(3, 1.5) }),
    notice(4100, 'lock'),
    ring(4150, { n: 6, y: 50, fire: AIM(3.4, 2), drop: 'power' }),
    notice(4800, 'gate'),
    cross(5600, { n: 5, from: -1, y: 66, fire: AIM(3, 1.5) }),
    fighters(5900, { xs: [-35, 0, 35] }),
    turrets(6000, [[6600, -40], [6700, 40], [6850, -45], [6950, 45], [7100, 0], [7200, -30]]),
    swoop(6700, { side: 1, slots: [[-34, 58], [-12, 46], [12, 58], [34, 46]] }),
    notice(7550, 'heavy'),
    heavy(7600, { stay: 18, fire: [{ pattern: 'spread5', every: 2.1, first: 2 }, { pattern: 'burst', every: 2.6, first: 3.2 }] }),
    cross(8400, { n: 5, from: 1, y: 40, dy: 5, fire: AIM(3.2, 2) }),
    mines(9000, { from: 9500, to: 10100, n: 12, seed: 99 }),
    fighters(9700, { xs: [-28, 28], dy: 14 }),
    ring(10400, { n: 8, r: 26, y: 50, fire: AIM(3, 2), drop: 'repair' }),
    swoop(11200, { side: -1, slots: [[-30, 40], [-10, 56], [10, 40], [30, 56], [0, 66]] }),
    turrets(11300, [[11900, -45], [12000, 45], [12100, 0]]),
    notice(12600, 'boss'),
  ],
  obstacles: [
    pillar(1200, -20, 12), pillar(1320, 24, 12), pillar(1440, -40, 10, 30),
    arch(2050, 46, 58), arch(3000, 30, 42),
    gate(4950, 20, 34), gate(5250, -24, 60), gate(5500, 0, 46, 40, 30),
    tower(6350, -36, 18), tower(6450, 36, 18), tower(6600, 0, 16, 34), tower(7000, -20, 16), tower(7150, 28, 16),
    arch(8700, 50, 62), gate(10700, 26, 36), gate(11000, -26, 58), arch(11600, 40, 52),
  ],
  items: [item(1900, 'power', 0, 50), item(5000, 'repair', 20, 34), item(8600, 'power', 0, 30), item(11300, 'repair', -10, 50)],
  boss: {
    hold: 240,
    sway: 32,
    pods: [[-32, 6], [32, 6], [-16, -11], [16, -11], [0, 15], [0, -15]],
    podHp: 50,
    coreHp: 240,
    podFire: { pattern: 'aim', every: 2.2, first: 1.2 },
    ring: { every: 3.2, count: 12, first: 2 },
    beam: { every: 6.8, count: 2, warn: 1.1, dur: 0.9, first: 4 },
    rockets: { every: 6.2, count: 2, first: 4 },
    burstEvery: 2.5,
  },
  clearBonus: 7000,
  ranks: { S: 92000, A: 76000, B: 58000 },
};

export const STAGES = [STAGE1, STAGE2];

export function rankFor(stage, score, success) {
  if (!success) return '-';
  if (score >= stage.ranks.S) return 'S';
  if (score >= stage.ranks.A) return 'A';
  if (score >= stage.ranks.B) return 'B';
  return 'C';
}

export function formatTime(sec) {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
