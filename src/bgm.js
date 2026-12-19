// 収録BGM（bgm/*.mp3）の再生。面ごとに必要な曲（道中・ボス戦）だけを読み込み、
// 1曲を1本の音源で鳴らす（イントロのあとはループ区間を継ぎ目なく繰り返す）。ボスが現れたら次の小節の頭でボス曲へ切り替える。
// 読み込めないとき（file:// で開いた・通信失敗・時間切れ）は music.js の合成BGMで鳴らし、
// 遅れて読み込めたら小節の頭で収録BGMに切り替える。
import { BGM_TRACKS } from './bgm-tracks.js';
import { BattleMusic, MUSIC_LEVELS } from './music.js';

const BASE = 'bgm/';
/** 再生を始めたいのに曲が用意できていないとき、この秒数で合成BGMを先に鳴らす */
export const FALLBACK_AFTER = 1.5;
/** 収録BGMの音量。実測で合成BGMより約1dB大きい程度にそろえ、効果音を埋もれさせない */
export const FILE_GAIN = 0.44;
const LEAD = 0.08; // 切り替えの予約に必要な余裕（秒）
const XFADE = 0.1;

export function trackUrl(id) {
  const t = BGM_TRACKS[id];
  return t ? `${BASE}${t.file}?v=${t.hash}` : null;
}

function canFetch() {
  return typeof fetch === 'function' && typeof location !== 'undefined' && /^https?:$/.test(location.protocol);
}

// 圧縮されたままのデータ（1曲 1〜1.5MB）。リザルト画面などで先に取っておく
const bytes = new Map();
function fetchBytes(id) {
  let p = bytes.get(id);
  if (!p) {
    const url = trackUrl(id);
    p = url && canFetch()
      ? fetch(url).then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.arrayBuffer();
      })
      : Promise.reject(new Error('収録BGMを読み込めない環境です'));
    bytes.set(id, p);
    p.catch(() => bytes.delete(id)); // 失敗したら次の出撃でもう一度試す
  }
  return p;
}

/** 面の曲を先に取得しておく（デコードはしない）。boss: ボス曲も取るか */
export function prefetchBgm(music, { boss = true } = {}) {
  for (const id of [music?.track, boss && music?.bossTrack]) if (id && BGM_TRACKS[id] && canFetch()) fetchBytes(id).catch(() => {});
}

/** 曲の中の位置 t（秒）から、次の小節の頭（lead 秒以上先）までの位置を返す */
export function nextBarPosition(track, t, lead = LEAD) {
  const bar = (track.beats * 60) / track.bpm;
  const intro = track.intro ? track.intro.end : 0;
  const len = track.loop.end - track.loop.start;
  if (t + lead <= intro) return Math.ceil((t + lead) / bar - 1e-9) * bar;
  const lp = (((t - intro) % len) + len) % len;
  const k = Math.ceil((lp + lead) / bar - 1e-9) * bar;
  return t + (k - lp);
}

/** 曲の中の位置 t（秒）に当たるファイル上の位置（デコード後の遅れは含まない）。
 * ファイルは [イントロ][ループ頭+イントロの余韻][…ループ区間…] とひと続きで、ループ区間はループの phase 秒目から始まる */
export function fileOffset(track, t) {
  const ie = track.intro ? track.intro.end : 0;
  const phase = track.loop.phase || 0;
  if (track.intro && t < ie + phase) return track.intro.start + Math.max(0, t);
  const len = track.loop.end - track.loop.start;
  return track.loop.start + ((((t - ie - phase) % len) + len) % len);
}

/** デコード後の先頭の遅れ（MP3 のエンコーダー・デコーダーの遅延）を、最初に音が出る位置から推定する */
export function estimateDelay(channels, sampleRate, onset = 0) {
  const a = channels[0];
  const b = channels[1] || a;
  const limit = Math.min(a.length, Math.round(sampleRate * 0.3));
  let i = 0;
  while (i < limit && Math.abs(a[i]) <= 0.02 && Math.abs(b[i]) <= 0.02) i++;
  if (i >= limit) return 0;
  return Math.min(0.08, Math.max(0, i / sampleRate - onset));
}

/**
 * BattleMusic と同じ使い方: reset(music) / setVolume / setPlaying(on, fade) / update(game, priority)
 * music: ステージの { stage, boss, track, bossTrack }（stage/boss は合成BGM、track/bossTrack は収録BGM）
 */
