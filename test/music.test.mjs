import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BattleMusic, THEMES } from '../src/music.js';

function harness() {
  const ctx = {
    currentTime: 50, state: 'running',
    createGain: () => ({ connect: (destination) => destination, gain: {
      value: 1, cancelScheduledValues() {}, setTargetAtTime() {}, setValueAtTime() {},
    } }),
  };
  const music = new BattleMusic(ctx, ctx.createGain(), null);
  const game = { time: 10, boss: null, chain: 0, enemies: [] };
  const notes = [];
  music.schedule = (step, at, layer) => notes.push({ step, at, layer, theme: music.theme.name });
  music.reset();
  return { ctx, music, game, notes };
}

test('BGMは停止中に予約せず、再開で先読みした音を重ねず、再挑戦は冒頭に戻る', () => {
  const { ctx, music, game, notes } = harness();
  music.update(game);
  assert.equal(notes.length, 0);
  music.setPlaying(true);
  music.update(game);
  assert.deepEqual(notes.map((n) => n.step), [0]);
  ctx.currentTime += 0.1;
  music.update(game);
  assert.deepEqual(notes.map((n) => n.step), [0, 1]);
  music.setPlaying(false);
  notes.length = 0;
  ctx.currentTime += 4;
  music.update(game);
  assert.equal(notes.length, 0);
  music.setPlaying(true);
  music.update(game);
  music.update(game);
  assert.deepEqual(notes.map((n) => n.step), [1]);
  music.reset();
  music.setPlaying(true);
  music.update(game);
  assert.equal(notes.at(-1).step, 0);
  assert.equal(notes.at(-1).theme, 'stage');
});

test('処理が遅れた分の音を飛ばし、ボスが出たら次の小節の頭からボス曲に切り替える', () => {
  const { ctx, music, game, notes } = harness();
  music.setPlaying(true);
  music.update(game);
  ctx.currentTime += 8.3;
  music.update(game);
  assert.ok(notes.length <= 3, '遅れた音をまとめて鳴らさない');
  assert.ok(notes.at(-1).at >= ctx.currentTime);

  game.boss = { phase: 'pods' };
  const before = notes.length;
  const bar = 16 * (15 / THEMES.stage.bpm);
  for (let i = 0; i < 40; i++) {
    ctx.currentTime += bar / 20;
    music.update(game);
  }
  const fresh = notes.slice(before);
  const first = fresh.findIndex((n) => n.theme === 'boss');
  assert.ok(first > 0, 'ボス曲に切り替わる');
  assert.equal(fresh[first].step, 0, '切り替えは小節の頭');
  assert.ok(fresh.slice(0, first).every((n) => n.theme === 'stage'));
  assert.ok(fresh.slice(first).every((n) => n.theme === 'boss'));
});

test('出だしは静かに始まり、中ボスがいると盛り上がる', () => {
  const { music, game } = harness();
  game.time = 1;
  assert.equal(music.layerFor(game), 0);
  game.time = 20;
  assert.equal(music.layerFor(game), 1);
  game.enemies = [{ kind: 'heavy', alive: true, removed: false }];
  assert.equal(music.layerFor(game), 2);
});

test('曲データ: 各小節に和音・ルート・旋律があり、旋律は小節からはみ出さない', () => {
  for (const th of Object.values(THEMES)) {
    assert.equal(th.roots.length, th.chords.length);
    assert.equal(th.roots.length, th.lead.length);
    assert.equal(th.bass.length, 16);
    for (const bar of th.lead) {
      for (const [at, midi, len] of bar) {
        assert.ok(at >= 0 && at + len <= 16, `${th.name}: ${at}+${len}`);
        assert.ok(midi >= 60 && midi <= 96);
      }
    }
  }
});
