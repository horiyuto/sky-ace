// 効果音は Web Audio で合成。BGM は収録曲（bgm/*.mp3）を面ごとに読み込み、使えないときは合成BGMで鳴らす
import { MusicDirector, prefetchBgm } from './bgm.js';
import { VoiceBus, tone, noiseBurst } from './synth.js';

const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);

export class AudioManager {
  constructor({ enabled = true, musicVolume = 'normal', bgmFiles = true } = {}) {
    this.ctx = null;
    this.enabled = enabled;
    this.musicVolume = musicVolume;
    this.bgmFiles = bgmFiles;
    this.playing = false;
    this.stage = null;
    this.ending = false;
  }

  /** 次に遊びそうな面の曲を先に取得しておく（ユーザー操作の前でもよい） */
  prefetch(stage, options) {
    if (this.bgmFiles && stage) prefetchBgm(stage.music, options);
  }

  /** ユーザー操作の中で呼ぶ（モバイルの自動再生制限対策） */
  init() {
    if (this.ctx) {
      if (this.ctx.state !== 'running') this.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    let ctx;
    try {
      ctx = new AC();
    } catch (error) {
      console.warn('オーディオを開始できませんでした', error);
      return;
    }
    this.ctx = ctx;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    comp.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.gain.value = this.enabled ? 0.8 : 0;
    this.master.connect(comp);
    this.effects = new VoiceBus(ctx, this.master);
    this.ui = new VoiceBus(ctx, this.master);

    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.brown = ctx.createBuffer(1, len, ctx.sampleRate);
    const b = this.brown.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      b[i] = last * 3.5;
    }

    // エンジン: 低いうなり + 風
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineGain.connect(this.master);
    const en = this.loopSource(this.brown);
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 420;
    en.connect(this.engineFilter).connect(this.engineGain);
    this.hum = ctx.createOscillator();
    this.hum.type = 'sawtooth';
    this.hum.frequency.value = 62;
    const hf = ctx.createBiquadFilter();
    hf.type = 'lowpass';
    hf.frequency.value = 260;
    this.humGain = ctx.createGain();
    this.humGain.gain.value = 0;
    this.hum.connect(hf).connect(this.humGain).connect(this.master);
    this.hum.start();

    // 警告音（シールド低下・ロックオン中）
    this.alarm = this.makeTone('square', 880);
    this.lockBeep = this.makeTone('triangle', 1400);
    this.music = new MusicDirector(ctx, this.master, this.noise, this.musicVolume, { useFiles: this.bgmFiles });
    if (this.stage) {
      this.resetCues();
      this.music.reset(this.stage.music);
      this.music.setPlaying(this.playing && !this.ending);
    }
    if (ctx.state !== 'running') this.resume();
  }

  loopSource(buf) {
    const s = this.ctx.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    s.start();
    return s;
  }

  makeTone(type, freq) {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 3000;
    const g = this.ctx.createGain();
    g.gain.value = 0;
    o.connect(f).connect(g).connect(this.master);
    o.start();
    return { o, g };
  }

  setEnabled(on) {
    this.enabled = on;
    if (this.master) this.master.gain.setTargetAtTime(on ? 0.8 : 0, this.ctx.currentTime, 0.05);
  }

  setMusicVolume(level) {
    this.musicVolume = level;
    this.music?.setVolume(level);
  }

  suspend() {
    this.ctx?.suspend().catch((error) => console.warn('オーディオを一時停止できませんでした', error));
  }

  resume() {
    this.ctx?.resume().catch((error) => console.warn('オーディオを再開できませんでした', error));
  }

  set(param, v, tc = 0.05) {
    param.setTargetAtTime(v, this.ctx.currentTime, tc);
  }

  startStage(stage) {
    this.setPlaying(false);
    this.stage = stage;
    this.ending = false;
    this.resetCues();
    this.music?.reset(stage.music);
  }

  resetCues() {
    this.duckUntil = -Infinity;
    this.alarmTime = 0;
    this.lockTime = 0;
    this.killAt = -Infinity;
  }

  setPlaying(on) {
    if (this.playing === on) return;
    this.playing = on;
    this.music?.setPlaying(on && !this.ending);
    if (!on && this.ctx) {
      this.effects.clear();
      this.quiet();
      this.resetCues();
    }
  }

  quiet() {
    this.set(this.engineGain.gain, 0, 0.035);
    this.set(this.humGain.gain, 0, 0.035);
    this.set(this.alarm.g.gain, 0, 0.01);
    this.set(this.lockBeep.g.gain, 0, 0.01);
  }

  burst({ brown = false, ...options }) {
    noiseBurst(this.effects, brown ? this.brown : this.noise, options);
  }

