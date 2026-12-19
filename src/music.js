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
  boss: true,
};

// ---- ステージ3〜6の曲。drums: 'rock'（既定）| 'four' | 'half' | 'break' | 'drive'、voice: 'square'（既定）| 'bell' | 'saw' ----

/** 雲海: D メジャー 156BPM。D | A | Bm | G | D | A | G | A（明るく伸びやか） */
const CLOUDS = {
  name: 'clouds',
  bpm: 156,
  roots: [38, 33, 35, 31, 38, 33, 31, 33],
  chords: [
    [62, 66, 69], [61, 64, 69], [62, 66, 71], [62, 67, 71],
    [62, 66, 69], [61, 64, 69], [62, 67, 71], [61, 64, 69],
  ],
  bass: [0, _, 12, _, 0, _, 12, 0, _, 0, 12, _, 0, _, 7, _],
  stabs: [0, 3, 6, 10, 13],
  lead: [
    [[0, 74, 2], [2, 76, 2], [4, 78, 4], [8, 81, 4], [12, 78, 2], [14, 76, 2]],
    [[0, 76, 6], [6, 73, 2], [8, 69, 4], [12, 73, 2], [14, 76, 2]],
    [[0, 78, 2], [2, 79, 2], [4, 81, 4], [8, 83, 4], [12, 81, 2], [14, 78, 2]],
    [[0, 79, 8], [8, 78, 2], [10, 76, 2], [12, 74, 4]],
    [[0, 74, 2], [2, 78, 2], [4, 81, 4], [8, 86, 4], [12, 85, 2], [14, 83, 2]],
    [[0, 85, 4], [4, 81, 4], [8, 76, 4], [12, 81, 4]],
    [[0, 83, 4], [4, 81, 2], [6, 79, 2], [8, 78, 4], [12, 79, 2], [14, 81, 2]],
    [[0, 81, 4], [4, 76, 4], [8, 73, 8]],
  ],
  alwaysLead: false,
  voice: 'bell',
};

/** 夜の都市: C マイナー 128BPM 4つ打ち。Cm | Ab | Eb | Bb | Cm | Ab | Fm | G */
const CITY = {
  name: 'city',
  bpm: 128,
  roots: [36, 32, 39, 34, 36, 32, 41, 31],
  chords: [
    [60, 63, 67], [60, 63, 68], [58, 63, 67], [58, 62, 65],
    [60, 63, 67], [60, 63, 68], [60, 65, 68], [59, 62, 67],
  ],
  bass: [0, 12, 0, 12, 0, 12, 0, 12, 0, 12, 0, 12, 0, 12, 0, 12],
  stabs: [2, 6, 10, 14],
  lead: [
    [[0, 72, 4], [4, 75, 2], [6, 79, 6], [12, 77, 2], [14, 75, 2]],
    [[0, 75, 6], [6, 72, 2], [8, 68, 4], [12, 72, 4]],
    [[0, 79, 4], [4, 82, 2], [6, 79, 2], [8, 75, 4], [12, 74, 2], [14, 75, 2]],
    [[0, 77, 8], [8, 74, 4], [12, 70, 4]],
    [[0, 72, 2], [2, 75, 2], [4, 79, 4], [8, 84, 6], [14, 82, 2]],
    [[0, 80, 4], [4, 79, 2], [6, 75, 2], [8, 72, 4], [12, 75, 4]],
    [[0, 77, 4], [4, 80, 4], [8, 84, 4], [12, 82, 2], [14, 80, 2]],
    [[0, 79, 6], [6, 77, 2], [8, 74, 2], [10, 71, 2], [12, 74, 4]],
  ],
  alwaysLead: false,
  drums: 'four',
  voice: 'saw',
  arpWave: 'square',
};

