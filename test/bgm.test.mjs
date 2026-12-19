import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, statSync } from 'node:fs';
import { BGM_TRACKS } from '../src/bgm-tracks.js';
import { MusicDirector, nextBarPosition, estimateDelay, fileOffset, FALLBACK_AFTER } from '../src/bgm.js';
import { STAGES } from '../src/stage.js';

const barOf = (t) => (t.beats * 60) / t.bpm;

test('収録BGM: 各面の道中・ボス曲があり、イントロとループが小節の長さにそろい、前後に継ぎ目用の余白がある', () => {
  for (const st of STAGES) {
    for (const id of [st.music.track, st.music.bossTrack]) {
      const t = BGM_TRACKS[id];
      assert.ok(t, `${st.code}: ${id}`);
      assert.ok(existsSync(new URL(`../bgm/${t.file}`, import.meta.url)), t.file);
      assert.ok(statSync(new URL(`../bgm/${t.file}`, import.meta.url)).size < 2.2 * 1024 * 1024, `${t.file} は軽く`);
      assert.match(t.hash, /^[0-9a-f]{10}$/);
    }
  }
  for (const t of Object.values(BGM_TRACKS)) {
    const bar = barOf(t);
    assert.ok(Math.abs(t.loop.end - t.loop.start - t.loopBars * bar) < 1e-3, `${t.id} ループ長`);
    assert.ok(Math.abs(t.intro.end - t.intro.start - t.introBars * bar) < 1e-3, `${t.id} イントロ長`);
    assert.ok(Math.abs(t.loop.start - t.intro.end - t.loop.phase) < 1e-6, `${t.id} イントロのすぐあとにループの頭（余韻入り）が続く`);
    assert.ok(t.loop.phase >= 0.5, `${t.id} ループ区間の手前にループの続き`);
    assert.ok(t.loop.end + 0.5 <= t.duration, `${t.id} ループ区間のあとにループの続き`);
    assert.ok(t.loop.end - t.loop.start >= 30, `${t.id} は短い反復ではない`);
  }
});

test('曲の位置からファイルの位置へ: 1周目はファイルどおり、2周目からはループ区間の中を回る', () => {
  const t = { intro: { start: 0, end: 4 }, loop: { start: 7, end: 23, phase: 3 } };
  for (const x of [0, 2, 4, 5.5, 6.99, 7, 15, 19.5]) assert.ok(Math.abs(fileOffset(t, x) - x) < 1e-9, `1周目 ${x}`);
  assert.ok(Math.abs(fileOffset(t, 20) - 20) < 1e-9, '2周目の頭はループ区間の終わり近く（余韻なしのループ頭）');
  assert.ok(Math.abs(fileOffset(t, 23) - 7) < 1e-9, 'ループ区間の終わりで頭に戻る');
  assert.ok(Math.abs(fileOffset(t, 30) - 14) < 1e-9);
  const plain = { loop: { start: 0.5, end: 16.5, phase: 0 } };
  assert.ok(Math.abs(fileOffset(plain, 17) - 1.5) < 1e-9, 'イントロなし');
});

test('次の小節の頭: イントロ中もループ中も小節の区切りに合わせ、ループの継ぎ目をまたいでも正しい', () => {
  const t = { bpm: 120, beats: 4, intro: { start: 0, end: 4 }, loop: { start: 10, end: 26 } };
  assert.equal(nextBarPosition(t, 0.5), 2);
  assert.equal(nextBarPosition(t, 1.95), 4);
  assert.equal(nextBarPosition(t, 4.5), 6);
  // ループ中（長さ16秒）: 2周目の 21.9 秒 → ループ内 1.9 秒 → 次の区切りは 22 秒
  assert.ok(Math.abs(nextBarPosition(t, 21.9) - 22) < 1e-9);
  // ループの最後の小節 → ループの頭（2周目の始まり）。間に合わないほど近ければその次の小節
  assert.ok(Math.abs(nextBarPosition(t, 19.9) - 20) < 1e-9);
  assert.ok(Math.abs(nextBarPosition(t, 19.97) - 22) < 1e-9);
});

test('デコード後の遅れ: 最初に音が出る位置から推定し、おかしな値にはしない', () => {
  const sr = 48000;
  const a = new Float32Array(sr);
  a[1105] = 0.5;
  assert.ok(Math.abs(estimateDelay([a, a], sr, 0) - 1105 / sr) < 1e-9);
  assert.equal(estimateDelay([new Float32Array(sr)], sr, 0), 0);
  const b = new Float32Array(sr);
  b[100] = 0.5;
  assert.equal(estimateDelay([b], sr, 0.01), 0);
});