  blip(freq, dur, gain, options) {
    tone(this.effects, { hz: freq, dur, gain, ...options });
  }

  click() {
    if (!this.ctx || !this.enabled) return;
    tone(this.ui, { hz: 1200, endHz: 950, dur: 0.065, gain: 0.095 });
  }

  /** まだ選べないステージを押したとき */
  deny() {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;
    for (const t of [0, 0.11]) tone(this.ui, { at: now + t, hz: 196, endHz: 175, dur: 0.1, gain: 0.07, type: 'square', filter: { from: 1400, to: 600 } });
  }

  /** 次のステージ解放（all: 全面クリア）。クリアのファンファーレの後に鳴らす */
  unlock(all = false) {
    if (!this.ctx || !this.enabled) return;
    const start = this.ctx.currentTime + 1.25;
    const seq = all ? [72, 76, 79, 84, 88, 91, 96] : [79, 84, 88, 91];
    seq.forEach((m, i) => {
      const at = start + i * 0.085;
      const last = i === seq.length - 1;
      tone(this.ui, { at, hz: hz(m), dur: last ? 0.9 : 0.2, gain: 0.06, type: 'square', attack: 0.004, hold: last ? 0.2 : 0, filter: { from: 5200, to: 2200, q: 1 } });
      tone(this.ui, { at, hz: hz(m + 12), dur: last ? 1.1 : 0.25, gain: 0.03, type: 'sine', attack: 0.003 });
    });
    if (all) {
      const at = start + seq.length * 0.085;
      for (const m of [60, 64, 67, 72]) tone(this.ui, { at, hz: hz(m), dur: 1.8, gain: 0.04, type: 'sawtooth', attack: 0.06, hold: 0.6, filter: { from: 2600, to: 900 } });
    }
  }

  boom(size, at, gain = 0.7) {
    const g = Math.min(0.9, gain * Math.min(size, 2.4));
    this.burst({ dur: 0.2, gain: g * 0.8, f0: 2600, f1: 260, at });
    this.burst({ dur: 0.9 + size * 0.5, gain: g, f0: 480, f1: 45, brown: true, at });
    this.blip(95, 0.4 + size * 0.15, g * 0.5, { endHz: 34, type: 'sine', at, attack: 0.003 });
  }

  fanfare(success) {
    const now = this.ctx.currentTime;
    if (success) {
      // 勝利: E5 G5 B5 → E6（オリジナルの短いファンファーレ）
      const seq = [[0, 76, 0.12], [0.13, 79, 0.12], [0.26, 83, 0.12], [0.39, 88, 1.1]];
      for (const [t, m, d] of seq) {
        this.blip(hz(m), d, 0.11, { type: 'square', at: now + t, attack: 0.01, hold: d * 0.5, filter: { from: 5000, to: 2000, q: 1 } });
        this.blip(hz(m) * 1.005, d, 0.08, { type: 'sawtooth', at: now + t, attack: 0.01, hold: d * 0.5, filter: { from: 4000, to: 1600, q: 1 } });
      }
      for (const m of [64, 67, 71, 76]) this.blip(hz(m), 1.6, 0.05, { type: 'sawtooth', at: now + 0.39, attack: 0.05, hold: 0.6, filter: { from: 2500, to: 900 } });
      this.blip(hz(40), 1.6, 0.2, { type: 'sawtooth', at: now + 0.39, attack: 0.01, hold: 0.5, filter: { from: 1200, to: 120, q: 4 } });
    } else {
      const seq = [[0, 71, 0.22], [0.24, 70, 0.22], [0.48, 67, 0.22], [0.72, 64, 1.2]];
      for (const [t, m, d] of seq) this.blip(hz(m), d, 0.1, { type: 'square', at: now + t, attack: 0.01, hold: d * 0.4, filter: { from: 2200, to: 600 } });
      this.blip(hz(40), 1.8, 0.18, { type: 'sawtooth', at: now + 0.72, attack: 0.02, hold: 0.4, filter: { from: 800, to: 90, q: 3 } });
    }
  }

