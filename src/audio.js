// 効果音とフライト BGM: Web Audio で合成（音声ファイルなし）
import { FlightMusic } from './music.js';
import { VoiceBus, tone, noiseBurst } from './synth.js';

export class AudioManager {
  constructor({ enabled = true, musicVolume = 'normal' } = {}) {
    this.ctx = null;
    this.enabled = enabled;
    this.musicVolume = musicVolume;
    this.playing = false;
    this.mission = null;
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
    comp.threshold.value = -12;
    comp.ratio.value = 3;
    comp.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.gain.value = this.enabled ? 0.8 : 0;
    this.master.connect(comp);
    this.effects = new VoiceBus(ctx, this.master);
    this.ui = new VoiceBus(ctx, this.master);

    // ノイズバッファ
    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    // ブラウンノイズ（低音のゴォー）
    this.brown = ctx.createBuffer(1, len, ctx.sampleRate);
    const b = this.brown.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      b[i] = last * 3.5;
    }

    // エンジン: ブラウンノイズ + タービン音
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineGain.connect(this.master);
    const en = this.loopSource(this.brown);
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 400;
    en.connect(this.engineFilter).connect(this.engineGain);
    this.turbine = ctx.createOscillator();
    this.turbine.type = 'sawtooth';
    this.turbine.frequency.value = 300;
    const tf = ctx.createBiquadFilter();
    tf.type = 'bandpass';
    tf.frequency.value = 1200;
    tf.Q.value = 2;
    this.turbineGain = ctx.createGain();
    this.turbineGain.gain.value = 0;
    this.turbine.connect(tf).connect(this.turbineGain).connect(this.master);
    this.turbine.start();

    // 風切り音
    const wn = this.loopSource(this.noise);
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 800;
    this.windFilter.Q.value = 0.6;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    wn.connect(this.windFilter).connect(this.windGain).connect(this.master);

