import { VoiceBus, tone, noiseBurst } from './synth.js';

const DAY = {
  bpm: 116,
  bass: [38, 35, 43, 45, 42, 35, 43, 45],
  chords: [
    [54, 57, 64], [54, 57, 62], [55, 59, 66], [55, 57, 62],
    [54, 57, 62], [54, 57, 64], [55, 59, 62], [55, 61, 64],
  ],
  melody: [
    [[0, 69, 3], [3, 74, 2], [6, 76, 2]],
    [[0, 78, 4], [4, 76, 1], [5, 74, 3]],
    [[0, 71, 2], [2, 74, 2], [4, 78, 4]],
    [[0, 76, 3], [3, 74, 1], [4, 69, 3]],
    [[0, 69, 2], [2, 74, 3], [5, 81, 3]],
    [[0, 78, 3], [3, 76, 2], [6, 74, 2]],
    [[0, 79, 3], [3, 78, 2], [5, 74, 3]],
    [[0, 76, 3], [4, 73, 2], [6, 76, 2]],
  ],
};

const DUSK = {
  bpm: 94,
  bass: [38, 34, 41, 36, 43, 34, 45, 45],
  chords: [
    [53, 57, 64], [53, 57, 62], [53, 57, 60], [55, 60, 62],
    [53, 58, 62], [53, 57, 62], [53, 57, 62], [52, 55, 61],
  ],
  melody: [
    [[1, 69, 3], [4, 72, 1], [6, 74, 2]],
    [[0, 77, 4], [5, 76, 1], [6, 74, 2]],
    [[0, 72, 5], [6, 69, 2]],
    [[1, 67, 3], [4, 74, 4]],
    [[0, 70, 3], [4, 74, 2], [6, 77, 2]],
    [[0, 81, 3], [4, 77, 2], [6, 74, 2]],
    [[0, 76, 3], [3, 77, 2], [6, 74, 2]],
    [[0, 73, 5], [6, 69, 2]],
  ],
};

const STEPS = 8;
const LOOKAHEAD = 0.15;
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);

const MUSIC_LEVELS = { off: 0, low: 0.34, normal: 0.66, high: 1 };

export class FlightMusic {
  constructor(ctx, output, noise, volume = 'normal') {
    this.ctx = ctx;
    this.noise = noise;
    this.level = ctx.createGain();
    this.level.gain.value = MUSIC_LEVELS[volume];
    this.duck = ctx.createGain();
    this.duck.connect(this.level).connect(output);
    this.voices = new VoiceBus(ctx, this.duck);
    this.priority = 1;
    this.anchor = null;
  }

  reset(dusk) {
    this.setPlaying(false);
    this.score = dusk ? DUSK : DAY;
    this.stepSeconds = 30 / this.score.bpm;
    this.position = 0;
    this.priority = 1;
    this.duck.gain.cancelScheduledValues(this.ctx.currentTime);
    this.duck.gain.setValueAtTime(1, this.ctx.currentTime);
  }

  setVolume(level) {
    this.level.gain.setTargetAtTime(MUSIC_LEVELS[level], this.ctx.currentTime, 0.03);
  }

  setPlaying(on, fade) {
    const now = this.ctx.currentTime;
    if (on && this.score && this.anchor === null) {
      this.anchor = now + 0.055 - this.position;
      this.next = Math.ceil(this.position / this.stepSeconds);
    } else if (!on && this.anchor !== null) {
      this.position = Math.max(0, now - this.anchor);
      this.anchor = null;
      this.voices.clear(fade);
    }
  }

  update(game, priority) {
    if (this.anchor === null || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    if (priority !== this.priority) {
      this.duck.gain.setTargetAtTime(priority, now, priority < this.priority ? 0.025 : 0.35);
      this.priority = priority;
    }
    // Drop missed notes instead of playing them in a burst after a slow frame.
    const step = this.stepSeconds;
    this.next = Math.max(this.next, Math.ceil((now - this.anchor) / step));
    const resting = game.waveTimer > 0;
    const layer = resting ? -1 : game.waveIndex === game.mission.waves.length - 1 ? 2 : game.waveIndex > 0 ? 1 : 0;
    while (this.anchor + this.next * step < now + LOOKAHEAD) {
      this.schedule(this.next, this.anchor + this.next * step, layer);
      this.next++;
    }
  }

  schedule(index, at, layer) {
    const { score, stepSeconds: step, voices } = this;
    const bar = Math.floor(index / STEPS) % score.chords.length;
    const beat = index % STEPS;
    const chord = score.chords[bar];
    const dusk = score === DUSK;
    const play = (midi, length, gain, options) => tone(voices, { at, hz: hz(midi), dur: step * length, gain, ...options });

    if (beat % 4 === 0) {
      chord.forEach((midi, i) => play(midi, 4.1, dusk ? 0.044 : 0.036, {
        type: i === 1 ? 'sine' : 'triangle', attack: 0.28, hold: step * 1.8, pan: (i - 1) * 0.55,
      }));
      play(score.bass[bar], layer < 0 ? 3.7 : 2.5, 0.12, { type: 'sine', attack: 0.04, hold: step * 1.3 });
    }
    const phrase = score.melody[bar].find(([when]) => when === beat);
    if (phrase && layer >= 0) {
      const [, midi, length] = phrase;
      play(midi, length * 0.94, dusk ? 0.10 : 0.115, { attack: 0.035, hold: step * length * 0.34 });
      if (layer === 2) play(midi - 12, length * 0.9, 0.075, { type: 'sine', attack: 0.055 });
    }
    if (beat % 2 === 1 || layer === 2) {
      play(chord[(beat + bar) % chord.length] + 12, 0.68, layer < 0 ? 0.024 : 0.043, {
        type: 'sine', pan: beat % 4 < 2 ? -0.5 : 0.5,
      });
    }
    if (layer < 0) return;
    if (beat === 0 || beat === (dusk ? 5 : 4) || (layer === 2 && beat === 7)) {
      tone(voices, { at, hz: 126, endHz: 43, dur: 0.19, gain: layer > 0 ? 0.16 : 0.095, type: 'sine' });
    }
    if (beat === 6 || (layer > 0 && beat === 2)) {
      noiseBurst(voices, this.noise, { at, dur: 0.12, gain: layer > 0 ? 0.18 : 0.085, type: 'bandpass', f0: 1600, f1: 450 });
    }
    if (layer === 2 && beat % 2 === 1) {
      noiseBurst(voices, this.noise, { at, dur: 0.06, gain: 0.11, type: 'highpass', f0: 5500, f1: 4300 });
    }
  }
}
