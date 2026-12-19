import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noticeText } from '../src/hud.js';
import { STAGES } from '../src/stage.js';

const ids = new Set(['boss', 'core', 'checkpoint']);
for (const stage of STAGES) for (const ev of stage.script) if (ev.type === 'notice') ids.add(ev.id);

test('ステージで出る案内はすべて、PC・スティック・傾きの各操作向けの文になる', () => {
  for (const id of ids) {
    for (const opts of [{ touch: false }, { touch: true, mode: 'stick' }, { touch: true, mode: 'tilt' }]) {
      assert.ok(noticeText(id, opts).length > 0, `${id} ${JSON.stringify(opts)}`);
    }
  }
  assert.notEqual(noticeText('move', { touch: false }), noticeText('move', { touch: true, mode: 'tilt' }));
  assert.notEqual(noticeText('shoot', { touch: true }), noticeText('shoot', { touch: true, autoFire: true }));
});