export class MusicDirector {
  constructor(ctx, output, noise, volume = 'normal', { useFiles = true } = {}) {
    this.ctx = ctx;
    this.useFiles = useFiles;
    this.level = ctx.createGain();
    this.level.gain.value = MUSIC_LEVELS[volume] ?? MUSIC_LEVELS.normal;
    this.duck = ctx.createGain();
    this.trim = ctx.createGain();
    this.trim.gain.value = FILE_GAIN;
    this.duck.connect(this.trim).connect(this.level).connect(output);
    this.synth = new BattleMusic(ctx, output, noise, volume);
    this.tracks = new Map(); // 曲 → { state: 'loading'|'ready'|'error', data: { buffer, delay } }
    this.plays = []; // 鳴っている（またはフェード中の）収録BGM
    this.cur = null;
    this.gen = 0;
    this.priority = 1;
    this.playing = false;
    this.mode = 'synth';
    this.music = null;
  }

  // ---------- 読み込み ----------
  decode(ab) {
    return new Promise((resolve, reject) => {
      const p = this.ctx.decodeAudioData(ab, resolve, reject);
      if (p && typeof p.then === 'function') p.then(resolve, reject);
    });
  }

  load(id) {
    if (!id || !BGM_TRACKS[id]) return null;
    let e = this.tracks.get(id);
    if (!e) {
      e = { state: 'loading', data: null };
      e.promise = fetchBytes(id)
        .then((ab) => this.decode(ab.slice(0)))
        .then((buffer) => {
          const ch = [];
          for (let c = 0; c < Math.min(2, buffer.numberOfChannels); c++) ch.push(buffer.getChannelData(c));
          e.data = { buffer, delay: estimateDelay(ch, buffer.sampleRate, BGM_TRACKS[id].onset || 0) };
          e.state = 'ready';
        })
        .catch((error) => {
          e.state = 'error';
          console.warn(`BGM「${id}」を読み込めないため、合成BGMで鳴らします`, error);
        });
      this.tracks.set(id, e);
    }
    return e;
  }

  idFor(key) {
    return key === 'boss' ? this.music?.bossTrack : this.music?.track;
  }

  entry(key) {
    const id = this.idFor(key);
    return id ? this.tracks.get(id) : null;
  }

  ready(key) {
    return this.entry(key)?.state === 'ready';
  }

  failed(key) {
    const e = this.entry(key);
    return !this.useFiles || !this.idFor(key) || !BGM_TRACKS[this.idFor(key)] || e?.state === 'error';
  }

  // ---------- BattleMusic と同じ操作 ----------
  reset(music = {}) {
    this.stopFiles(0.05);
    this.synth.reset(music);
    this.synth.setPlaying(false);
    this.gen++;
    this.music = music;
    this.playing = false;
    this.saved = { key: 'stage', t: 0 };
    this.waitFrom = null;
    this.upgradeAt = null;
    this.priority = 1;
    this.duck.gain.cancelScheduledValues(this.ctx.currentTime);
    this.duck.gain.setValueAtTime(1, this.ctx.currentTime);
    // 別の面の曲は手放す（メモリ節約）
    for (const id of [...this.tracks.keys()]) if (id !== music.track && id !== music.bossTrack) this.tracks.delete(id);
    this.mode = this.useFiles && !this.failed('stage') ? 'wait' : 'synth';
    if (this.mode === 'wait') {
      const gen = this.gen;
      const first = this.load(music.track);
      // 道中の曲を先に、ボス曲はそのあとで
      first?.promise.then(() => {
        if (gen === this.gen) this.load(music.bossTrack);
      });
    }
  }

  setVolume(level) {
    this.level.gain.setTargetAtTime(MUSIC_LEVELS[level] ?? MUSIC_LEVELS.normal, this.ctx.currentTime, 0.03);
    this.synth.setVolume(level);
  }

  setPlaying(on, fade) {
    if (on === this.playing) return;
    this.playing = on;
    const now = this.ctx.currentTime;
    if (on) {
      if (this.mode === 'file' || this.mode === 'wait') {
        if (this.ready(this.saved.key)) this.startFile(this.saved.key, this.saved.t, now + 0.03);
        else {
          this.mode = 'wait';
          this.waitFrom = now;
        }
      } else {
        this.synth.setPlaying(true);
      }
      return;
    }
    if (this.mode === 'file' && this.cur) {
      this.saved = { key: this.cur.key, t: Math.max(0, now - this.cur.start) };
      this.stopFiles(fade ?? 0.04);
      this.mode = 'wait';
    }
    this.waitFrom = null;
    this.upgradeAt = null;
    this.synth.setPlaying(false, fade);
  }