/** 戦艦・要塞戦: F# マイナー 158BPM。F#m | D | E | C# | F#m | D | Bm | C# */
const BOSS2 = {
  name: 'boss2',
  bpm: 158,
  roots: [42, 38, 40, 37, 42, 38, 35, 37],
  chords: [
    [61, 66, 69], [62, 66, 69], [59, 64, 68], [61, 65, 68],
    [61, 66, 69], [62, 66, 69], [62, 66, 71], [61, 65, 68],
  ],
  bass: [0, 0, 12, 0, 0, 12, 0, 0, 0, 0, 12, 0, 0, 12, 0, 12],
  stabs: [0, 3, 6, 8, 11, 14],
  lead: [
    [[0, 78, 2], [2, 81, 2], [4, 85, 4], [8, 83, 2], [10, 81, 2], [12, 80, 4]],
    [[0, 81, 6], [6, 78, 2], [8, 74, 4], [12, 78, 4]],
    [[0, 80, 2], [2, 83, 2], [4, 88, 4], [8, 86, 2], [10, 85, 2], [12, 83, 4]],
    [[0, 85, 8], [8, 80, 4], [12, 77, 4]],
    [[0, 78, 2], [2, 78, 2], [4, 81, 2], [6, 78, 2], [8, 85, 4], [12, 86, 4]],
    [[0, 86, 4], [4, 85, 2], [6, 83, 2], [8, 81, 4], [12, 78, 4]],
    [[0, 83, 4], [4, 86, 4], [8, 90, 6], [14, 88, 2]],
    [[0, 89, 4], [4, 85, 4], [8, 80, 8]],
  ],
  alwaysLead: true,
  boss: true,
  drums: 'drive',
};

/** 火山: D マイナー（フリジア風）140BPM ハーフタイム。Dm | Eb | Dm | C | Bb | C | Dm | A */
const VOLCANO = {
  name: 'volcano',
  bpm: 140,
  roots: [38, 39, 38, 36, 34, 36, 38, 33],
  chords: [
    [62, 65, 69], [63, 67, 70], [62, 65, 69], [60, 64, 67],
    [62, 65, 70], [60, 64, 67], [62, 65, 69], [61, 64, 69],
  ],
  bass: [0, _, _, 0, _, _, 0, _, 12, _, 0, _, 1, _, 0, _],
  stabs: [0, 3, 6],
  lead: [
    [[0, 74, 6], [6, 76, 2], [8, 77, 4], [12, 76, 2], [14, 74, 2]],
    [[0, 75, 8], [8, 74, 4], [12, 70, 4]],
    [[0, 74, 4], [4, 77, 4], [8, 81, 6], [14, 79, 2]],
    [[0, 79, 8], [8, 76, 4], [12, 72, 4]],
    [[0, 77, 4], [4, 79, 2], [6, 81, 2], [8, 82, 6], [14, 81, 2]],
    [[0, 79, 4], [4, 76, 4], [8, 84, 4], [12, 83, 4]],
    [[0, 81, 4], [4, 77, 2], [6, 74, 2], [8, 86, 6], [14, 84, 2]],
    [[0, 85, 8], [8, 81, 4], [12, 76, 4]],
  ],
  alwaysLead: false,
  drums: 'half',
};

/** 宇宙: A マイナー 148BPM ブレイクビーツ。Am | F | C | G | Am | F | Dm | E */
const SPACE = {
  name: 'space',
  bpm: 148,
  roots: [33, 29, 36, 31, 33, 29, 38, 40],
  chords: [
    [60, 64, 69], [60, 65, 69], [60, 64, 67], [59, 62, 67],
    [60, 64, 69], [60, 65, 69], [62, 65, 69], [59, 64, 68],
  ],
  bass: [0, _, _, 12, _, _, 0, _, 0, _, 12, _, _, 0, 7, _],
  stabs: [0, 10],
  lead: [
    [[0, 76, 4], [4, 72, 2], [6, 76, 2], [8, 81, 6], [14, 79, 2]],
    [[0, 77, 6], [6, 76, 2], [8, 72, 4], [12, 69, 4]],
    [[0, 79, 4], [4, 76, 2], [6, 79, 2], [8, 84, 6], [14, 83, 2]],
    [[0, 83, 8], [8, 79, 4], [12, 74, 4]],
    [[0, 81, 2], [2, 84, 2], [4, 88, 4], [8, 86, 2], [10, 84, 2], [12, 81, 4]],
    [[0, 84, 4], [4, 81, 4], [8, 77, 4], [12, 81, 4]],
    [[0, 86, 4], [4, 84, 2], [6, 81, 2], [8, 77, 4], [12, 81, 4]],
    [[0, 80, 6], [6, 83, 2], [8, 88, 8]],
  ],
  alwaysLead: false,
  drums: 'break',
  voice: 'bell',
  arpWave: 'square',
};

