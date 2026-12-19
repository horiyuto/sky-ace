// 描画解像度の自動調整。DOM に依存しないので Node.js でテストできる。
//
// - 解像度の下限は CSS 1倍（端末の devicePixelRatio が 1 未満ならその値）。それより粗くはしない
// - 上限は端末の devicePixelRatio と、画面全体の画素数の上限で決める
// - 判定は表示のリフレッシュ間隔（60Hz なら約16.7ms）に対する相対値で行い、
//   読み込み直後・タブ復帰直後・一時的な引っかかり（長いフレーム）は数えない
// - 余裕が戻れば元の解像度へ段階的に戻す。一度重かった解像度への再挑戦は間隔を空ける

const STANDARD_HZ = [24, 30, 48, 50, 60, 72, 75, 90, 100, 120, 144, 165, 240];
const TARGET_MS = 1000 / 60;

/** 計測したフレーム間隔を近い標準リフレッシュレートの間隔に丸める */
export function snapInterval(ms) {
  let best = ms, err = Infinity;
  for (const hz of STANDARD_HZ) {
    const iv = 1000 / hz;
    const e = Math.abs(iv - ms) / iv;
    if (e < err) { err = e; best = iv; }
  }
  return err < 0.08 ? best : ms;
}

/** 描画倍率の範囲 { min, max }。quality: 'low' | 'auto' | 'high' */
export function pixelRatioRange({ dpr = 1, width = 1, height = 1, quality = 'auto', touch = false } = {}) {
  const floor = Math.min(1, dpr);
  if (quality === 'low') return { min: floor, max: floor };
  const css = Math.max(1, width * height);
  // 画面全体の描画画素数の上限（スマホは発熱と電池を考えて控えめ）
  const budget = quality === 'high' ? 6.5e6 : touch ? 2.6e6 : 3.7e6;
  const max = Math.max(floor, Math.min(dpr, Math.sqrt(budget / css)));
  return { min: quality === 'high' ? max : floor, max };
}

export class ResolutionController {
  constructor({ min = 1, max = 1, adaptive = true } = {}) {
    this.min = min;
    this.max = max;
    this.adaptive = adaptive;
    this.ratio = max;
    this.refresh = null; // 実測した表示のリフレッシュ間隔
    this.cap = null; // 解像度を下げても縮まらなかったフレーム間隔（省電力モードの30fps制限など）
    this.jitter = 0; // 解像度を下げても減らなかった遅いフレームの割合（ほかのアプリの負荷など、描画以外が原因のカクつき）
    this.target = TARGET_MS; // 目標のフレーム間隔: 60fps か、表示・端末側の上限のうち遅い方
    this.clock = 0;
    this.samples = [];
    this.windowMs = 0;
    this.hitches = 0;
    this.slow = 0;
    this.good = 0;
    this.failed = Infinity; // 重すぎた倍率
    this.retryAt = 0;
    this.backoff = 4000;
    this.drop = null; // 下げ始めたときの記録（下げても速くならないかの確認用）
    this.prevGood = null; // 直前に上げる前の倍率
    this.reset(1500);
  }

  setRange(min, max) {
    this.min = min;
    this.max = Math.max(min, max);
    this.ratio = this.max;
    this.failed = Infinity;
    this.backoff = 4000;
    this.drop = null;
    this.prevGood = null;
    this.reset(1000);
  }

  /** 読み込み直後・画面の復帰・ステージ切り替えの直後は、しばらく判定しない */
  reset(warmupMs = 1000) {
    this.samples.length = 0;
    this.windowMs = 0;
    this.hitches = 0;
    this.slow = 0;
    this.good = 0;
    this.warmup = warmupMs;
  }

  /** 1フレームの間隔 (ms)。倍率を変えるときは新しい倍率を返す */
  sample(ms) {
    if (!(ms > 0)) return null;
    this.clock += ms;
    if (!this.adaptive || this.max <= this.min) return null;
    if (ms > 250) {
      // タブを切り替えていた・長く止まっていた
      this.reset(1000);
      return null;
    }
    if (this.warmup > 0) {
      this.warmup -= ms;
      return null;
    }
    this.windowMs += ms;
    // シェーダーのコンパイルなどの一時的な引っかかりは数えない
    if (ms > Math.max(100, this.target * 4)) this.hitches++;
    else this.samples.push(ms);
    // 上げた直後は短い区間で判定して、重ければすぐ戻す
    if (this.windowMs < (this.prevGood !== null ? 500 : 1000)) return null;
    return this.evaluate();
  }

