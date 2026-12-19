// 戦闘BGM: Web Audio でその場で合成する（音声ファイルなし・すべてオリジナルの曲）
// 16分音符単位で先読み予約する。ボスが現れたら次の小節の頭からボス曲に切り替える。
import { VoiceBus, tone, noiseBurst } from './synth.js';

const STEPS = 16;
const LOOKAHEAD = 0.12;
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);

export const MUSIC_LEVELS = { off: 0, low: 0.34, normal: 0.66, high: 1 };

const _ = null;

/** ステージ曲: E マイナー 150BPM。Em | C | D | Bm | Em | C | Am | B */
const STAGE = {
  name: 'stage',
  bpm: 150,
  roots: [40, 36, 38, 35, 40, 36, 33, 35],
  chords: [
    [64, 67, 71], [60, 64, 67], [62, 66, 69], [59, 62, 66],
    [64, 67, 71], [60, 64, 67], [57, 60, 64], [59, 63, 66],
  ],
  bass: [0, _, 0, 0, 12, _, 0, _, 0, _, 0, 0, 12, _, 7, _],
  stabs: [0, 6, 10],
  lead: [
    [[0, 76, 3], [3, 71, 1], [4, 76, 2], [6, 78, 2], [8, 79, 4], [12, 78, 2], [14, 76, 2]],
    [[0, 79, 6], [6, 76, 2], [8, 72, 4], [12, 76, 2], [14, 79, 2]],
    [[0, 81, 4], [4, 78, 2], [6, 74, 2], [8, 78, 2], [10, 81, 2], [12, 83, 2], [14, 81, 2]],
    [[0, 78, 8], [8, 74, 2], [10, 76, 2], [12, 78, 4]],
    [[0, 79, 3], [3, 78, 1], [4, 76, 2], [6, 71, 2], [8, 76, 2], [10, 79, 2], [12, 83, 4]],
    [[0, 84, 4], [4, 83, 2], [6, 79, 2], [8, 76, 4], [12, 79, 2], [14, 84, 2]],
    [[0, 81, 4], [4, 84, 2], [6, 83, 2], [8, 81, 2], [10, 79, 2], [12, 76, 4]],
    [[0, 75, 4], [4, 78, 4], [8, 83, 6]],
  ],
  alwaysLead: false,
};

/** ボス曲: E フリジア風 164BPM。Em | F | Em | F | C | D | B | B */
const BOSS = {
  name: 'boss',
  bpm: 164,
  roots: [40, 41, 40, 41, 36, 38, 35, 35],
  chords: [
    [64, 67, 71], [65, 69, 72], [64, 67, 71], [65, 69, 72],
    [60, 64, 67], [62, 66, 69], [59, 63, 66], [59, 63, 66],
  ],
  bass: [0, 0, 12, 0, 0, 0, 12, 0, 0, 0, 12, 0, 1, 0, 12, 0],
  stabs: [0, 3, 6, 10],
  lead: [
    [[0, 76, 2], [2, 76, 2], [4, 77, 2], [6, 76, 2], [8, 71, 4], [12, 72, 4]],
    [[0, 84, 4], [4, 81, 4], [8, 77, 4], [12, 76, 4]],
    [[0, 76, 2], [2, 79, 2], [4, 83, 4], [8, 81, 2], [10, 79, 2], [12, 79, 4]],
    [[0, 81, 6], [6, 79, 2], [8, 77, 4], [12, 72, 4]],
    [[0, 76, 4], [4, 79, 4], [8, 84, 6], [14, 83, 2]],
    [[0, 81, 4], [4, 78, 4], [8, 86, 4], [12, 84, 2], [14, 81, 2]],
    [[0, 78, 4], [4, 83, 4], [8, 87, 8]],
    [[0, 83, 12]],
  ],
  alwaysLead: true,
};

export const THEMES = { stage: STAGE, boss: BOSS };

export class BattleMusic {
  constructor(ctx, output, noise, volume = 'normal') {
    this.ctx = ctx;
    this.noise = noise;
    this.level = ctx.createGain();
    this.level.gain.value = MUSIC_LEVELS[volume] ?? MUSIC_LEVELS.normal;
    this.duck = ctx.createGain();
    this.duck.connect(this.level).connect(output);
    this.voices = new VoiceBus(ctx, this.duck);
    this.priority = 1;
    this.anchor = null;
    this.theme = null;
  }

  reset() {
    this.setPlaying(false);
    this.theme = STAGE;
    this.stepSeconds = 15 / STAGE.bpm;
    this.position = 0;
    this.priority = 1;
    this.duck.gain.cancelScheduledValues(this.ctx.currentTime);
    this.duck.gain.setValueAtTime(1, this.ctx.currentTime);
  }

  setVolume(level) {
    this.level.gain.setTargetAtTime(MUSIC_LEVELS[level] ?? MUSIC_LEVELS.normal, this.ctx.currentTime, 0.03);
  }

  setPlaying(on, fade) {
    const now = this.ctx.currentTime;
    if (on && this.theme && this.anchor === null) {
      this.anchor = now + 0.055 - this.position;
      this.next = Math.max(0, Math.ceil(this.position / this.stepSeconds - 1e-9));
    } else if (!on && this.anchor !== null) {
      this.position = Math.max(0, now - this.anchor);
      this.anchor = null;
      this.voices.clear(fade);
    }
  }