/** 最終決戦: A マイナー 170BPM。Am | Bb | Am | Bb | F | G | E | E */
const FINAL = {
  name: 'final',
  bpm: 170,
  roots: [33, 34, 33, 34, 29, 31, 40, 40],
  chords: [
    [60, 64, 69], [62, 65, 70], [60, 64, 69], [62, 65, 70],
    [60, 65, 69], [62, 67, 71], [59, 64, 68], [62, 64, 68],
  ],
  bass: [0, 0, 12, 0, 0, 0, 12, 0, 0, 0, 12, 0, 0, 12, 0, 12],
  stabs: [0, 3, 6, 10, 12],
  lead: [
    [[0, 81, 2], [2, 81, 2], [4, 82, 2], [6, 81, 2], [8, 76, 4], [12, 77, 4]],
    [[0, 86, 4], [4, 82, 4], [8, 77, 4], [12, 74, 4]],
    [[0, 76, 2], [2, 81, 2], [4, 84, 4], [8, 88, 2], [10, 86, 2], [12, 84, 4]],
    [[0, 86, 6], [6, 84, 2], [8, 82, 4], [12, 77, 4]],
    [[0, 81, 4], [4, 84, 4], [8, 89, 6], [14, 88, 2]],
    [[0, 86, 4], [4, 83, 4], [8, 91, 4], [12, 89, 2], [14, 86, 2]],
    [[0, 88, 4], [4, 83, 4], [8, 92, 8]],
    [[0, 88, 12], [12, 80, 4]],
  ],
  alwaysLead: true,
  boss: true,
  drums: 'drive',
  voice: 'saw',
};