  evaluate() {
    const d = this.samples.sort((a, b) => a - b);
    const hitches = this.hitches;
    this.samples = [];
    this.windowMs = 0;
    this.hitches = 0;
    if (d.length < 8 || hitches > 4) return null;
    const q = (p) => d[Math.min(d.length - 1, Math.floor(p * d.length))];
    const median = q(0.5);
    // 速い方のフレーム間隔からリフレッシュ間隔を知る（50Hz の表示なら 20ms）。
    // 25ms より長い間隔は「60Hz で毎回1回待たされている」のと区別できないので使わない
    const fast = snapInterval(q(0.1));
    if (fast < 25 && (this.refresh === null || fast < this.refresh)) this.refresh = fast;
    if (this.cap !== null && median < this.cap * 0.75) this.cap = null;
    this.target = Math.max(TARGET_MS, this.refresh ?? 0, this.cap ?? 0);
    const slowFrac = d.filter((x) => x > this.target * 1.5).length / d.length;
    // 描画以外が原因のカクつきが分かっていれば、その分は差し引いて判定する。落ち着いてきたら少しずつ忘れる
    if (this.jitter > 0 && slowFrac < this.jitter * 0.5) this.jitter = this.jitter * 0.85 < 0.02 ? 0 : this.jitter * 0.85;
    // そういう環境では遅いフレームの割合はあてにならないので、速い方から 1/4 のフレーム間隔で判定する
    // （外からの引っかかりは遅いフレームを増やすだけだが、描画が重ければ全部のフレームが遅くなる）
    const noisy = this.jitter > 0;
    const typical = noisy ? q(0.25) : median;
    // 速いフレームは間に合っているのに遅いフレームが増えたなら、それも外からのカクつきとして覚え直す
    if (noisy && typical <= this.target * 1.12) this.jitter = Math.max(this.jitter, Math.min(0.8, slowFrac));
    const overloaded = typical > this.target * 1.3 || slowFrac > (noisy ? this.jitter + 0.25 : 0.2);
    const comfortable = typical <= this.target * 1.12 && (noisy || slowFrac <= 0.04);

    if (this.drop) {
      // 解像度を十分下げても速くならない → 重さの原因は解像度ではない（省電力モードの30fps制限など）。
      // 同じフレームレートなら高い解像度のほうがよいので、下げる前の倍率に戻す
      // たまたま1区間だけ良く見えることがあるので、2区間続けて速くなったら「効いた」とみなす
      const gained = typical < this.drop.median * 0.92 || slowFrac < this.drop.slowFrac * 0.7;
      if (gained) {
        if (++this.drop.gain >= 2) this.drop = null;
      } else if (overloaded && (this.ratio <= this.drop.from * 0.66 || this.ratio <= this.min)) {
        this.drop.gain = 0;
        if (++this.drop.noGain >= 2) {
          if (typical > this.target * 1.3) this.cap = snapInterval(typical);
          else this.jitter = Math.max(this.jitter, Math.min(0.6, slowFrac));
          const back = this.drop.from;
          this.drop = null;
          this.slow = this.good = 0;
          this.failed = Infinity;
          return this.apply(back);
        }
      }
    }

    if (overloaded) {
      this.good = 0;
      // 上げた直後に重くなったなら、すぐ元の倍率に戻す
      const justRaised = this.prevGood !== null;
      if ((justRaised || ++this.slow >= 2) && this.ratio > this.min) {
        this.slow = 0;
        this.failed = Math.min(this.failed, this.ratio);
        this.retryAt = this.clock + this.backoff;
        this.backoff = Math.min(30000, this.backoff * 2);
        if (!this.drop && !justRaised) this.drop = { from: this.ratio, median: typical, slowFrac, noGain: 0, gain: 0 };
        const next = justRaised ? this.prevGood : this.ratio * 0.8;
        this.prevGood = null;
        return this.apply(Math.max(this.min, next));
      }
      return null;
    }
    this.slow = 0;
    if (comfortable) {
      if (this.prevGood !== null) {
        // 上げてもうまく回った
        if (this.ratio >= this.failed * 0.98) this.failed = Infinity;
        this.backoff = 4000;
        this.prevGood = null;
      }
      if (++this.good >= 2 && this.ratio < this.max) {
        let next = Math.min(this.max, this.ratio * 1.15);
        // 以前重かった倍率へは待ち時間を空けてからその倍率だけを試す。それまではその少し手前まで
        if (next >= this.failed * 0.98) next = this.clock < this.retryAt ? Math.min(next, this.failed * 0.94) : Math.min(next, this.failed);
        if (next <= this.ratio * 1.02) return null;
        this.good = 0;
        this.prevGood = this.ratio;
        return this.apply(next);
      }
    } else {
      this.good = 0;
    }
    return null;
  }
  apply(ratio) {
    const r = Math.min(this.max, Math.max(this.min, ratio));
    if (Math.abs(r - this.ratio) < 0.005) return null;
    this.ratio = r;
    // 解像度を変えた直後のフレームは判定に使わない
    this.reset(300);
    return r;
  }
}