  onEvents(events, game) {
    if (events.some((e) => e.type === 'missionEnd')) {
      this.ending = true;
      this.music?.setPlaying(false, 0.25);
    }
    if (!this.playing || !this.ctx || this.ctx.state !== 'running') return;
    const p = game.player;
    const now = this.ctx.currentTime;
    const near = (at) => Math.max(0.15, 1 - Math.abs(at.s - p.s) / 900);
    let shot = 0, hit = 0, enemyFire = 0, ping = 0, bomb = 0;
    for (const e of events) {
      switch (e.type) {
        case 'shot':
          if (shot++ === 0) {
            // レーザー: 高い音から一気に下がる
            this.blip(e.power >= 3 ? 1500 : 1900, 0.075, 0.055, { endHz: 420, type: 'square', attack: 0.002, filter: { from: 5200, to: 1200, q: 2 } });
            if (e.power >= 2) this.blip(980, 0.06, 0.04, { endHz: 300, type: 'sawtooth', attack: 0.002 });
          }
          break;
        case 'hit':
          if (e.by === 'shot' && hit++ === 0) this.blip(2600, 0.035, 0.05, { endHz: 1700, type: 'square', attack: 0.001 });
          break;
        case 'ping':
          if (ping++ === 0) this.blip(3300, 0.06, 0.05, { endHz: 2900, type: 'triangle', attack: 0.001 });
          break;
        case 'spark':
          if (ping++ === 0) this.burst({ dur: 0.05, gain: 0.08, type: 'highpass', f0: 4000, f1: 3000 });
          break;
        case 'enemyFire':
          if (enemyFire++ === 0) this.blip(620, 0.09, 0.035, { endHz: 260, type: 'square', attack: 0.002, filter: { from: 2000, to: 500 } });
          break;
        case 'lock':
          this.blip(900 + e.count * 140, 0.06, 0.09, { type: 'square', attack: 0.002, filter: { from: 4000, to: 2500 } });
          break;
        case 'missile':
          this.burst({ dur: 0.6, gain: 0.32, type: 'bandpass', f0: 500, f1: 2600, q: 0.7 });
          this.blip(180, 0.45, 0.08, { endHz: 520, type: 'sawtooth', attack: 0.01, filter: { from: 900, to: 2000 } });
          break;
        case 'explode':
          this.boom(e.size || 1, now, 0.55 * near(e.at));
          break;
        case 'kill': {
          if (e.kind === 'rocket') {
            this.boom(0.5, now, 0.35);
            break;
          }
          this.boom(e.big ? 2.2 : 0.8, now, (e.big ? 0.8 : 0.45) * near(e.at));
          if (now - this.killAt > 0.06) {
            // 撃墜の手応え: チェインが続くほど音が上がる
            this.killAt = now;
            const up = Math.min(e.chain || 1, 8) - 1;
            this.blip(hz(76 + up * 2), 0.09, 0.07, { type: 'square', attack: 0.002, filter: { from: 5000, to: 2000 } });
            this.blip(hz(83 + up * 2), 0.14, 0.06, { type: 'square', at: now + 0.06, attack: 0.002, filter: { from: 5000, to: 2000 } });
          }
          break;
        }
        case 'multi':
          [0, 0.07, 0.14, 0.21].forEach((t, i) => this.blip(hz(79 + i * 4), 0.12, 0.08, { type: 'square', at: now + t, attack: 0.003 }));
          break;
        case 'deflect':
          this.blip(2400, 0.14, 0.09, { endHz: 3200, type: 'sine', attack: 0.002 });
          break;
        case 'damage': {
          const heavy = e.cause === 'beam' || e.cause === 'crash';
          this.burst({ dur: heavy ? 0.55 : 0.28, gain: heavy ? 0.7 : 0.5, f0: 1500, f1: 90 });
          this.blip(heavy ? 240 : 330, 0.22, 0.14, { endHz: 70, type: 'sawtooth', attack: 0.002, filter: { from: 1800, to: 200 } });
          break;
        }
        case 'roll':
          this.burst({ dur: 0.5, gain: 0.22, type: 'bandpass', f0: 380, f1: 2200, q: 1.2 });
          break;
        case 'item': {
          const base = e.kind === 'repair' ? 72 : 76;
          [0, 4, 7, 12].forEach((iv, i) => this.blip(hz(base + iv), 0.12, 0.08, { type: 'square', at: now + i * 0.06, attack: 0.003, filter: { from: 5000, to: 2500 } }));
          break;
        }
        case 'notice':
          this.blip(1046, 0.09, 0.045, { type: 'sine', attack: 0.004 });
          this.blip(1568, 0.16, 0.045, { type: 'sine', at: now + 0.08, attack: 0.004 });
          break;
        case 'rocketLaunch':
          this.burst({ dur: 0.7, gain: 0.25, type: 'bandpass', f0: 300, f1: 1600, q: 0.8 });
          break;
        case 'bossWarning':
          // 警報: 2音を交互に（BGMを下げて目立たせる）
          this.duckUntil = now + 3.2;
          for (let i = 0; i < 6; i++) {
            this.blip(i % 2 ? 660 : 880, 0.42, 0.1, { type: 'square', at: now + i * 0.5, attack: 0.01, hold: 0.25, filter: { from: 2500, to: 1500 } });
          }
          break;
        case 'bossPhase':
          if (e.phase === 'core') {
            this.boom(1.6, now, 0.6);
            this.blip(hz(52), 1.2, 0.15, { endHz: hz(64), type: 'sawtooth', attack: 0.02, filter: { from: 600, to: 2500, q: 3 } });
          }
          break;
        case 'beamWarn':
          this.blip(220, 1.1, 0.08, { endHz: 1300, type: 'sawtooth', attack: 0.05, filter: { from: 600, to: 4000, q: 4 } });
          break;
        case 'wallWarn':
          // 横一文字のレーザー: 低い音から広がるうなり
          this.blip(140, 1.3, 0.07, { endHz: 760, type: 'sawtooth', attack: 0.08, filter: { from: 300, to: 2600, q: 6 } });
          this.blip(143, 1.3, 0.05, { endHz: 780, type: 'square', attack: 0.08, filter: { from: 300, to: 2200, q: 4 } });
          break;
        case 'launch':
          // 格納庫から艦載機が出る: 金属音と立ち上がるエンジン
          this.burst({ dur: 0.25, gain: 0.18, type: 'bandpass', f0: 1800, f1: 700, q: 3 });
          this.blip(260, 0.8, 0.07, { endHz: 900, type: 'sawtooth', attack: 0.05, filter: { from: 500, to: 2400, q: 2 } });
          break;
        case 'bombLaunch':
          if (bomb++ === 0) {
            const g = near(e.at);
            this.blip(95, 0.35, 0.16 * g, { endHz: 48, type: 'sine', attack: 0.004 });
            this.burst({ dur: 0.5, gain: 0.2 * g, f0: 900, f1: 120, brown: true });
          }
          break;
        case 'splash':
          if (ping++ === 0) this.burst({ dur: 0.35, gain: 0.09 * near(e.at), type: 'highpass', f0: 2400, f1: 900 });
          break;
        case 'geyser': {
          // 火柱: 地鳴りと噴き上がる音
          const g = near(e.at);
          this.burst({ dur: 1.1, gain: 0.45 * g, f0: 380, f1: 60, brown: true });
          this.burst({ dur: 0.8, gain: 0.16 * g, type: 'bandpass', f0: 400, f1: 2600, q: 0.9 });
          break;
        }
        case 'beam':
          this.burst({ dur: 0.9, gain: 0.35, type: 'lowpass', f0: 3000, f1: 400 });
          this.blip(110, 0.9, 0.14, { endHz: 70, type: 'sawtooth', attack: 0.01, filter: { from: 1500, to: 300 } });
          break;
        case 'bossDown':
          for (let i = 0; i < 4; i++) this.boom(2.4, now + i * 0.3, 0.7);
          break;
        case 'missionEnd':
          this.fanfare(e.success);
          break;
        default:
          break;
      }
    }
  }

