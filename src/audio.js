// 効果音: WebAudio で合成（音声ファイルなし）
export class AudioManager {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.t = 0;
  }

  /** ユーザー操作の中で呼ぶ（モバイルの自動再生制限対策） */
  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    comp.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.gain.value = this.enabled ? 0.8 : 0;
    this.master.connect(comp);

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
    this.tone = this.makeTone('square', 1000);
    this.alert = this.makeTone('square', 1700);
    this.warn = this.makeTone('triangle', 880);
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

  suspend() {
    if (this.ctx && this.ctx.state === 'running') this.ctx.suspend();
  }

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  }

  set(param, v, tc = 0.05) {
    param.setTargetAtTime(v, this.ctx.currentTime, tc);
  }

  burst({ dur = 0.3, gain = 0.5, type = 'lowpass', f0 = 2000, f1 = 200, q = 0.7, brown = false, delay = 0 }) {
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const s = ctx.createBufferSource();
    s.buffer = brown ? this.brown : this.noise;
    s.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + Math.min(0.02, dur * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(this.master);
    s.start(t, Math.random() * 1.5);
    s.stop(t + dur + 0.05);
  }

  blip(freq, dur = 0.08, gain = 0.15, type = 'sine', delay = 0) {
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  click() {
    if (!this.ctx) return;
    this.blip(1300, 0.05, 0.08, 'square');
  }

  onEvents(events, game, listener) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const p = game.player;
    let gunPlayed = 0;
    for (const e of events) {
      switch (e.type) {
        case 'wave':
          if (e.index > 0) {
            this.blip(523, 0.22, 0.12, 'triangle');
            this.blip(784, 0.32, 0.14, 'triangle', 0.12);
          }
          break;
        case 'missionEnd': {
          const notes = e.success ? [392, 523, 659, 784, 1047] : [392, 330, 262, 196];
          notes.forEach((hz, i) => this.blip(hz, 0.8, 0.16, 'triangle', 0.16 * i));
          break;
        }
        case 'gun':
          if (e.plane === p) {
            if (gunPlayed++ < 2) this.burst({ dur: 0.07, gain: 0.32, type: 'bandpass', f0: 1100, f1: 500, q: 1.2 });
          } else {
            const d = e.plane.pos.distanceTo(listener);
            if (d < 1500 && Math.random() < 0.5) this.burst({ dur: 0.06, gain: 0.25 / (1 + d / 250), type: 'bandpass', f0: 700, f1: 400, q: 1 });
          }
          break;
        case 'missileLaunch': {
          const d = e.missile.pos.distanceTo(listener);
          const g = e.player ? 0.6 : 0.5 / (1 + d / 400);
          this.burst({ dur: 1.1, gain: g, type: 'lowpass', f0: 3500, f1: 300, q: 0.5 });
          break;
        }
        case 'explode': {
          const d = e.pos.distanceTo(listener);
          const g = Math.min(1, (0.9 * (e.size || 1)) / (1 + d / 500));
          if (g > 0.01) {
            const delay = Math.min(1.5, d / 340);
            this.burst({ dur: 1.6, gain: g, type: 'lowpass', f0: 1400, f1: 60, q: 0.8, brown: false, delay });
            this.burst({ dur: 2.2, gain: g * 0.9, type: 'lowpass', f0: 300, f1: 40, q: 0.5, brown: true, delay });
          }
          break;
        }
        case 'hit':
          if (e.player) {
            this.burst({ dur: e.kind === 'missile' ? 0.9 : 0.12, gain: e.kind === 'missile' ? 0.9 : 0.35, type: 'lowpass', f0: 900, f1: 80 });
          } else if (e.byPlayer && e.kind === 'gun') {
            this.blip(2400, 0.03, 0.05, 'square');
          }
          break;
        case 'lock':
          this.blip(1500, 0.12, 0.12, 'square');
          break;
        case 'radio':
          this.blip(1900, 0.04, 0.05, 'sine');
          break;
        case 'kill':
          if (e.by === p) this.blip(660, 0.25, 0.12, 'triangle');
          break;
        default:
          break;
      }
    }
  }

  /** 毎フレーム: 連続音と警報 */
  update(dt, game, { active = true } = {}) {
    if (!this.ctx) return;
    this.t += dt;
    const p = game && game.player;
    if (!p || !p.alive || !active) {
      this.set(this.engineGain.gain, 0, 0.3);
      this.set(this.turbineGain.gain, 0, 0.3);
      this.set(this.windGain.gain, 0, 0.3);
      this.set(this.tone.g.gain, 0, 0.01);
      this.set(this.alert.g.gain, 0, 0.01);
      this.set(this.warn.g.gain, 0, 0.01);
      return;
    }
    const thr = p.boost ? 1 : p.brake ? 0.15 : 0.5;
    this.set(this.engineGain.gain, 0.25 + thr * 0.35, 0.2);
    this.set(this.engineFilter.frequency, 250 + thr * 500, 0.3);
    this.set(this.turbine.frequency, 260 + thr * 220, 0.4);
    this.set(this.turbineGain.gain, 0.012 + thr * 0.02, 0.3);
    const sp = Math.min(1, p.speed / 340);
    this.set(this.windGain.gain, 0.03 + sp * 0.1 + Math.min(0.15, Math.max(0, p.g - 3) * 0.02), 0.2);
    this.set(this.windFilter.frequency, 500 + sp * 900, 0.3);

    // ロックオン音
    const st = game.targeting;
    let tone = 0;
    if (st.locked) {
      tone = 0.06;
      this.tone.o.frequency.value = 1450;
    } else if (st.progress > 0) {
      tone = (this.t % 0.16) < 0.06 ? 0.05 : 0;
      this.tone.o.frequency.value = 1000;
    }
    this.set(this.tone.g.gain, tone, 0.005);

    // ミサイル警報 / ロックされている警告
    let al = 0, wn = 0;
    if (game.incoming.length) {
      const ph = this.t % 0.24;
      al = ph < 0.1 ? 0.09 : ph > 0.12 && ph < 0.22 ? 0.07 : 0;
      this.alert.o.frequency.value = ph < 0.12 ? 1750 : 1300;
    } else if (game.enemyLocking) {
      wn = (this.t % 0.5) < 0.12 ? 0.07 : 0;
    }
    this.set(this.alert.g.gain, al, 0.004);
    this.set(this.warn.g.gain, wn, 0.004);
  }
}
