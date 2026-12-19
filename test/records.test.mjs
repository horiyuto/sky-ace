import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRecords } from '../src/records.js';
import { STAGES } from '../src/stage.js';

const [STAGE1, STAGE2] = STAGES;

test('ステージごとにクリア時のベストを保持し、失敗・補助プレイ・同点では更新しない', () => {
  const disk = new Map([['sky-ace-settings', '{"sound":false}']]);
  const storage = () => ({ getItem: (key) => disk.get(key), setItem: (key, value) => disk.set(key, value) });
  const records = createRecords(storage);
  const clear = (score) => ({ success: true, score });
  assert.deepEqual(records.submit(STAGE1, clear(12000)), { best: 12000, previous: 0, improved: true, saved: true });
  assert.equal(records.submit(STAGE1, clear(12000)).improved, false);
  assert.equal(records.submit(STAGE1, clear(11900)).improved, false);
  assert.equal(records.submit(STAGE1, clear(15000), false).improved, false);
  assert.equal(records.submit(STAGE1, { success: false, score: 16000 }).improved, false);
  assert.equal(records.submit(STAGE1, clear(12700)).previous, 12000);
  assert.equal(records.best(STAGE2), 0);
  records.submit(STAGE2, clear(13500));
  const reloaded = createRecords(storage);
  assert.equal(reloaded.best(STAGE1), 12700);
  assert.equal(reloaded.best(STAGE2), 13500);
  assert.equal(disk.get('sky-ace-settings'), '{"sound":false}');
});

test('保存先がなくても起動中はステージベストを保持し、保存済みとは扱わない', (t) => {
  t.mock.method(console, 'warn', () => {});
  const storage = () => { throw new Error('Storage unavailable'); };
  const records = createRecords(storage);
  assert.deepEqual(records.submit(STAGE2, { success: true, score: 12500 }), {
    best: 12500, previous: 0, improved: true, saved: false,
  });
  assert.equal(records.best(STAGE2), 12500);
  assert.equal(records.best(STAGE1), 0);
});
