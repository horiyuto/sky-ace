export class VoiceBus {
  constructor(ctx, destination) {
    this.ctx = ctx;
    this.destination = destination;
    this.open();
  }

  open() {
    this.output = this.ctx.createGain();
    this.output.connect(this.destination);
    this.sources = new Set();
  }

  play(source, envelope, at, until, offset) {
    const { output, sources } = this;
    envelope.connect(output);
    sources.add(source);
    source.onended = () => {
      sources.delete(source);
      if (output !== this.output && !sources.size) output.disconnect();
    };
    if (offset === undefined) source.start(at);
    else source.start(at, offset);
    source.stop(until);
  }

  clear(fade = 0.05) {
    if (!this.sources.size) return;
    const now = this.ctx.currentTime;
    this.output.gain.setTargetAtTime(0, now, fade / 5);
    for (const source of this.sources) source.stop(now + fade);
    this.open();
  }
}

/**
 * 単音。filter: { from, to, q, type, time } を渡すと、カットオフを from→to に動かすフィルターを通す
 * （ベースやシンセの「ビュン」と鳴る立ち上がりに使う）。
 */
export function tone(bus, {
  at = bus.ctx.currentTime, hz, endHz = hz, dur, gain, type = 'triangle', attack = 0.008, hold = 0, pan = 0, filter = null,
}) {
  const { ctx } = bus;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(hz, at);
  if (endHz !== hz) o.frequency.exponentialRampToValueAtTime(endHz, at + dur);
  if (filter) {
    const f = ctx.createBiquadFilter();
    f.type = filter.type || 'lowpass';
    f.Q.value = filter.q ?? 1;
    f.frequency.setValueAtTime(filter.from, at);
    if (filter.to !== undefined && filter.to !== filter.from) {
      f.frequency.exponentialRampToValueAtTime(filter.to, at + (filter.time ?? dur));
    }
    o.connect(f).connect(g);
  } else {
    o.connect(g);
  }
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(gain, at + attack);
  if (hold) g.gain.setValueAtTime(gain, at + attack + hold);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  let out = g;
  if (pan && ctx.createStereoPanner) {
    out = ctx.createStereoPanner();
    out.pan.value = pan;
    g.connect(out);
  }
  bus.play(o, out, at, at + dur + 0.01);
}

export function noiseBurst(bus, buffer, {
  at = bus.ctx.currentTime, dur, gain, type = 'lowpass', f0, f1, q = 0.7,
}) {
  const { ctx } = bus;
  const s = ctx.createBufferSource();
  s.buffer = buffer;
  s.loop = true;
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.Q.value = q;
  f.frequency.setValueAtTime(f0, at);
  f.frequency.exponentialRampToValueAtTime(f1, at + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(gain, at + Math.min(0.015, dur * 0.2));
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  s.connect(f).connect(g);
  bus.play(s, g, at, at + dur + 0.01, Math.random() * 1.5);
}