  update(game, priority = 1) {
    if (!this.playing || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    if (priority !== this.priority) {
      this.duck.gain.setTargetAtTime(priority, now, priority < this.priority ? 0.025 : 0.35);
      this.priority = priority;
    }
    const bossOn = !!(game.boss && game.boss.phase !== 'dead');
    if (this.mode === 'wait') {
      const key = bossOn ? 'boss' : this.saved.key;
      if (this.ready(key)) {
        this.startFile(key, key === this.saved.key ? this.saved.t : 0, now + 0.03);
      } else if (this.failed(key) || (this.waitFrom !== null && now - this.waitFrom > FALLBACK_AFTER)) {
        // 間に合わない・読み込めない: 合成BGMで鳴らし、あとで用意できたら切り替える
        this.mode = 'synth';
        this.waitFrom = null;
        this.synth.setPlaying(true);
      }
      return;
    }
    if (this.mode === 'synth') {
      this.synth.update(game, priority);
      const key = bossOn ? 'boss' : 'stage';
      if (this.useFiles && this.ready(key) && this.synth.anchor !== null) this.upgrade(key, now);
      return;
    }
    // 収録BGM: ボスが現れたら次の小節の頭でボス曲へ（倒したあとは終わりまでボス曲のまま）
    if (bossOn && this.cur.key !== 'boss' && this.ready('boss')) {
      const track = BGM_TRACKS[this.cur.id];
      const t = now - this.cur.start;
      const at = this.cur.start + nextBarPosition(track, Math.max(0, t));
      this.fadeOut(this.cur, at);
      this.startFile('boss', 0, at);
    }
  }

  /** 合成BGMの小節の頭で収録BGMに切り替える */
  upgrade(key, now) {
    const s = this.synth;
    const bar = s.stepSeconds * 16;
    if (this.upgradeAt === null) {
      this.upgradeAt = s.anchor + Math.ceil((now + LEAD - s.anchor) / bar - 1e-9) * bar;
    }
    if (now >= this.upgradeAt - 0.03) {
      const at = Math.max(this.upgradeAt, now + 0.02);
      this.upgradeAt = null;
      s.setPlaying(false, 0.12);
      this.startFile(key, 0, at);
    }
  }

  // ---------- 収録BGMの再生 ----------
  startFile(key, t, at) {
    const id = this.idFor(key);
    const track = BGM_TRACKS[id];
    const { buffer, delay } = this.tracks.get(id).data;
    const ctx = this.ctx;
    const gain = ctx.createGain();
    gain.connect(this.duck);
    if (t > 0.05) {
      // 一時停止からの再開は短くフェードイン
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(1, at + 0.08);
    }
    const play = { id, key, start: at - t, gain, nodes: [] };
    // 1本の音源を曲の位置から鳴らし、ループ区間を繰り返す（イントロからループへもファイルの中でつながっている）
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.loopStart = track.loop.start + delay;
    src.loopEnd = track.loop.end + delay;
    src.connect(gain);
    src.start(at, fileOffset(track, t) + delay);
    play.nodes.push(src);
    src.onended = () => {
      gain.disconnect();
      this.plays = this.plays.filter((p) => p !== play);
    };
    this.plays.push(play);
    this.cur = play;
    this.mode = 'file';
    this.waitFrom = null;
  }

  fadeOut(play, at, fade = XFADE) {
    const g = play.gain.gain;
    g.cancelScheduledValues(at);
    g.setValueAtTime(1, at);
    g.linearRampToValueAtTime(0, at + fade);
    for (const n of play.nodes) n.stop(at + fade + 0.02);
  }

  stopFiles(fade = 0.05) {
    const now = this.ctx.currentTime;
    for (const p of this.plays) {
      const g = p.gain.gain;
      g.cancelScheduledValues(now);
      g.setValueAtTime(g.value, now);
      g.linearRampToValueAtTime(0, now + fade);
      for (const n of p.nodes) {
        try {
          n.stop(now + fade + 0.02);
        } catch { /* まだ始まっていない予約は stop だけで消える */ }
      }
    }
    this.plays = [];
    this.cur = null;
  }

  /** 確認用: いま鳴っている曲と位置 */
  status() {
    const now = this.ctx.currentTime;
    return {
      mode: this.mode,
      playing: this.playing,
      track: this.cur?.id ?? null,
      key: this.cur?.key ?? null,
      position: this.cur ? now - this.cur.start : null,
      sources: this.plays.reduce((n, p) => n + p.nodes.length, 0),
      loaded: [...this.tracks].map(([id, e]) => `${id}:${e.state}`),
    };
  }
}