function harness({ ready = ['s1', 'boss'] } = {}) {
  const log = [];
  const param = () => ({ value: 1, cancelScheduledValues() {}, setValueAtTime() {}, setTargetAtTime() {}, linearRampToValueAtTime() {} });
  const ctx = {
    currentTime: 10, state: 'running',
    createGain: () => ({ connect: (d) => d, disconnect() {}, gain: param() }),
    createBufferSource: () => {
      const node = {
        loop: false, connect() {},
        start(when, offset, duration) { node.started = { when, offset, duration }; log.push(node); },
        stop(when) { node.stopped = when; },
      };
      return node;
    },
  };
  const music = new MusicDirector(ctx, ctx.createGain(), null);
  music.synth.schedule = () => {};
  const entries = {};
  for (const id of ['s1', 'boss']) {
    entries[id] = { state: ready.includes(id) ? 'ready' : 'loading', data: ready.includes(id) ? { buffer: {}, delay: 0.02 } : null, promise: new Promise(() => {}) };
    music.tracks.set(id, entries[id]);
  }
  const live = () => log.filter((n) => n.stopped === undefined);
  return { ctx, music, log, live, entries, game: { boss: null, time: 5, chain: 0, enemies: [] } };
}

const S1 = { stage: 'stage', boss: 'boss', track: 's1', bossTrack: 'boss' };

test('収録BGM: 1本の音源でイントロからループ区間へ進み、一時停止・再開・再挑戦で音を重ねない', () => {
  const { ctx, music, log, live, game } = harness();
  const t = BGM_TRACKS.s1;
  music.reset(S1);
  music.setPlaying(true);
  assert.equal(music.status().mode, 'file');
  assert.equal(log.length, 1, '1本だけ');
  const [src] = log;
  assert.ok(Math.abs(src.started.offset - (t.intro.start + 0.02)) < 1e-9, '曲の頭から');
  assert.equal(src.loop, true);
  assert.ok(Math.abs(src.loopStart - (t.loop.start + 0.02)) < 1e-9);
  assert.ok(Math.abs(src.loopEnd - (t.loop.end + 0.02)) < 1e-9);

  // ループに入って 5 秒のところで一時停止 → 再開はその位置から1つだけ
  ctx.currentTime = src.started.when + t.intro.end + 5;
  music.update(game);
  music.setPlaying(false);
  assert.equal(live().length, 0, '一時停止で止める');
  ctx.currentTime += 30;
  music.setPlaying(true);
  music.setPlaying(true);
  assert.equal(live().length, 1);
  assert.ok(Math.abs(live()[0].started.offset - (fileOffset(t, t.intro.end + 5) + 0.02)) < 1e-6);

  // 再挑戦: 冒頭から、前の音は残らない
  music.reset(S1);
  assert.equal(live().length, 0);
  music.setPlaying(true);
  assert.equal(live().length, 1);
});

test('収録BGM: ボスが現れたら次の小節の頭でボス曲に切り替え、元の曲はそこで止める', () => {
  const { ctx, music, live, game } = harness();
  const t = BGM_TRACKS.s1;
  music.reset(S1);
  music.setPlaying(true);
  const start = music.cur.start;
  ctx.currentTime = start + t.intro.end + 7.3;
  music.update(game);
  game.boss = { phase: 'pods' };
  const stageNodes = [...live()];
  music.update(game);
  const bar = barOf(t);
  const st = music.status();
  assert.equal(st.track, 'boss');
  const at = music.cur.start;
  assert.ok(at > ctx.currentTime);
  const pos = at - start - t.intro.end;
  assert.ok(Math.abs(pos / bar - Math.round(pos / bar)) < 1e-6, '小節の頭');
  assert.ok(stageNodes.every((n) => n.stopped >= at && n.stopped <= at + 0.2), '元の曲は切り替えの直後に止まる');
  const bossNodes = live().filter((n) => n.started.when >= at - 1e-9);
  assert.equal(bossNodes.length, 1, 'ボス曲は1本');
  music.update(game);
  assert.equal(music.status().track, 'boss', '二重に切り替えない');
  game.boss.phase = 'dead';
  music.update(game);
  assert.equal(music.status().track, 'boss', '倒したあとも終わりまでボス曲');
});

test('収録BGMが間に合わない・読み込めないときは合成BGMで鳴らし、用意できたら小節の頭で切り替える', () => {
  const { ctx, music, live, entries, game } = harness({ ready: [] });
  music.reset(S1);
  music.setPlaying(true);
  assert.equal(music.status().mode, 'wait');
  ctx.currentTime += FALLBACK_AFTER + 0.1;
  music.update(game);
  assert.equal(music.status().mode, 'synth');
  assert.ok(music.synth.anchor !== null, '合成BGMが鳴っている');
  entries.s1.state = 'ready';
  entries.s1.data = { buffer: {}, delay: 0 };
  for (let i = 0; i < 200 && music.status().mode !== 'file'; i++) {
    ctx.currentTime += 0.02;
    music.update(game);
  }
  assert.equal(music.status().mode, 'file');
  assert.equal(music.synth.anchor, null, '合成BGMは止める');
  assert.equal(live().length, 1);

  const failed = harness({ ready: [] });
  failed.music.reset(S1);
  failed.entries.s1.state = 'error';
  failed.music.setPlaying(true);
  failed.music.update(failed.game);
  assert.equal(failed.music.status().mode, 'synth', '読み込めなければすぐ合成BGM');

  const off = new MusicDirector(failed.ctx, failed.ctx.createGain(), null, 'normal', { useFiles: false });
  off.reset(S1);
  off.synth.schedule = () => {};
  off.setPlaying(true);
  assert.equal(off.status().mode, 'synth');
});
