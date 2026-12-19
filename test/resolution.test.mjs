import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ResolutionController, pixelRatioRange, snapInterval } from '../src/render/resolution.js';

const HZ60 = 1000 / 60;

/** 垂直同期つきの描画: 1フレームの処理時間 work(ratio) を表示間隔の倍数に切り上げる */
function vsync(work, refresh = HZ60) {
  return Math.max(1, Math.ceil(work / refresh - 1e-9)) * refresh;
}

/** seconds 秒ぶんフレームを流し、倍率の変化を記録する */
function run(ctrl, seconds, frame) {
  let t = 0, i = 0;
  const changes = [];
  while (t < seconds * 1000) {
    const ms = frame(ctrl.ratio, i++, t);
    t += ms;
    const r = ctrl.sample(ms);
    if (r !== null) changes.push(r);
  }
  return changes;
}

test('解像度の範囲: CSS 1倍より下げず、高精細画面では端末の解像度まで使い、画素数の上限で抑える', () => {
  assert.deepEqual(pixelRatioRange({ dpr: 1, width: 1280, height: 720 }), { min: 1, max: 1 });
  const panel = pixelRatioRange({ dpr: 2.5, width: 389, height: 561 });
  assert.equal(panel.min, 1);
  assert.equal(panel.max, 2.5);
  const laptop = pixelRatioRange({ dpr: 2.5, width: 1536, height: 864 });
  assert.ok(laptop.max > 1.4 && laptop.max < 1.8, `${laptop.max}`);
  const phone = pixelRatioRange({ dpr: 3, width: 390, height: 844, touch: true });
  assert.equal(phone.min, 1);
  assert.ok(phone.max > 2.5 && phone.max < 3, `${phone.max}`);
  assert.deepEqual(pixelRatioRange({ dpr: 3, width: 390, height: 844, quality: 'low' }), { min: 1, max: 1 });
  assert.equal(pixelRatioRange({ dpr: 0.8, width: 1000, height: 600 }).min, 0.8);
});

test('リフレッシュ間隔は近い標準のレートに丸める', () => {
  assert.equal(snapInterval(16.9), 1000 / 60);
  assert.equal(snapInterval(8.2), 1000 / 120);
  assert.equal(snapInterval(20.3), 1000 / 50);
  assert.equal(snapInterval(27), 27);
});

test('読み込み直後や一時的な引っかかり、タブの切り替えでは解像度を下げない', () => {
  const c = new ResolutionController({ min: 1, max: 2.5 });
  // 読み込み直後: シェーダーのコンパイルで長いフレームが続く
  let changes = run(c, 1.2, (r, i) => (i % 3 === 0 ? 180 : 40));
  // その後は 60fps だが、ときどき 120ms の引っかかりが入る
  changes = changes.concat(run(c, 20, (r, i) => (i % 90 === 45 ? 120 : HZ60)));
  // タブを切り替えて戻る（rAF が止まっていた）
  changes = changes.concat(run(c, 0.02, () => 5000), run(c, 5, () => HZ60));
  assert.deepEqual(changes, []);
  assert.equal(c.ratio, 2.5);
});

test('描画が重いと段階的に下げ、負荷が減れば元の解像度まで戻す。CSS 1倍より下げない', () => {
  const c = new ResolutionController({ min: 1, max: 2.5 });
  let heavy = true, lowest = Infinity;
  const frame = (r) => {
    lowest = Math.min(lowest, r);
    return vsync(heavy ? 5 + 6 * r * r : 4 + 1.5 * r * r);
  };
  run(c, 30, frame);
  assert.ok(c.ratio >= 1.1 && c.ratio <= 1.45, `重いときの倍率 ${c.ratio}`);
  // 極端に重くても CSS 1倍が下限
  run(c, 20, (r) => {
    lowest = Math.min(lowest, r);
    return vsync(30 + 10 * r * r);
  });
  assert.ok(lowest >= 1, `${lowest}`);
  heavy = false;
  run(c, 60, frame);
  assert.equal(c.ratio, 2.5);
});
test('ぎりぎり重い解像度との間を行ったり来たりし続けず、使える解像度はできるだけ使う', () => {
  const c = new ResolutionController({ min: 1, max: 2.5 });
  // 倍率 1.9 を超えると 60fps を保てない
  let frames = 0, missed = 0, low = Infinity;
  const frame = (r) => {
    const ms = vsync(6 + 2.9 * r * r);
    frames++;
    if (ms > 20) missed++;
    low = Math.min(low, r);
    return ms;
  };
  run(c, 10, frame);
  frames = missed = 0;
  low = Infinity;
  const changes = run(c, 120, frame);
  assert.ok(missed / frames < 0.05, `60fps を外したフレーム ${(missed / frames * 100).toFixed(1)}%`);
  assert.ok(changes.length <= 16, `2分間の変更回数 ${changes.length}`);
  assert.ok(low >= 1.5, `最低倍率 ${low}`);
  assert.ok(c.ratio >= 1.6 && c.ratio <= 1.95, `${c.ratio}`);
});
test('解像度と関係なく30fpsに制限された端末では、下げても無駄と判断して解像度を戻す', () => {
  const c = new ResolutionController({ min: 1, max: 2.5 });
  run(c, 40, () => 1000 / 30);
  assert.equal(c.ratio, 2.5);
});

test('50Hz・120Hz の表示でも、60fps 前後で回っていれば解像度を下げない', () => {
  const c50 = new ResolutionController({ min: 1, max: 2.5 });
  assert.deepEqual(run(c50, 20, () => 20), []);
  const c120 = new ResolutionController({ min: 1, max: 2.5 });
  assert.deepEqual(run(c120, 20, (r, i) => (i % 2 ? 1000 / 120 : 1000 / 60)), []);
  // 120Hz の表示で 40fps まで落ちるなら下げる
  const slow = new ResolutionController({ min: 1, max: 2.5 });
  run(slow, 10, (r) => vsync(4 + 4.5 * r * r, 1000 / 120));
  assert.ok(slow.ratio < 2.5);
});

test('解像度と関係のないカクつきが続く環境では、下げても無駄と判断して高い解像度のまま保つ', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let c;
  // ほかのアプリの負荷などで、解像度に関係なく 4 フレームに 1〜2 回、2〜3 回分待たされる
  for (const p of [0.27, 0.44, 0.55]) {
    c = new ResolutionController({ min: 1, max: 2 });
    const jittery = () => (rnd() < p ? 33.3 + rnd() * 20 : 16.7 + rnd() * 1.5);
    run(c, 20, jittery);
    let below = 0, total = 0;
    run(c, 60, (r) => {
      const ms = jittery();
      total += ms;
      if (r < 2) below += ms;
      return ms;
    });
    assert.ok(below / total < (p > 0.5 ? 0.2 : 0.1), `遅いフレーム ${Math.round(p * 100)}%: 最大より低い倍率だった時間 ${(below / total * 100).toFixed(1)}%`);
    assert.equal(c.ratio, 2);
  }
  // 落ち着いたあとで本当に描画が重くなれば、ちゃんと下げる
  run(c, 30, () => HZ60);
  run(c, 20, (r) => vsync(5 + 6 * r * r));
  assert.ok(c.ratio < 2, `${c.ratio}`);
});