    // 警報音（ロックオン・ミサイル警報）
    this.tone = this.makeTone('triangle', 1000);
    this.alert = this.makeTone('triangle', 1700);
    this.warn = this.makeTone('triangle', 880);
    this.music = new FlightMusic(ctx, this.master, this.noise, this.musicVolume);
    if (this.mission) {
      this.resetCues();
      this.music.reset(this.mission.dusk);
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
    const g = this.ctx.createGain();
    g.gain.value = 0;
    o.connect(g).connect(this.master);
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

  startSortie(mission) {
    this.setPlaying(false);
    this.mission = mission;
    this.ending = false;
    this.resetCues();
    this.music?.reset(mission.dusk);
  }

  resetCues() {
    this.radioUntil = -Infinity;
    this.killAt = -Infinity;
    this.warningTime = 0;
    this.warningKind = 0;
    this.lockTime = 0;
  }

  setPlaying(on) {
    if (this.playing === on) return;
    this.playing = on;
    this.music?.setPlaying(on && !this.ending);
    if (!on && this.ctx) {
      this.effects.clear();
      this.quietFlight();
      this.resetCues();
    }
  }

  quietFlight() {
    this.set(this.engineGain.gain, 0, 0.035);
    this.set(this.turbineGain.gain, 0, 0.035);
    this.set(this.windGain.gain, 0, 0.035);
    this.quietWarnings();
  }

  quietWarnings() {
    this.set(this.tone.g.gain, 0, 0.01);
    this.set(this.alert.g.gain, 0, 0.01);
    this.set(this.warn.g.gain, 0, 0.01);
  }

  burst({ brown = false, ...options }) {
    noiseBurst(this.effects, brown ? this.brown : this.noise, options);
  }

  blip(hz, dur, gain, options) {
    tone(this.effects, { hz, dur, gain, ...options });
  }

  click() {
    if (!this.ctx || !this.enabled) return;
    tone(this.ui, { hz: 1200, endHz: 950, dur: 0.065, gain: 0.095 });
  }

  onEvents(events, game, listener) {
    if (events.some((e) => e.type === 'missionEnd')) {
      this.ending = true;
      this.music?.setPlaying(false, 0.22);
    }
    if (!this.playing || !this.ctx || this.ctx.state !== 'running') return;
    const p = game.player;
    const now = this.ctx.currentTime;
    let gunPlayed = 0;
    let enemyGunPlayed = 0;
    for (const e of events) {
      switch (e.type) {
        case 'wave':
          this.burst({ dur: 0.23, gain: 0.13, type: 'bandpass', f0: 360, f1: 1400 });
          this.blip(e.index ? 392 : 294, 0.24, 0.18);
          this.blip(e.index === game.mission.waves.length - 1 ? 784 : 587, 0.48, 0.21, { at: now + 0.16, attack: 0.03 });
          break;
        case 'missionEnd': {
          const notes = e.success ? [294, 370, 440, 587] : [392, 311, 233];
          notes.forEach((hz, i) => this.blip(hz, i === notes.length - 1 ? 1.35 : 0.55, 0.24, {
            at: now + 0.19 * i, attack: 0.04, hold: i === notes.length - 1 ? 0.43 : 0.14,
          }));
          this.blip(e.success ? 147 : 98, 1.65, 0.22, { type: 'sine', attack: 0.14, hold: 0.55, at: now + 0.32 });
          if (e.success) {
            this.blip(740, 1.1, 0.10, { at: now + 0.57, attack: 0.18, hold: 0.4 });
            this.blip(880, 1.1, 0.10, { at: now + 0.57, attack: 0.18, hold: 0.4 });
          }
          break;
        }
        case 'gun':
          if (e.plane === p) {
            if (gunPlayed++ < 2) {
              this.burst({ dur: 0.06, gain: 0.44, type: 'bandpass', f0: 1700 + Math.random() * 280, f1: 430, q: 1.2 });
              this.blip(152, 0.045, 0.16, { endHz: 54, type: 'sine', attack: 0.003 });
            }
          } else {
            const d = e.plane.pos.distanceTo(listener);
            if (d < 1500 && enemyGunPlayed++ < 2) {
              this.burst({ dur: 0.065, gain: 0.23 / (1 + d / 280), type: 'bandpass', f0: 850, f1: 320 });
            }
          }
          break;
        case 'missileLaunch': {
          const d = e.missile.pos.distanceTo(listener);
          const g = e.player ? 0.56 : 0.45 / (1 + d / 390);
          this.burst({ dur: 0.85, gain: g, type: 'bandpass', f0: 2900, f1: 400, q: 0.55 });
          this.blip(245, 0.37, g * 0.4, { endHz: 540, attack: 0.04 });
          break;
        }
        case 'explode': {
          const d = e.pos.distanceTo(listener);
          const g = Math.min(0.78, (0.77 * (e.size || 1)) / (1 + d / 450));
          if (g > 0.01) {
            const at = now + Math.min(1.25, d / 470);
            this.burst({ dur: 0.23, gain: g, f0: 2400, f1: 240, at });
            this.burst({ dur: 1.75, gain: g * 0.9, f0: 410, f1: 45, brown: true, at });
            this.blip(85, 0.48, g * 0.45, { endHz: 36, type: 'sine', at });
          }
          break;
        }
        case 'hit':
          if (e.player) {
            const heavy = e.kind === 'missile';
            this.burst({ dur: heavy ? 0.64 : 0.13, gain: heavy ? 0.72 : 0.34, f0: 1370, f1: 95 });
            this.blip(heavy ? 420 : 530, 0.15, heavy ? 0.25 : 0.13, { endHz: 120 });
          } else if (e.byPlayer) {
            this.blip(e.kind === 'gun' ? 2050 : 930, 0.1, 0.12, { endHz: e.kind === 'gun' ? 1420 : 1240 });
          }
          break;
        case 'lock':
          this.blip(1180, 0.085, 0.17);
          this.blip(1570, 0.24, 0.20, { at: now + 0.085 });
          break;
        case 'radio':
          if (now > this.radioUntil - 0.65) {
            this.burst({ dur: 0.15, gain: 0.30, type: 'bandpass', f0: 2500, f1: 1100, q: 1.3 });
            this.blip(980, 0.09, 0.14, { endHz: 840, type: 'sine' });
          }
          this.radioUntil = now + 0.9;
          break;
        case 'kill':
          if (e.by === p && (e.plane.kind === 'ace' || now - this.killAt > 0.18)) {
            this.killAt = now;
            this.blip(659, 0.22, 0.19);
            this.blip(988, 0.38, 0.18, { at: now + 0.11 });
            if (e.plane.kind === 'ace') this.blip(1319, 0.57, 0.20, { at: now + 0.22 });
          }
          break;
        default:
          break;
      }
    }
  }

  /** 毎フレーム: 連続音と警報 */
  update(dt, game) {
    if (!this.playing || this.ctx?.state !== 'running') return;
    const p = game.player;
    if (!p.alive) {
      this.quietFlight();
      return;
    }
    const thr = p.boost ? 1 : p.brake ? 0.15 : 0.5;
    this.set(this.engineGain.gain, (this.ending ? 0.08 : 0.18) + thr * 0.25, 0.2);
    this.set(this.engineFilter.frequency, 250 + thr * 500, 0.3);
    this.set(this.turbine.frequency, 260 + thr * 220, 0.4);
    this.set(this.turbineGain.gain, 0.012 + thr * 0.02, 0.3);
    const sp = Math.min(1, p.speed / 340);
    this.set(this.windGain.gain, 0.025 + sp * 0.08 + Math.min(0.12, Math.max(0, p.g - 3) * 0.018), 0.2);
    this.set(this.windFilter.frequency, 500 + sp * 900, 0.3);
    if (this.ending) {
      this.quietWarnings();
      return;
    }

    // 無線・警報を BGM より優先し、ミサイル警報中は自機のロック音も抑える。
    const incoming = game.incoming.length > 0;
    const st = game.targeting;
    this.music.update(game, incoming ? 0.2 : game.enemyLocking ? 0.34 : this.ctx.currentTime < this.radioUntil ? 0.32
      : st.locked || st.progress > 0 ? 0.62 : 1);
    const tracking = st.progress > 0 && !st.locked;
    const lockPulse = this.lockTime % 0.19 < 0.08;
    this.lockTime = tracking ? this.lockTime + dt : 0;
    this.tone.o.frequency.value = st.locked ? 1430 : 1020;
    this.set(this.tone.g.gain, incoming ? 0 : st.locked ? 0.048 : tracking && lockPulse ? 0.066 : 0, 0.008);

    // ミサイル警報 / ロックされている警告
    let al = 0, wn = 0;
    const warning = incoming ? 2 : game.enemyLocking ? 1 : 0;
    const ph = warning === this.warningKind ? this.warningTime : 0;
    this.warningKind = warning;
    this.warningTime = warning ? ph + dt : 0;
    if (incoming) {
      const pulse = ph % 0.32;
      al = pulse < 0.11 ? 0.19 : pulse >= 0.16 && pulse < 0.25 ? 0.16 : 0;
      this.alert.o.frequency.value = pulse < 0.16 ? 1720 : 1230;
    } else if (game.enemyLocking) {
      wn = ph % 0.55 < 0.15 ? 0.12 : 0;
    }
    this.set(this.alert.g.gain, al, 0.004);
    this.set(this.warn.g.gain, wn, 0.004);
  }
}