  /** 盛り上がり: 0 = 出だし（キックとベースだけ）、1 = 通常、2 = 中ボス・高チェイン */
  layerFor(game) {
    if (game.time < 3.2 && !game.boss) return 0;
    const heavy = game.enemies.some((e) => e.kind === 'heavy' && e.alive && !e.removed);
    return heavy || game.chain >= 5 ? 2 : 1;
  }

  update(game, priority = 1) {
    if (this.anchor === null || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    if (priority !== this.priority) {
      this.duck.gain.setTargetAtTime(priority, now, priority < this.priority ? 0.025 : 0.35);
      this.priority = priority;
    }
    // 処理落ちで遅れた音はまとめて鳴らさず飛ばす
    this.next = Math.max(this.next, Math.ceil((now - this.anchor) / this.stepSeconds - 1e-9));
    const want = game.boss && game.boss.phase !== 'dead' ? BOSS : STAGE;
    const layer = this.layerFor(game);
    while (this.anchor + this.next * this.stepSeconds < now + LOOKAHEAD) {
      const at = this.anchor + this.next * this.stepSeconds;
      if (this.next % STEPS === 0 && want !== this.theme) {
        // 小節の頭で曲を切り替え、新しい曲の1小節目から始める
        this.theme = want;
        this.stepSeconds = 15 / want.bpm;
        this.anchor = at;
        this.next = 0;
      }
      this.schedule(this.next, at, layer);
      this.next++;
    }
  }

  schedule(index, at, layer) {
    const th = this.theme;
    const step = this.stepSeconds;
    const v = this.voices;
    const noise = this.noise;
    const barNo = Math.floor(index / STEPS);
    const bar = barNo % th.roots.length;
    const cycle = Math.floor(barNo / th.roots.length);
    const s = index % STEPS;
    const root = th.roots[bar];
    const chord = th.chords[bar];
    const boss = th === BOSS;
    const play = (midi, len, gain, opt) => tone(v, { at, hz: hz(midi), dur: step * len, gain, ...opt });

    // ドラム
    if (s % 4 === 0 && (layer > 0 || s % 8 === 0)) {
      tone(v, { at, hz: 165, endHz: 42, dur: 0.17, gain: 0.34, type: 'sine', attack: 0.002 });
    }
    if (layer > 0 && (s === 4 || s === 12)) {
      noiseBurst(v, noise, { at, dur: 0.15, gain: 0.2, type: 'bandpass', f0: 2600, f1: 900, q: 0.8 });
      tone(v, { at, hz: 230, endHz: 150, dur: 0.08, gain: 0.07, attack: 0.002 });
    }
    if (layer > 0 && bar === th.roots.length - 1 && s >= 12) {
      noiseBurst(v, noise, { at, dur: 0.09, gain: 0.08 + (s - 12) * 0.025, type: 'bandpass', f0: 2200, f1: 1000, q: 0.8 });
    }
    if (s % 2 === 0) {
      const open = s % 4 === 2;
      noiseBurst(v, noise, { at, dur: open ? 0.06 : 0.03, gain: (open ? 0.07 : 0.04) * (layer > 0 ? 1 : 0.7), type: 'highpass', f0: 7400, f1: 6000 });
    }
    if (layer > 0 && bar === 0 && s === 0) {
      noiseBurst(v, noise, { at, dur: 1.4, gain: 0.08, type: 'highpass', f0: 5200, f1: 2800 });
    }

    // ベース（ノコギリ波をフィルターで絞る）
    const bn = th.bass[s];
    if (bn !== null) {
      play(root + bn, boss ? 0.9 : 1.6, boss ? 0.15 : 0.17, { type: 'sawtooth', attack: 0.004, filter: { from: boss ? 1100 : 1500, to: 150, q: 5 } });
    }

    // パッド（小節頭の和音を薄く伸ばす）
    if (s === 0) {
      chord.forEach((m, i) => play(m - 12, 15, 0.022, { type: 'sawtooth', attack: 0.25, hold: step * 8, pan: (i - 1) * 0.6, filter: { from: 1000, to: 700, q: 0.5 } }));
    }
    if (layer === 0) return;

    // コードの刻み
    if (th.stabs.includes(s)) {
      chord.forEach((m, i) => play(m, s === 0 ? 2.6 : 1.3, 0.032, { type: 'square', attack: 0.004, pan: (i - 1) * 0.5, filter: { from: 3400, to: 700, q: 1 } }));
    }

    // 主旋律（ステージ曲は8小節ごとに主旋律とアルペジオを交互に）
    const leadOn = th.alwaysLead || layer >= 2 || cycle % 2 === 1;
    if (leadOn) {
      const n = th.lead[bar].find(([w]) => w === s);
      if (n) {
        const [, midi, len] = n;
        const opt = { attack: 0.012, hold: step * len * 0.45, filter: { from: 4600, to: 1900, q: 2 } };
        tone(v, { at, hz: hz(midi), dur: step * len * 0.94, gain: 0.06, type: 'square', ...opt, pan: -0.15 });
        tone(v, { at, hz: hz(midi) * 1.006, dur: step * len * 0.94, gain: 0.05, type: 'sawtooth', ...opt, pan: 0.15 });
        if (layer >= 2 || boss) play(midi - 12, len * 0.9, 0.035, { type: 'triangle', attack: 0.02 });
      }
    }
    if (!leadOn || layer >= 2) {
      const order = [0, 1, 2, 1];
      play(chord[order[s % 4]] + 12, 0.9, leadOn ? 0.018 : 0.03, { type: 'triangle', attack: 0.003, pan: s % 8 < 4 ? -0.35 : 0.35 });
    }
  }
}
