// ミッション定義と採点
export const CALLSIGN = 'ファルコン1';
export const AWACS = 'ベクター';

export const MISSION = {
  code: 'OPERATION SKY SHIELD',
  title: '空域防衛 ― 蒼穹の盾',
  timeLimit: 600,
  briefing: [
    '本日 0900、敵戦闘機部隊が群島上空の防空識別圏に侵入した。',
    'ファルコン1は単機で迎撃に上がり、空域内の敵機をすべて撃墜せよ。',
    '第二波には赤い尾翼のエース機「ヴァイパー」が含まれているとの情報がある。油断するな。',
    '作戦空域（半径10km）から離脱すると作戦失敗とみなす。',
  ],
  playerStart: { pos: [0, 2300, 7600], dir: [0, 0, -1] },
  waves: [
    {
      delay: 0,
      radio: [[AWACS, 'こちら空中管制ベクター。ファルコン1、前方に敵戦闘機4機。交戦を許可する。']],
      enemies: [
        { kind: 'fighter', skill: 0.3, bearing: -8, dist: 5200, alt: 2500, name: 'バンディット1' },
        { kind: 'fighter', skill: 0.35, bearing: -4, dist: 5500, alt: 2600, name: 'バンディット2' },
        { kind: 'fighter', skill: 0.4, bearing: 6, dist: 5300, alt: 2100, name: 'バンディット3' },
        { kind: 'fighter', skill: 0.45, bearing: 10, dist: 5700, alt: 2000, name: 'バンディット4' },
      ],
    },
    {
      delay: 5,
      radio: [
        [AWACS, '新たな敵編隊を探知！ 方位〇九〇、4機。'],
        [AWACS, '赤い尾翼……ヴァイパーだ。ファルコン1、気をつけろ！'],
      ],
      enemies: [
        { kind: 'fighter', skill: 0.55, bearing: 75, dist: 5200, alt: 2400, name: 'バンディット5' },
        { kind: 'fighter', skill: 0.55, bearing: 85, dist: 5500, alt: 2800, name: 'バンディット6' },
        { kind: 'fighter', skill: 0.6, bearing: 95, dist: 5300, alt: 2200, name: 'バンディット7' },
        { kind: 'ace', skill: 0.9, bearing: 88, dist: 6200, alt: 3000, name: 'ヴァイパー' },
      ],
    },
  ],
};

export const DUSK = {
  code: 'OPERATION LAST LIGHT',
  title: '薄暮迎撃 ― 残照の翼',
  dusk: true,
  timeLimit: 420,
  briefing: [
    '日没まであと7分。群島の西岸から侵入する3波、計8機を迎撃せよ。',
    '初めの2機に続き、左手から3機が接近する。最終波はヴァイパー率いる高高度の編隊だ。',
    '作戦空域は半径10km。残り時間と機体の損傷に注意せよ。',
  ],
  playerStart: { pos: [-6500, 2800, 3000], dir: [1, 0, 0] },
  waves: [
    {
      delay: 0,
      radio: [[AWACS, '西岸上空、前方に2機。日没までに空域を確保せよ。']],
      enemies: [
        { kind: 'fighter', skill: 0.5, bearing: -12, dist: 4400, alt: 2400, name: 'バンディット1' },
        { kind: 'fighter', skill: 0.55, bearing: 14, dist: 4800, alt: 3050, name: 'バンディット2' },
      ],
    },
    {
      delay: 4,
      radio: [[AWACS, '左手に新たな反応。低空から3機！']],
      enemies: [
        { kind: 'fighter', skill: 0.6, bearing: -65, dist: 5100, alt: 2100, name: 'バンディット3' },
        { kind: 'fighter', skill: 0.65, bearing: -80, dist: 4900, alt: 1900, name: 'バンディット4' },
        { kind: 'fighter', skill: 0.7, bearing: -95, dist: 4600, alt: 2200, name: 'バンディット5' },
      ],
    },
    {
      delay: 4,
      radio: [[AWACS, '右上空に赤い尾翼を確認。ヴァイパーと随伴機2機だ！']],
      enemies: [
        { kind: 'fighter', skill: 0.75, bearing: 40, dist: 5000, alt: 3600, name: 'バンディット6' },
        { kind: 'fighter', skill: 0.75, bearing: 70, dist: 5000, alt: 3600, name: 'バンディット7' },
        { kind: 'ace', skill: 0.95, bearing: 55, dist: 5500, alt: 4100, name: 'ヴァイパー' },
      ],
    },
  ],
};

export const SCORE = { fighter: 1000, ace: 3000, timeBonusPerSec: 5, hpBonusPerPoint: 20 };

export function computeScore({ success, kills, aceKills, time, hp, timeLimit = MISSION.timeLimit }) {
  const fighters = kills - aceKills;
  let score = fighters * SCORE.fighter + aceKills * SCORE.ace;
  if (success) {
    score += Math.max(0, Math.round((timeLimit - time) * SCORE.timeBonusPerSec));
    score += Math.max(0, Math.round(hp)) * SCORE.hpBonusPerPoint;
  }
  return score;
}

export function rankFor(score, success) {
  if (!success) return '-';
  if (score >= 12500) return 'S';
  if (score >= 11000) return 'A';
  if (score >= 10000) return 'B';
  return 'C';
}

export function formatTime(sec) {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
