import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProgress, PROGRESS_KEY } from '../src/progress.js';
import { createRecords } from '../src/records.js';
import { STAGES } from '../src/stage.js';

function memoryStorage(entries = []) {
  const disk = new Map(entries);
  return { disk, get: () => ({ getItem: (k) => disk.get(k) ?? null, setItem: (k, v) => disk.set(k, String(v)) }) };
}

const unlockedList = (p) => STAGES.map((_, i) => p.isUnlocked(i));

test('最初は1面だけ選べ、クリアするごとに次の面が1つずつ解放され、再読み込み後も続きから選べる', () => {
  const { get } = memoryStorage();
  const records = createRecords(get);
  const p = createProgress(STAGES, { getStorage: get, records });
  assert.deepEqual(unlockedList(p), [true, false, false, false, false, false]);
  assert.equal(p.nextIndex(), 0);

  const r1 = p.markCleared(0);
  assert.deepEqual(r1, { first: true, unlocked: [1], allClear: false, firstAllClear: false, saved: true });
  assert.deepEqual(p.markCleared(0).unlocked, [], '同じ面をもう一度クリアしても新しく開く面はない');
  assert.equal(p.nextIndex(), 1);

  const reloaded = createProgress(STAGES, { getStorage: get, records: createRecords(get) });
  assert.deepEqual(unlockedList(reloaded), [true, true, false, false, false, false]);
  assert.equal(reloaded.isCleared(0), true);
  assert.equal(reloaded.isCleared(1), false);
});

test('最終面まで順にクリアすると全面クリアになり、その知らせは最初の1回だけ', () => {
  const { get } = memoryStorage();
  const p = createProgress(STAGES, { getStorage: get });
  let last;
  STAGES.forEach((_, i) => { last = p.markCleared(i); });
  assert.deepEqual([last.unlocked, last.allClear, last.firstAllClear], [[], true, true]);
  assert.equal(p.markCleared(STAGES.length - 1).firstAllClear, false);
  assert.equal(p.clearedCount, STAGES.length);
  assert.equal(p.nextIndex(), STAGES.length - 1);
});

test('以前の版で2面だけクリアした記録は消えず、2面はクリア済み・3面が解放済みになる', () => {
  const { get, disk } = memoryStorage([['sky-ace-best:STAGE-2', '45210'], ['sky-ace-settings', '{"sound":false}']]);
  const records = createRecords(get);
  const p = createProgress(STAGES, { getStorage: get, records });
  assert.deepEqual(unlockedList(p), [true, true, true, false, false, false]);
  assert.equal(p.isCleared(0), false);
  assert.equal(p.isCleared(1), true);
  assert.equal(p.nextIndex(), 0, 'まだクリアしていない1面から');
  assert.equal(records.best(STAGES[1]), 45210);

  p.markCleared(2);
  assert.equal(disk.get('sky-ace-best:STAGE-2'), '45210');
  assert.deepEqual(JSON.parse(disk.get(PROGRESS_KEY)).cleared.sort(), ['STAGE-2', 'STAGE-3']);
  assert.equal(disk.get('sky-ace-settings'), '{"sound":false}');
});

test('保存データが壊れていても1面から遊べ、次のクリアで正しく書き直される', () => {
  const { get, disk } = memoryStorage([[PROGRESS_KEY, '{oops']]);
  const p = createProgress(STAGES, { getStorage: get });
  assert.deepEqual(unlockedList(p), [true, false, false, false, false, false]);
  p.markCleared(0);
  assert.deepEqual(JSON.parse(disk.get(PROGRESS_KEY)), { cleared: ['STAGE-1'] });
});

test('保存先が使えなくても、起動中はクリアした面の次を選べる（保存済みとは扱わない）', (t) => {
  t.mock.method(console, 'warn', () => {});
  const broken = () => { throw new Error('Storage unavailable'); };
  const p = createProgress(STAGES, { getStorage: broken, records: createRecords(broken) });
  assert.equal(p.isUnlocked(1), false);
  const r = p.markCleared(0);
  assert.equal(r.saved, false);
  assert.deepEqual(r.unlocked, [1]);
  assert.equal(p.refresh().isUnlocked(1), true);
});