  /** 毎フレーム: エンジン音・警告音・BGM */
  update(dt, game) {
    if (!this.playing || this.ctx?.state !== 'running') return;
    const p = game.player;
    if (!p.alive) {
      this.quiet();
      return;
    }
    const now = this.ctx.currentTime;
    const rolling = p.roll.t >= 0;
    this.set(this.engineGain.gain, this.ending ? 0.06 : 0.16 + (rolling ? 0.08 : 0), 0.15);
    this.set(this.engineFilter.frequency, 380 + Math.abs(p.vx) * 3 + Math.abs(p.vy) * 2, 0.2);
    this.set(this.humGain.gain, this.ending ? 0.01 : 0.035, 0.2);
    this.set(this.hum.frequency, 58 + Math.abs(p.vx) * 0.12, 0.2);
    if (this.ending) {
      this.set(this.alarm.g.gain, 0, 0.01);
      this.set(this.lockBeep.g.gain, 0, 0.01);
      return;
    }
    this.music.update(game, now < this.duckUntil ? 0.45 : 1);

    // シールドが少ないときの警告音
    const low = p.shield < 25;
    this.alarmTime = low ? this.alarmTime + dt : 0;
    const ph = this.alarmTime % 0.8;
    this.alarm.o.frequency.value = ph < 0.2 ? 990 : 740;
    this.set(this.alarm.g.gain, low && ph < 0.4 ? 0.035 : 0, 0.006);

    // ロックオン中の短い電子音
    this.lockTime = game.lockHeld ? this.lockTime + dt : 0;
    this.lockBeep.o.frequency.value = 1300 + game.locks.length * 90;
    this.set(this.lockBeep.g.gain, game.lockHeld && this.lockTime % 0.16 < 0.05 ? 0.03 : 0, 0.005);
  }
}
