import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FlightMusic } from '../src/music.js';
import { MISSION, DUSK } from '../src/mission.js';

function harness(mission) {
  const ctx = {
    currentTime: 50, state: 'running',
    createGain: () => ({ connect: (destination) => destination, gain: {
      cancelScheduledValues() {}, setTargetAtTime() {}, setValueAtTime() {},
    } }),
  };
  const music = new FlightMusic(ctx, ctx.createGain(), null);
  const game = { mission, waveIndex: 0, waveTimer: 0 };
  const notes = [];
  music.schedule = (step, at, layer) => notes.push({ step, at, layer });
  music.reset(mission.dusk);
  return { ctx, music, game, notes };
}

test('BGMは停止中に予約せず、再開で先読みした音を重ねず、再挑戦は冒頭に戻る', () => {
  const { ctx, music, game, notes } = harness(MISSION);
  music.update(game, 1);
  assert.equal(notes.length, 0);
  music.setPlaying(true);
  music.update(game, 1);
  assert.deepEqual(notes.map((n) => n.step), [0]);
  ctx.currentTime += 0.2;
  music.update(game, 1);
  assert.deepEqual(notes.map((n) => n.step), [0, 1]);
  music.setPlaying(false);
  notes.length = 0;
  ctx.currentTime += 4;
  music.update(game, 1);
  assert.equal(notes.length, 0);
  music.setPlaying(true);
  ctx.currentTime += 0.15;
  music.update(game, 1);
  music.update(game, 1);
  assert.deepEqual(notes.map((n) => n.step), [1]);
  music.reset(false);
  music.setPlaying(true);
  music.update(game, 1);
  assert.equal(notes.at(-1).step, 0);
});

test('処理が遅れた分の音を飛ばし、波の間と最終波で編曲を切り替える', () => {
  const { ctx, music, game, notes } = harness(DUSK);
  music.setPlaying(true);
  music.update(game, 1);
  assert.equal(notes[0].layer, 0);
  game.waveTimer = 1;
  ctx.currentTime += 8.3;
  music.update(game, 1);
  assert.equal(notes.length, 2);
  assert.ok(notes[1].at >= ctx.currentTime);
  assert.equal(notes[1].layer, -1);
  game.waveTimer = 0;
  game.waveIndex = DUSK.waves.length - 1;
  ctx.currentTime += 0.32;
  music.update(game, 1);
  assert.equal(notes.at(-1).layer, 2);
});