export const THEMES = { stage: STAGE, boss: BOSS, clouds: CLOUDS, city: CITY, boss2: BOSS2, volcano: VOLCANO, space: SPACE, final: FINAL };
const DEFAULT_MUSIC = { stage: 'stage', boss: 'boss' };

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

  /** music: ステージの { stage, boss }（THEMES の名前）。省略時は1・2面の曲 */
  reset(music = DEFAULT_MUSIC) {
    this.setPlaying(false);
    this.themes = { stage: THEMES[music.stage] || STAGE, boss: THEMES[music.boss] || BOSS };
    this.theme = this.themes.stage;
    this.stepSeconds = 15 / this.theme.bpm;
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
    const want = game.boss && game.boss.phase !== 'dead' ? this.themes.boss : this.themes.stage;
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
    const boss = !!th.boss;
    const play = (midi, len, gain, opt) => tone(v, { at, hz: hz(midi), dur: step * len, gain, ...opt });

    // ドラム（drums: 曲ごとのリズム。'rock' が1・2面の基本形）
    const kit = th.drums || 'rock';
    const kick = () => tone(v, { at, hz: 165, endHz: 42, dur: 0.17, gain: 0.34, type: 'sine', attack: 0.002 });
    const snare = (gain = 0.2, dur = 0.15) => {
      noiseBurst(v, noise, { at, dur, gain, type: 'bandpass', f0: 2600, f1: 900, q: 0.8 });
      tone(v, { at, hz: 230, endHz: 150, dur: 0.08, gain: gain * 0.35, attack: 0.002 });
    };
    const hat = (open, gain) => noiseBurst(v, noise, { at, dur: open ? 0.06 : 0.03, gain, type: 'highpass', f0: 7400, f1: 6000 });
    const hatScale = layer > 0 ? 1 : 0.7;
    if (kit === 'rock') {
      if (s % 4 === 0 && (layer > 0 || s % 8 === 0)) kick();
      if (layer > 0 && (s === 4 || s === 12)) snare();
      if (s % 2 === 0) hat(s % 4 === 2, (s % 4 === 2 ? 0.07 : 0.04) * hatScale);
    } else if (kit === 'four') {
      // 4つ打ち: 裏拍のオープンハイハットと手拍子
      if (s % 4 === 0 && (layer > 0 || s % 8 === 0)) kick();
      if (layer > 0 && (s === 4 || s === 12)) noiseBurst(v, noise, { at, dur: 0.11, gain: 0.17, type: 'bandpass', f0: 1800, f1: 1100, q: 1.2 });
      if (s % 4 === 2) hat(true, 0.08 * hatScale);
      else if (layer > 0) hat(false, 0.025);
    } else if (kit === 'half') {
      // ハーフタイム: 重いキックと3拍目のスネア、終わりの小節はタムの連打
      if (s === 0 || (layer > 0 && (s === 7 || s === 10))) kick();
      if (layer > 0 && s === 8) snare(0.26, 0.24);
      if (s % 4 === 2) hat(true, 0.05 * hatScale);
      if (layer > 0 && bar === th.roots.length - 1 && s >= 12 && s % 2 === 0) {
        tone(v, { at, hz: 150 - (s - 12) * 18, endHz: 70, dur: 0.22, gain: 0.2, type: 'sine', attack: 0.003 });
      }
    } else if (kit === 'break') {
      // ブレイクビーツ: キックをずらし、16分のハイハットに強弱
      if (s === 0 || (layer > 0 && (s === 6 || s === 10))) kick();
      if (layer > 0 && (s === 4 || s === 12)) snare();
      if (layer > 0 && s === 15) snare(0.06, 0.06);
      if (layer > 0 || s % 2 === 0) hat(s === 2 || s === 10, (s % 2 === 0 ? 0.045 : 0.02) * hatScale);
    } else if (kit === 'drive') {
      // 8分の連打キックで追い立てる
      if (s % 2 === 0 && s !== 4 && s !== 12 && (layer > 0 || s % 8 === 0)) kick();
      if (layer > 0 && (s === 4 || s === 12)) snare(0.22);
      if (s % 4 === 2) hat(true, 0.07 * hatScale);
      else if (s % 2 === 1 && layer > 0) hat(false, 0.03);
    }
    if (layer > 0 && bar === th.roots.length - 1 && s >= 12 && kit !== 'half') {
      noiseBurst(v, noise, { at, dur: 0.09, gain: 0.08 + (s - 12) * 0.025, type: 'bandpass', f0: 2200, f1: 1000, q: 0.8 });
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
        if (th.voice === 'bell') {
          // ベル: 澄んだ立ち上がりと長めの余韻（雲海・宇宙）
          tone(v, { at, hz: hz(midi), dur: step * len * 1.25 + 0.12, gain: 0.075, type: 'triangle', attack: 0.004, pan: -0.12 });
          tone(v, { at, hz: hz(midi) * 2, dur: step * Math.min(len, 3), gain: 0.022, type: 'sine', attack: 0.003, pan: 0.18 });
        } else if (th.voice === 'saw') {
          // のこぎり波の厚いリード（都市・最終決戦）
          const opt = { attack: 0.01, hold: step * len * 0.5, filter: { from: 3200, to: 1300, q: 3 } };
          tone(v, { at, hz: hz(midi) * 0.996, dur: step * len * 0.95, gain: 0.05, type: 'sawtooth', ...opt, pan: -0.25 });
          tone(v, { at, hz: hz(midi) * 1.004, dur: step * len * 0.95, gain: 0.05, type: 'sawtooth', ...opt, pan: 0.25 });
        } else {
          const opt = { attack: 0.012, hold: step * len * 0.45, filter: { from: 4600, to: 1900, q: 2 } };
          tone(v, { at, hz: hz(midi), dur: step * len * 0.94, gain: 0.06, type: 'square', ...opt, pan: -0.15 });
          tone(v, { at, hz: hz(midi) * 1.006, dur: step * len * 0.94, gain: 0.05, type: 'sawtooth', ...opt, pan: 0.15 });
        }
        if (layer >= 2 || boss) play(midi - 12, len * 0.9, 0.035, { type: 'triangle', attack: 0.02 });
      }
    }
    if (!leadOn || layer >= 2) {
      const order = [0, 1, 2, 1];
      const wave = th.arpWave || 'triangle';
      const gain = (leadOn ? 0.018 : 0.03) * (wave === 'square' ? 0.6 : 1);
      play(chord[order[s % 4]] + 12, 0.9, gain, { type: wave, attack: 0.003, pan: s % 8 < 4 ? -0.35 : 0.35, filter: wave === 'square' ? { from: 2600, to: 900, q: 2 } : null });
    }
  }
}
