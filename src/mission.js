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
