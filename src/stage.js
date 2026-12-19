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

/** 地上の砲台（ワールドに固定）。spots: [s, x, y?]（y を指定するとビルの屋上などに置く） */
function turrets(at, spots, fire = AIM(2.6, 0.5, { lead: 0.3 })) {
  return spawn(at, spots.map(([s, x, y = 11], i) => ({ kind: 'turret', abs: s, x, y, enter: 0, fire: { ...fire, first: fire.first + i * 0.4 } })));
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

/** 雲海・溶岩・画面の下から浮かび上がり、前方に陣取って撃ってくる */
function rise(at, { xs = [-30, 0, 30], y = 52, from = -40, rel = 760, hold = 330, stay = 5, kind = 'drone', fire = AIM(2.6, 1.4), drop } = {}) {
  return spawn(at, xs.map((x, i) => ({
    kind, rel: rel + i * 30, hold: hold + i * 18, enter: 2.2, stay, x, y: from, x1: x, y1: y + (i % 2 ? 8 : -6),
    ax: 4, wx: 1.2, ph: i * 1.3, fire: fire && { ...fire, first: (fire.first ?? 1) + i * 0.4 }, drop: i === xs.length - 1 ? drop : undefined,
  })));
}

/** 漂ってくる小惑星（撃てば壊せる） */
function asteroids(at, { from, to, n, seed, vs = -16 }) {
  const rng = makeRng(seed);
  const list = [];
  for (let i = 0; i < n; i++) {
    const s = from + ((to - from) * (i + rng.range(0.1, 0.9))) / n;
    list.push({
      kind: 'asteroid', abs: s, x: rng.range(-52, 52), y: rng.range(20, 76), vs, enter: 0,
      ax: rng.range(2, 6), wx: rng.range(0.4, 0.9), ay: rng.range(2, 5), wy: rng.range(0.4, 0.8), ph: rng.range(0, 6),
    });
  }
  return spawn(at, list);
}

/**
 * 噴石: 溶岩から打ち上がり、自機がその地点に来るころに通り道 (aimX, aimY) へ落ちてくる。
 * 1つずつ時間差で打ち上げる（gap: 間隔 m）。
 */
function bombs(at, { n = 5, ahead = 470, gap = 95, seed = 1 } = {}) {
  const rng = makeRng(seed);
  const list = [];
  for (let i = 0; i < n; i++) {
    const aimX = rng.range(-46, 46);
    list.push({
      kind: 'bomb', delay: (i * gap) / 120, abs: at + ahead + i * gap, x: aimX + rng.range(-60, 60), y: -6,
      aimX, aimY: rng.range(26, 70),
    });
  }
  return spawn(at, list);
}

// ---------- 障害物 ----------
const pillar = (s, x, r = 12, top = 160) => ({ type: 'pillar', s, x, r, top });
const tower = (s, x, w = 16, top = 140) => ({ type: 'tower', s, x, w, d: w, top });
const arch = (s, y0, y1) => ({ type: 'arch', s, y0, y1, d: 14 });
const gate = (s, gx, gy, gw = 46, gh = 34) => ({ type: 'gate', s, gx, gy, gw, gh, d: 8 });
/** 宙に浮かぶ岩（壊せない） */
const rock = (s, x, y, r = 14) => ({ type: 'rock', s, x, y, r });
/** 火柱: warn m 手前で地面が光り、fire m 手前で噴き上がる */
const geyser = (s, x, { r = 9, top = 190, warn = 290, fire = 112 } = {}) => ({ type: 'geyser', s, x, r, top, warn, fire });
/** 横一文字のレーザーフェンス。amp を指定すると上下に往復する */
const laser = (s, y, { amp = 0, w = 1.3, ph = 0 } = {}) => ({ type: 'laser', s, y, amp, w, ph, d: 6, h: 3 });

const item = (s, kind, x = 0, y = 46) => ({ s, kind, x, y });

/** ビルの屋上砲台: [s, x, 屋上の高さ] から、ビル（障害物）と砲台を同じ位置に作る */
const roofTowers = (spots) => spots.map(([s, x, top]) => tower(s, x, 18, top));
const roofTurrets = (at, spots, fire) => turrets(at, spots.map(([s, x, top]) => [s, x, top + 3]), fire);

// sky: 空と光の設定（render/env.js の SKIES）、floor: 足もと（sea / clouds / lava / none）
// style: 障害物の見た目、music: 道中とボス戦の曲（track/bossTrack: 収録BGM bgm/*.mp3、stage/boss: 読み込めないときの合成BGM music.js の THEMES）、color: 選択画面の色

// ---------- ステージ1: 昼の海と峡谷 ----------
const STAGE1 = {
  id: 1,
  code: 'STAGE-1',
  title: 'STAGE 1　昼の海峡',
  short: '昼の海峡',
  sky: 'day',
  floor: 'sea',
  style: 'rock',
  music: { stage: 'stage', boss: 'boss', track: 's1', bossTrack: 'boss' },
  color: '#7fd4ff',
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
  short: '夕暮れの峡谷',
  sky: 'dusk',
  floor: 'sea',
  style: 'rock',
  music: { stage: 'stage', boss: 'boss', track: 's2', bossTrack: 'boss' },
  color: '#ffab6e',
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

// ---------- ステージ3: 夜明けの雲海と空中空母 ----------
const STAGE3 = {
  id: 3,
  code: 'STAGE-3',
  title: 'STAGE 3　夜明けの雲海',
  short: '夜明けの雲海',
  sky: 'dawn',
  floor: 'clouds',
  style: 'peak',
  music: { stage: 'clouds', boss: 'boss', track: 's3', bossTrack: 'boss' },
  color: '#ffc9a3',
  railSpeed: 116,
  shotSpeed: 190,
  bossAt: 13600,
  rail: { curves: [{ amp: 300, wave: 11000, phase: 0.6 }, { amp: 90, wave: 4800, phase: 2.0 }] },
  terrain: [{ from: -2000, type: 'peaks' }],
  script: [
    notice(30, 'clouds'),
    rise(80, { xs: [-30, 0, 30], y: 50, fire: null }),
    line(520, { n: 4, x0: -45, x1: 45, y0: 58, y1: 40, fire: AIM(4, 2) }),
    rise(950, { xs: [-40, -14, 14, 40], y: 46, fire: AIM(3.2, 1.6) }),
    snake(1400, { x: -20, y: 56, amp: 30, fire: AIM(3.4, 1.4) }),
    notice(1650, 'peaks'),
    swoop(2350, { side: -1, slots: [[-30, 60], [-10, 46], [10, 60], [30, 46]] }),
    fighters(2850, { xs: [-30, 30] }),
    notice(3250, 'rocks'),
    rise(3650, { xs: [-36, 36], y: 64, fire: AIM(2.8, 1.2) }),
    ring(4500, { n: 6, y: 52, fire: AIM(3.6, 2.2), drop: 'power' }),
    cross(5100, { n: 5, from: 1, y: 66, fire: AIM(3.2, 1.6) }),
    notice(5450, 'mines'),
    mines(5300, { from: 5700, to: 6200, n: 10, seed: 13 }),
    rise(6350, { xs: [-44, -22, 0, 22, 44], y: 50, fire: AIM(3, 1.5) }),
    fighters(6850, { xs: [-34, 0, 34], dy: 8 }),
    notice(7350, 'heavy'),
    heavy(7400, { stay: 17, fire: [{ pattern: 'spread5', every: 2.3, first: 2 }, AIM(1.2, 3)] }),
    swoop(8350, { side: 1, slots: [[-28, 44], [-8, 58], [12, 44], [32, 58]] }),
    notice(8750, 'gate'),
    snake(9350, { x: 25, y: 44, fire: AIM(3, 1) }),
    rise(9850, { xs: [-30, 0, 30], y: 58, fire: AIM(2.6, 1.2), drop: 'repair' }),
    cross(10300, { n: 5, from: -1, y: 40, dy: 5, fire: AIM(3, 1.8) }),
    ring(10950, { n: 8, r: 26, y: 52, fire: AIM(3, 2) }),
    fighters(11650, { xs: [-28, 28], dy: 12 }),
    rise(12100, { xs: [-40, -14, 14, 40], y: 48, fire: AIM(2.8, 1.4) }),
    swoop(12650, { side: -1, slots: [[-30, 40], [-10, 56], [10, 40], [30, 56], [0, 66]] }),
    notice(13200, 'boss'),
  ],
  obstacles: [
    pillar(1850, -28, 13, 220), pillar(2000, 26, 14, 220), pillar(2130, -6, 11, 34), pillar(2250, 44, 12, 220),
    rock(3450, -20, 52, 13), rock(3600, 24, 34, 12), rock(3760, 2, 68, 13), rock(3920, -38, 30, 11), rock(4080, 32, 60, 13), rock(4230, -8, 42, 12),
    arch(5000, 46, 60),
    gate(8950, -20, 40), gate(9250, 24, 58),
    pillar(10550, 30, 13, 220), pillar(10700, -30, 13, 220), pillar(10850, 4, 11, 32), pillar(11050, -44, 12, 220), pillar(11180, 46, 12, 220),
    rock(12000, 18, 56, 14), rock(12170, -24, 38, 13), rock(12330, 0, 70, 12),
  ],
  items: [item(2650, 'power', 0, 50), item(6100, 'repair', -10, 48), item(9600, 'power', 0, 46), item(12850, 'repair', 0, 50)],
  boss: {
    model: 'carrier',
    label: 'CARRIER',
    warn: '空中空母 接近。甲板の砲台から壊せ',
    hull: [30, 46, 8],
    hold: 250,
    sway: 30,
    pods: [[-34, 7], [34, 7], [-17, 7, -22], [17, 7, -22], [0, -10]],
    podHp: 50,
    coreHp: 250,
    podFire: { pattern: 'aim', every: 2.3, first: 1.2 },
    ring: { every: 3.4, count: 10, first: 2 },
    beam: { every: 7.2, count: 1, warn: 1.1, dur: 0.9, first: 5 },
    rockets: { every: 8, count: 2, first: 6 },
    launch: { every: 6.5, count: 3, first: 5.5 },
    burstEvery: 2.6,
  },
  clearBonus: 8000,
  ranks: { S: 67000, A: 56000, B: 43000 },
};

// ---------- ステージ4: 夜の都市と空中戦艦 ----------
// ビルの屋上砲台: [s, x, 屋上の高さ]
const ROOF4A = [[2050, -42, 30], [2200, 40, 38], [2350, -16, 26], [2500, 44, 34]];
const ROOF4B = [[5650, 36, 32], [5800, -40, 28], [5950, 10, 24], [6100, -30, 36]];
const ROOF4C = [[10150, -38, 30], [10300, 40, 36], [10450, -8, 26], [10600, 30, 32], [10750, -44, 34]];

const STAGE4 = {
  id: 4,
  code: 'STAGE-4',
  title: 'STAGE 4　夜の都市',
  short: '夜の都市',
  sky: 'night',
  floor: 'sea',
  style: 'city',
  music: { stage: 'city', boss: 'boss2', track: 's4', bossTrack: 'boss2' },
  color: '#93a9ff',
  railSpeed: 120,
  shotSpeed: 195,
  bossAt: 14000,
  rail: { curves: [{ amp: 240, wave: 9600, phase: 1.1 }, { amp: 110, wave: 3900, phase: 0.4 }] },
  terrain: [
    { from: -2000, type: 'sea' },
    { from: 1500, type: 'city', width: 0 },
    { from: 6500, type: 'city', width: 170 },
    { from: 8000, type: 'city', width: 0 },
    // ボス戦は高層ビルに囲まれた広い港の上
    { from: 13300, type: 'city', width: 250 },
  ],
  script: [
    notice(30, 'city'),
    line(80, { n: 5, x0: -48, x1: 48, y0: 50, y1: 50, fire: AIM(4, 2) }),
    fighters(520, { xs: [-30, 30] }),
    snake(950, { x: 20, y: 40, amp: 30, fire: AIM(3.2, 1.2) }),
    swoop(1450, { side: 1, slots: [[-30, 56], [-10, 44], [10, 56], [30, 44]] }),
    roofTurrets(1500, ROOF4A),
    notice(1750, 'rooftop'),
    notice(2650, 'laser'),
    cross(3300, { n: 5, from: -1, y: 64, fire: AIM(3, 1.5) }),
    ring(3850, { n: 6, y: 48, fire: AIM(3.4, 2), drop: 'power' }),
    fighters(4400, { xs: [-34, 0, 34], dy: 8 }),
    notice(4650, 'laserMove'),
    roofTurrets(5150, ROOF4B),
    snake(5500, { x: -25, y: 58, fire: AIM(3, 1) }),
    notice(6550, 'mines'),
    mines(6500, { from: 6900, to: 7500, n: 12, seed: 23 }),
    swoop(7200, { side: -1, slots: [[-34, 60], [-12, 48], [12, 60], [34, 48]] }),
    notice(7900, 'heavy'),
    heavy(7950, { stay: 17, fire: [{ pattern: 'spread5', every: 2.2, first: 2 }, { pattern: 'burst', every: 2.8, first: 3.2 }] }),
    cross(8800, { n: 5, from: 1, y: 40, dy: 5, fire: AIM(3.2, 2) }),
    notice(9150, 'bridge'),
    roofTurrets(9650, ROOF4C),
    fighters(9900, { xs: [-28, 28], dy: 14 }),
    notice(10950, 'gate'),
    ring(11500, { n: 8, r: 26, y: 50, fire: AIM(3, 2), drop: 'repair' }),
    swoop(12100, { side: 1, slots: [[-30, 40], [-10, 56], [10, 40], [30, 56], [0, 66]] }),
    fighters(12700, { xs: [-34, 0, 34] }),
    cross(13100, { n: 5, from: -1, y: 52, dy: 3, fire: AIM(3, 1.4) }),
    notice(13600, 'boss'),
  ],
  obstacles: [
    ...roofTowers(ROOF4A),
    laser(2950, 40), laser(3100, 58), laser(3250, 30),
    laser(4900, 46, { amp: 14 }), laser(5100, 36, { amp: 12, ph: 2 }), laser(5300, 56, { amp: 12, ph: 4 }),
    ...roofTowers(ROOF4B),
    tower(8400, -36, 20, 220), tower(8550, 34, 20, 220), tower(8700, 0, 18, 30),
    arch(9300, 44, 56), arch(9550, 30, 40),
    ...roofTowers(ROOF4C),
    gate(11050, 20, 40), laser(11250, 60), gate(11450, -22, 54),
    laser(12400, 44, { amp: 16, w: 1.6 }), laser(12600, 50, { amp: 16, w: 1.6, ph: 3 }),
  ],
  items: [item(2700, 'power', 0, 50), item(6300, 'repair', 10, 50), item(9000, 'power', 0, 46), item(12000, 'repair', -10, 50)],
  boss: {
    model: 'battleship',
    label: 'BATTLESHIP',
    warn: '空中戦艦 接近。横に走るレーザーは上下にかわせ',
    hull: [34, 44, 9],
    hold: 245,
    sway: 26,
    pods: [[-36, 4], [36, 4], [-18, 9, -20], [18, 9, -20], [-18, -9, -20], [18, -9, -20]],
    podHp: 50,
    coreHp: 260,
    podFire: { pattern: 'spread3', every: 2.6, first: 1.2 },
    ring: { every: 3.2, count: 12, first: 2 },
    beam: { every: 7.4, count: 1, warn: 1.1, dur: 0.9, first: 5 },
    rockets: { every: 7, count: 2, first: 5 },
    walls: { every: 5.2, count: 1, warn: 1.3, dur: 0.8, first: 6, early: true },
    burstEvery: 2.5,
  },
  clearBonus: 9000,
  ranks: { S: 76000, A: 64000, B: 49000 },
};

// ---------- ステージ5: 火山地帯と溶鉱要塞 ----------
const STAGE5 = {
  id: 5,
  code: 'STAGE-5',
  title: 'STAGE 5　火山地帯',
  short: '火山地帯',
  sky: 'volcano',
  floor: 'lava',
  style: 'lava',
  music: { stage: 'volcano', boss: 'boss2', track: 's5', bossTrack: 'boss2' },
  color: '#ff8a5c',
  railSpeed: 122,
  shotSpeed: 200,
  bossAt: 14400,
  rail: { curves: [{ amp: 280, wave: 10400, phase: 2.8 }, { amp: 80, wave: 3700, phase: 1.0 }] },
  terrain: [
    { from: -2000, type: 'magma', width: 170 },
    { from: 4200, type: 'caldera', width: 140 },
    { from: 8600, type: 'magma', width: 190 },
    { from: 11200, type: 'caldera', width: 150 },
  ],
  script: [
    notice(30, 'volcano'),
    rise(80, { xs: [-30, 0, 30], y: 50, fire: null }),
    line(520, { n: 4, x0: -45, x1: 45, y0: 40, y1: 60, fire: AIM(4, 2) }),
    notice(850, 'bombs'),
    bombs(900, { n: 5, seed: 3 }),
    snake(1450, { x: 20, y: 52, amp: 30, fire: AIM(3.2, 1.2) }),
    fighters(1950, { xs: [-30, 30] }),
    notice(2350, 'geyser'),
    swoop(3000, { side: -1, slots: [[-30, 60], [-10, 46], [10, 60], [30, 46]] }),
    bombs(3500, { n: 6, seed: 8 }),
    ring(4250, { n: 6, y: 50, fire: AIM(3.4, 2), drop: 'power' }),
    turrets(4700, [[5250, -44], [5350, 44], [5500, -36], [5600, 40], [5750, 0]]),
    rise(5300, { xs: [-40, -14, 14, 40], y: 56, fire: AIM(3, 1.4) }),
    cross(6300, { n: 5, from: 1, y: 64, fire: AIM(3, 1.5) }),
    bombs(6800, { n: 7, gap: 85, seed: 15 }),
    notice(7450, 'heavy'),
    heavy(7500, { stay: 17, fire: [{ pattern: 'spread5', every: 2.1, first: 2 }, AIM(1.1, 3)] }),
    fighters(8500, { xs: [-34, 0, 34], dy: 8 }),
    snake(8950, { x: -25, y: 42, fire: AIM(3, 1) }),
    notice(9250, 'arch'),
    bombs(9700, { n: 8, gap: 80, seed: 21 }),
    notice(10150, 'gate'),
    ring(10900, { n: 8, r: 26, y: 50, fire: AIM(3, 2), drop: 'repair' }),
    rise(11600, { xs: [-36, 0, 36], y: 60, fire: AIM(2.6, 1.2) }),
    swoop(12300, { side: 1, slots: [[-30, 40], [-10, 56], [10, 40], [30, 56], [0, 66]] }),
    bombs(12700, { n: 6, seed: 33 }),
    fighters(13200, { xs: [-28, 28], dy: 12 }),
    rise(13600, { xs: [-40, -14, 14, 40], y: 48, fire: AIM(2.8, 1.4) }),
    notice(14000, 'boss'),
  ],
  obstacles: [
    pillar(1700, -30, 12, 200), pillar(1850, 28, 13, 200), pillar(2000, 0, 11, 32),
    geyser(2650, -20), geyser(2800, 22), geyser(2950, -40), geyser(3100, 8), geyser(3250, 40), geyser(3400, -10),
    pillar(4500, 36, 12, 200), pillar(4650, -34, 12, 200),
    geyser(5900, -30), geyser(6000, 30), geyser(6150, 0), geyser(6300, -44), geyser(6400, 44),
    arch(9350, 44, 58), arch(9600, 28, 40),
    gate(10300, -22, 40), gate(10600, 24, 58),
    geyser(11900, 20), geyser(12000, -20), geyser(12150, 44), geyser(12250, -40), geyser(12400, 0), geyser(12550, 30),
    pillar(13000, -36, 12, 200), pillar(13150, 34, 12, 200),
  ],
  items: [item(2400, 'power', 0, 50), item(5100, 'repair', 0, 60), item(8800, 'power', 0, 46), item(11400, 'repair', 0, 50)],
  boss: {
    model: 'furnace',
    label: 'FURNACE',
    warn: '溶鉱要塞 接近。投げ上げる噴石に注意',
    hull: [28, 40, 10],
    hold: 240,
    sway: 30,
    pods: [[-32, 8], [32, 8], [-16, -10], [16, -10], [0, 16]],
    podHp: 55,
    coreHp: 270,
    podFire: { pattern: 'aim', every: 2.0, first: 1.2 },
    ring: { every: 3.2, count: 12, first: 2 },
    beam: { every: 7, count: 2, warn: 1.1, dur: 0.9, first: 5 },
    rockets: { every: 7.5, count: 2, first: 6 },
    lob: { every: 4.2, count: 3, first: 3 },
    burstEvery: 2.4,
  },
  clearBonus: 10000,
  ranks: { S: 76000, A: 64000, B: 49000 },
};

// ---------- ステージ6: 宇宙要塞（最終面） ----------
const STAGE6 = {
  id: 6,
  code: 'STAGE-6',
  title: 'STAGE 6　宇宙要塞',
  short: '宇宙要塞',
  sky: 'space',
  floor: 'none',
  style: 'space',
  music: { stage: 'space', boss: 'final', track: 's6', bossTrack: 'final' },
  color: '#c4a8ff',
  railSpeed: 126,
  shotSpeed: 205,
  bossAt: 15000,
  rail: { curves: [{ amp: 320, wave: 12000, phase: 0.3 }, { amp: 120, wave: 5200, phase: 2.4 }] },
  terrain: [{ from: -2000, type: 'void' }],
  script: [
    notice(30, 'space'),
    fighters(80, { xs: [-30, 30] }),
    snake(500, { x: 0, y: 50, amp: 30, fire: AIM(3.4, 1.4) }),
    notice(900, 'asteroids'),
    asteroids(950, { from: 1350, to: 2150, n: 10, seed: 31 }),
    swoop(2350, { side: 1, slots: [[-30, 56], [-10, 44], [10, 56], [30, 44]] }),
    ring(2950, { n: 6, y: 50, fire: AIM(3.4, 2), drop: 'power' }),
    notice(3500, 'laser'),
    cross(4250, { n: 5, from: -1, y: 62, fire: AIM(3, 1.5) }),
    fighters(4750, { xs: [-34, 0, 34], dy: 8 }),
    asteroids(5150, { from: 5550, to: 6350, n: 12, seed: 47 }),
    snake(5600, { x: 25, y: 40, fire: AIM(3, 1) }),
    notice(6600, 'mines'),
    mines(6500, { from: 6950, to: 7450, n: 10, seed: 61 }),
    notice(7650, 'heavy'),
    heavy(7700, { stay: 18, fire: [{ pattern: 'spread5', every: 2, first: 2 }, { pattern: 'burst', every: 2.6, first: 3.2 }] }),
    swoop(8700, { side: -1, slots: [[-34, 60], [-12, 48], [12, 60], [34, 48]] }),
    notice(9050, 'laserMove'),
    snake(9600, { x: -20, y: 56, amp: 28, fire: AIM(3, 1.2) }),
    notice(10250, 'gate'),
    ring(11050, { n: 8, r: 26, y: 50, fire: AIM(3, 2), drop: 'repair' }),
    asteroids(11500, { from: 11900, to: 12700, n: 12, seed: 73 }),
    fighters(12300, { xs: [-28, 28], dy: 14 }),
    swoop(13300, { side: 1, slots: [[-30, 40], [-10, 56], [10, 40], [30, 56], [0, 66]] }),
    cross(13900, { n: 5, from: 1, y: 46, dy: 4, fire: AIM(3, 1.4) }),
    fighters(14300, { xs: [-34, 0, 34] }),
    notice(14600, 'boss'),
  ],
  obstacles: [
    rock(1450, -30, 40, 17), rock(1650, 28, 58, 18), rock(1850, -4, 26, 16), rock(2050, 40, 34, 17),
    laser(3700, 36), laser(3850, 56), laser(4000, 44),
    rock(5650, 34, 50, 18), rock(5850, -32, 36, 17), rock(6050, 4, 66, 16), rock(6250, -44, 60, 16),
    laser(9300, 46, { amp: 15 }), laser(9500, 40, { amp: 14, ph: 2.5 }), laser(9700, 52, { amp: 14, ph: 5 }),
    gate(10400, -22, 42), gate(10650, 24, 56), gate(10900, 0, 36, 40, 30),
    rock(12000, -26, 56, 18), rock(12250, 30, 36, 17), rock(12500, 0, 62, 16),
    laser(12850, 30), laser(13000, 60), laser(13150, 46, { amp: 12, w: 1.8 }),
  ],
  items: [item(2700, 'power', 0, 50), item(6500, 'repair', 0, 46), item(9000, 'power', 0, 50), item(11400, 'repair', 0, 46)],
  boss: {
    model: 'station',
    label: 'STATION',
    warn: '宇宙要塞 接近。最後の戦いだ',
    hull: [30, 44, 12],
    hold: 250,
    sway: 34,
    pods: [[-36, 6], [36, 6], [-20, 16], [20, 16], [-20, -14], [20, -14]],
    podHp: 55,
    coreHp: 320,
    podFire: { pattern: 'aim', every: 2.0, first: 1.2 },
    ring: { every: 3.0, count: 14, first: 2 },
    beam: { every: 6.6, count: 2, warn: 1.1, dur: 0.9, first: 4 },
    rockets: { every: 6.5, count: 2, first: 5 },
    launch: { every: 8, count: 2, first: 7 },
    walls: { every: 6, count: 2, warn: 1.3, dur: 0.8, first: 4 },
    burstEvery: 2.3,
  },
  clearBonus: 12000,
  ranks: { S: 106000, A: 89000, B: 68000 },
};

export const STAGES = [STAGE1, STAGE2, STAGE3, STAGE4, STAGE5, STAGE6];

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
