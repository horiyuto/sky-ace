"""Sky Ace BGM: 楽器（ノート列 → ステレオのステム）。すべて合成"""
import math
import zlib
import numpy as np
from scipy import signal
from engine import (SR, mtof, osc_saw, osc_pulse, osc_sine, osc_tri, fm_op, svf, onepole_lp, adsr, expdecay,
                    karplus, eq, butter, saturate, pan_gains, compress)


class Ctx:
    """描画先: 拍→サンプル変換と書き込み"""

    def __init__(self, bpm, n, seed=1):
        self.bpm = bpm
        self.spb = 60.0 / bpm
        self.n = n
        self.seed = seed

    def s(self, beats):
        return int(round(beats * self.spb * SR))

    def rng(self, *key):
        h = (zlib.crc32(repr(key).encode()) ^ (self.seed * 2654435761)) & 0xFFFFFFFF
        return np.random.default_rng(h)


def add(out, start, sig, pan=0.0):
    """out: (2, n)。sig: (n,) か (2, n)"""
    if start >= out.shape[1]:
        return
    if sig.ndim == 1:
        l, r = pan_gains(pan)
        sig = np.stack([sig * l, sig * r])
    m = min(sig.shape[1], out.shape[1] - start)
    if start < 0:
        sig = sig[:, -start:]
        m = min(sig.shape[1], out.shape[1])
        start = 0
    out[:, start:start + m] += sig[:, :m]


def vibrato(n, rate=5.5, depth_cents=10.0, delay=0.25, rng=None, phase=None):
    t = np.arange(n) / SR
    ph = phase if phase is not None else (rng.random() if rng is not None else 0.0)
    onset = np.clip((t - delay) / 0.35, 0, 1)
    wob = np.sin(2 * math.pi * (rate * t + ph))
    if rng is not None:
        drift = signal.lfilter([0.0008], [1, -0.9992], rng.standard_normal(n)) * 3.0
    else:
        drift = 0.0
    return 2 ** ((depth_cents * onset * wob + drift) / 1200)


# ---------------------------------------------------------------- シンセ

def supersaw(ctx, notes, *, voices=7, detune=14.0, cutoff=4200, env_amt=2.5, q=0.9, a=0.005, d=0.25, s=0.75, r=0.25,
             fa=0.003, fd=0.3, spread=0.8, vib=0.0, gain=0.22, pulse_mix=0.0, sub=0.0, key_track=0.5, release_cut=True):
    out = np.zeros((2, ctx.n))
    for k, nt in enumerate(notes):
        rng = ctx.rng('ss', nt.t, nt.p, k)
        start = ctx.s(nt.t)
        gate = max(1, ctx.s(nt.d))
        m = gate + int(r * SR) + 64
        f0 = float(mtof(nt.p))
        vel = nt.v
        env = adsr(m, gate, a, d, s, r)
        fenv = adsr(m, gate, fa, fd, 0.0, r * 0.8, curve=3.0)
        kt = (f0 / 261.6) ** key_track
        cut = np.minimum(cutoff * kt * (0.55 + 0.45 * vel) * (1 + env_amt * fenv), 19000)
        vb = vibrato(m, 5.3, vib, 0.3, rng) if vib > 0 else 1.0
        L = np.zeros(m)
        R = np.zeros(m)
        offs = np.linspace(-1, 1, voices) if voices > 1 else np.zeros(1)
        for i, o in enumerate(offs):
            cents = o * detune * (0.85 + 0.3 * rng.random())
            fr = f0 * 2 ** (cents / 1200) * vb * np.ones(m)
            w = osc_saw(fr, rng.random())
            if pulse_mix > 0:
                w = w * (1 - pulse_mix) + osc_pulse(fr, np.full(m, 0.5), rng.random()) * pulse_mix
            amp = 1.0 if abs(o) < 1e-6 else 0.78
            pl, pr = pan_gains(o * spread)
            L += w * pl * amp
            R += w * pr * amp
        if sub > 0:
            sw = osc_sine(f0 * 0.5 * np.ones(m), 0.0) * sub * 2
            L += sw
            R += sw
        L = svf(L, cut, q, 0, 0.0)
        R = svf(R, cut, q, 0, 0.0)
        g = gain * (0.35 + 0.65 * vel) / math.sqrt(voices) * env
        add(out, start, np.stack([L * g, R * g]))
    return out


def phrases(notes, legato_gap=0.02):
    """モノフォニックのフレーズに分ける（隙間が小さい音はつなげる）"""
    notes = sorted(notes, key=lambda n: n.t)
    groups = []
    cur = []
    for n in notes:
        if cur and n.t - (cur[-1].t + cur[-1].d) > legato_gap:
            groups.append(cur)
            cur = []
        cur.append(n)
    if cur:
        groups.append(cur)
    return groups


def mono_synth(ctx, notes, *, wave='supersaw', voices=5, detune=10.0, glide=0.045, cutoff=3800, env_amt=1.6, q=1.0,
               a=0.008, r=0.22, vib=12.0, vib_delay=0.28, gain=0.2, accent_env=0.35, drive=0.0, sub=0.0, pw=0.5,
               spread=0.6, octave_layer=0.0):
    """リード・ベース用のモノシンセ。同じフレーズ内はポルタメントでつなぐ"""
    out = np.zeros((2, ctx.n))
    for gi, ph in enumerate(phrases(notes)):
        rng = ctx.rng('mono', ph[0].t, gi)
        t0 = ph[0].t
        start = ctx.s(t0)
        end = ctx.s(ph[-1].t + ph[-1].d)
        m = end - start + int(r * SR) + 64
        gate = end - start
        pitch = np.zeros(m)
        vel = np.zeros(m)
        fenv = np.zeros(m)
        tk = np.arange(m)
        cur_p = ph[0].p
        for k, nt in enumerate(ph):
            s0 = ctx.s(nt.t) - start
            s1 = ctx.s(nt.t + nt.d) - start if k == len(ph) - 1 else ctx.s(ph[k + 1].t) - start
            s1 = min(max(s1, s0 + 1), m)
            seg = tk[s0:s1] - s0
            tau = max(1.0, glide * SR)
            pitch[s0:s1] = nt.p + (cur_p - nt.p) * np.exp(-seg / tau) if k > 0 else nt.p
            cur_p = nt.p
            vel[s0:s1] = nt.v
        last_end = ctx.s(ph[-1].t + ph[-1].d) - start
        pitch[last_end:] = ph[-1].p
        vel[last_end:] = ph[-1].v
        # 各音の頭でフィルターを開く（レガートでもアクセントをつける）
        fenv = np.zeros(m)
        for nt in ph:
            s0 = ctx.s(nt.t) - start
            seg = np.arange(m - s0)
            fenv[s0:] = np.maximum(fenv[s0:], (accent_env + (1 - accent_env) * (1 if nt is ph[0] else 0.55)) * np.exp(-seg / (0.18 * SR)))
        env = adsr(m, gate, a, 0.4, 0.85, r)
        vb = vibrato(m, 5.4, vib, vib_delay, rng) if vib > 0 else 1.0
        f = mtof(pitch) * vb
        L = np.zeros(m)
        R = np.zeros(m)
        if wave == 'supersaw':
            offs = np.linspace(-1, 1, voices)
            for o in offs:
                fr = f * 2 ** (o * detune * (0.85 + 0.3 * rng.random()) / 1200)
                w = osc_saw(fr, rng.random())
                pl, pr = pan_gains(o * spread)
                L += w * pl
                R += w * pr
            L /= math.sqrt(voices)
            R /= math.sqrt(voices)
        elif wave == 'square':
            w1 = osc_pulse(f * 2 ** (-4 / 1200), np.full(m, pw), rng.random())
            w2 = osc_pulse(f * 2 ** (4 / 1200), np.full(m, pw * 0.9 + 0.05), rng.random())
            L = w1 * 0.8 + w2 * 0.35
            R = w2 * 0.8 + w1 * 0.35
        elif wave == 'sawsq':
            w1 = osc_saw(f * 2 ** (-5 / 1200), rng.random())
            w2 = osc_pulse(f * 2 ** (5 / 1200), np.full(m, pw), rng.random())
            L = w1 * 0.75 + w2 * 0.45
            R = w2 * 0.75 + w1 * 0.45
        elif wave == 'bass':
            w1 = osc_saw(f, rng.random())
            w2 = osc_pulse(f * 2 ** (6 / 1200), np.full(m, 0.42), rng.random())
            L = R = w1 * 0.7 + w2 * 0.45
        elif wave == 'flute':
            w1 = osc_tri(f, 0.0)
            br = butter(rng.standard_normal(m), 'bandpass', [1500, 6000]) * 0.05
            L = R = w1 + br * (0.5 + 0.5 * env)
        if octave_layer > 0:
            ow = osc_saw(f * 2, rng.random()) * octave_layer
            L = L + ow
            R = R + ow
        if sub > 0:
            sw = osc_sine(f * (0.5 if wave != 'bass' else 1.0), 0.0) * sub
            L = L + sw
            R = R + sw
        cut = np.minimum(cutoff * (0.6 + 0.4 * vel) * (1 + env_amt * fenv), 18000)
        L = svf(L, cut, q, 0, drive)
        R = svf(R, cut, q, 0, drive)
        g = gain * env * (0.45 + 0.55 * vel)
        add(out, start, np.stack([L * g, R * g]))
    return out


def pluck_synth(ctx, notes, *, wave='saw', cutoff=900, env_amt=7.0, decay=0.22, q=1.4, r=0.12, gain=0.2, detune=8.0,
                pan=0.0, sustain=0.0):
    """アルペジオ用の短いシンセ"""
    out = np.zeros((2, ctx.n))
    for k, nt in enumerate(notes):
        rng = ctx.rng('pl', nt.t, nt.p, k)
        start = ctx.s(nt.t)
        gate = max(1, ctx.s(nt.d))
        m = gate + int(r * SR) + 64
        f0 = float(mtof(nt.p))
        env = adsr(m, gate, 0.002, decay * 2.2, sustain, r)
        fenv = np.exp(-np.arange(m) / (decay * SR))
        cut = np.minimum(cutoff * (1 + env_amt * fenv * (0.5 + 0.5 * nt.v)), 18000)
        fl = f0 * 2 ** (-detune / 1200) * np.ones(m)
        fr = f0 * 2 ** (detune / 1200) * np.ones(m)
        if wave == 'saw':
            L = osc_saw(fl, rng.random())
            R = osc_saw(fr, rng.random())
        else:
            L = osc_pulse(fl, np.full(m, 0.3), rng.random())
            R = osc_pulse(fr, np.full(m, 0.3), rng.random())
        L = svf(L, cut, q, 0, 0.0)
        R = svf(R, cut, q, 0, 0.0)
        g = gain * env * (0.4 + 0.6 * nt.v)
        sig = np.stack([L * g, R * g])
        if pan:
            pl, pr = pan_gains(pan)
            sig = np.stack([sig[0] * pl * 1.414, sig[1] * pr * 1.414])
        add(out, start, sig)
    return out


def pad(ctx, notes, *, cutoff=1800, a=0.6, r=1.2, gain=0.12, detune=12.0, pwm=True, lfo=0.25, bright=0.0):
    """やわらかいパッド（のこぎり波＋PWM、ゆっくり動くフィルター）"""
    out = np.zeros((2, ctx.n))
    for k, nt in enumerate(notes):
        rng = ctx.rng('pad', nt.t, nt.p, k)
        start = ctx.s(nt.t)
        gate = max(1, ctx.s(nt.d))
        m = gate + int(r * SR) + 64
        f0 = float(mtof(nt.p))
        env = adsr(m, gate, a, 1.0, 0.9, r)
        t = np.arange(m) / SR
        mod = 0.5 + 0.5 * np.sin(2 * math.pi * (lfo * t + rng.random()))
        cut = cutoff * (0.75 + 0.5 * mod) * (1 + bright * env)
        L = np.zeros(m)
        R = np.zeros(m)
        for i, c in enumerate((-detune, -detune / 3, detune / 3, detune)):
            fr = f0 * 2 ** (c / 1200) * np.ones(m)
            w = osc_saw(fr, rng.random())
            if pwm and i % 2 == 1:
                w = 0.5 * w + 0.6 * osc_pulse(fr, 0.5 + 0.35 * np.sin(2 * math.pi * (0.4 * t + rng.random())), rng.random())
            pl, pr = pan_gains((-0.8, -0.3, 0.3, 0.8)[i])
            L += w * pl
            R += w * pr
        L = svf(L, cut, 0.7, 0, 0.0)
        R = svf(R, cut, 0.7, 0, 0.0)
        g = gain * env * (0.5 + 0.5 * nt.v) / 2
        add(out, start, np.stack([L * g, R * g]))
    return out


def fm_keys(ctx, notes, *, kind='bell', gain=0.2, pan_spread=0.3):
    """FM: bell（ベル）, celesta（チェレスタ）, glock（グロッケン）, epiano（エレピ）"""
    out = np.zeros((2, ctx.n))
    presets = {
        'bell': dict(ratio=3.5, idx=4.0, idx_t=0.9, t60=2.8, fb=0.0, a=0.001),
        'celesta': dict(ratio=4.0, idx=2.2, idx_t=0.25, t60=1.6, fb=0.0, a=0.001),
        'glock': dict(ratio=3.0, idx=1.6, idx_t=0.12, t60=2.2, fb=0.0, a=0.0005),
        'epiano': dict(ratio=1.0, idx=2.5, idx_t=0.35, t60=2.4, fb=0.15, a=0.002),
    }
    P = presets[kind]
    for k, nt in enumerate(notes):
        rng = ctx.rng('fm', nt.t, nt.p, k)
        start = ctx.s(nt.t)
        gate = max(1, ctx.s(nt.d))
        m = int(min(P['t60'] * 1.1, max(nt.d * ctx.spb + 0.6, 0.6)) * SR) + gate // 4
        m = max(m, gate + int(0.25 * SR))
        f0 = float(mtof(nt.p))
        t = np.arange(m) / SR
        idx = P['idx'] * (0.4 + 0.6 * nt.v) * np.exp(-t / P['idx_t'])
        env = np.exp(-t * 6.9 / P['t60']) * np.minimum(1, t / P['a'])
        rel = np.ones(m)
        if gate < m:
            rel[gate:] = np.exp(-(np.arange(m - gate)) / (0.25 * SR))
        env *= rel
        w = fm_op(np.full(m, f0), P['ratio'], idx, 0.0, rng.random(), P['fb'])
        if kind == 'epiano':
            tine = fm_op(np.full(m, f0), 14.0, 0.6 * np.exp(-t / 0.05) * nt.v, 0.0, 0.0, 0.0)
            w = w + 0.25 * tine * np.exp(-t / 0.15)
        g = gain * (0.35 + 0.65 * nt.v)
        pan = ((nt.p % 12) / 11 - 0.5) * 2 * pan_spread
        add(out, start, w * env * g, pan)
    return out


# ---------------------------------------------------------------- オーケストラ（合成）

def strings(ctx, notes, *, art='sustain', section='violins', gain=0.12, a=None, r=None, voices=6, bright=1.0):
    """弦楽器セクション: 複数の弦を少しずつずらして重ね、ビブラートと胴鳴りの帯域を付ける"""
    out = np.zeros((2, ctx.n))
    sec = {
        'violins': dict(pan=-0.45, cut=5200, body=[(420, 1.2, 2.0), (2900, 1.4, 3.5)]),
        'violas': dict(pan=0.1, cut=3800, body=[(350, 1.2, 2.5), (2100, 1.4, 3.0)]),
        'celli': dict(pan=0.4, cut=2900, body=[(230, 1.2, 3.0), (1500, 1.4, 2.5)]),
        'basses': dict(pan=0.25, cut=1500, body=[(110, 1.0, 3.0), (800, 1.4, 1.5)]),
        'ensemble': dict(pan=0.0, cut=4600, body=[(320, 1.0, 2.0), (2600, 1.4, 3.0)]),
    }[section]
    if art == 'sustain':
        a = 0.16 if a is None else a
        r = 0.45 if r is None else r
    elif art == 'spiccato':
        a = 0.004 if a is None else a
        r = 0.06 if r is None else r
    elif art == 'marcato':
        a = 0.02 if a is None else a
        r = 0.2 if r is None else r
    for k, nt in enumerate(notes):
        rng = ctx.rng('str', section, nt.t, nt.p, k)
        start = ctx.s(nt.t)
        gate = max(1, ctx.s(nt.d))
        if art == 'spiccato':
            gate = min(gate, int(0.11 * SR))
        m = gate + int(r * SR) + 64
        f0 = float(mtof(nt.p))
        vel = nt.v
        if art == 'sustain':
            env = adsr(m, gate, a * (1.3 - 0.6 * vel), 0.5, 0.92, r)
        elif art == 'spiccato':
            env = adsr(m, gate, a, 0.07, 0.25, r, curve=3)
        else:
            env = adsr(m, gate, a, 0.18, 0.7, r)
        L = np.zeros(m)
        R = np.zeros(m)
        for i in range(voices):
            cents = (i - (voices - 1) / 2) * 3.2 + rng.normal(0, 2.0)
            vb = vibrato(m, 5.0 + rng.random() * 1.4, 7.0 + rng.random() * 6 if art != 'spiccato' else 0.0, 0.18 + rng.random() * 0.2, rng)
            fr = f0 * 2 ** (cents / 1200) * vb
            w = osc_saw(fr, rng.random())
            pp = (i / max(1, voices - 1) - 0.5) * 0.9
            pl, pr = pan_gains(pp)
            L += w * pl
            R += w * pr
        cut = sec['cut'] * bright * (0.55 + 0.45 * vel) * (1.0 + 0.6 * (adsr(m, gate, a * 0.7, 0.25, 0.0, r) if art != 'sustain' else 0.0))
        cut = np.minimum(np.ones(m) * cut, 16000)
        L = svf(L, cut, 0.6, 0, 0.0)
        R = svf(R, cut, 0.6, 0, 0.0)
        bow = butter(rng.standard_normal(m), 'bandpass', [2000, 7000]) * 0.04 * (env ** 2)
        if art != 'sustain':
            bow += butter(rng.standard_normal(m), 'bandpass', [1000, 6000]) * 0.18 * np.exp(-np.arange(m) / (0.012 * SR))
        g = gain * env * (0.4 + 0.6 * vel) / math.sqrt(voices)
        add(out, start, np.stack([(L + bow) * g, (R + bow) * g]))
    out = eq(out, [('hp', 45 if section in ('basses', 'celli') else 120, 0.7, 0)] + [('peak', f, q, gdb) for f, q, gdb in sec['body']] + [('lp', 11000, 0.7, 0)])
    pl, pr = pan_gains(sec['pan'])
    return np.stack([out[0] * pl * 1.414, out[1] * pr * 1.414])


def brass(ctx, notes, *, kind='horns', gain=0.14, a=None, r=0.18):
    """金管: 立ち上がりでフィルターが開く「ブラッ」とした音と、少し下からしゃくり上げる音程"""
    P = {
        'horns': dict(cut=900, peak=3.2, sus=1.8, a=0.045, pan=-0.2, voices=3, det=6, body=[(500, 1.0, 3.0)]),
        'trumpets': dict(cut=1500, peak=5.5, sus=3.0, a=0.025, pan=0.25, voices=3, det=5, body=[(1400, 1.2, 3.0)]),
        'trombones': dict(cut=700, peak=4.5, sus=2.2, a=0.035, pan=0.35, voices=3, det=5, body=[(320, 1.0, 3.0)]),
        'tuba': dict(cut=350, peak=3.0, sus=1.6, a=0.05, pan=0.15, voices=2, det=4, body=[(120, 1.0, 2.0)]),
        'synth': dict(cut=1300, peak=6.0, sus=2.6, a=0.012, pan=0.0, voices=4, det=9, body=[]),
    }[kind]
    out = np.zeros((2, ctx.n))
    att = P['a'] if a is None else a
    for k, nt in enumerate(notes):
        rng = ctx.rng('br', kind, nt.t, nt.p, k)
        start = ctx.s(nt.t)
        gate = max(1, ctx.s(nt.d))
        m = gate + int(r * SR) + 64
        f0 = float(mtof(nt.p))
        vel = nt.v
        t = np.arange(m) / SR
        scoop = 2 ** ((-35 * np.exp(-t / 0.035)) / 1200)
        env = adsr(m, gate, att, 0.35, 0.82, r)
        fen = adsr(m, gate, att * 1.2, 0.3, 0.0, r)
        L = np.zeros(m)
        R = np.zeros(m)
        for i in range(P['voices']):
            c = (i - (P['voices'] - 1) / 2) * P['det'] + rng.normal(0, 1.5)
            vb = vibrato(m, 5.2, 6.0, 0.45, rng)
            fr = f0 * 2 ** (c / 1200) * scoop * vb
            w = osc_saw(fr, rng.random()) * 0.8 + osc_pulse(fr, np.full(m, 0.45), rng.random()) * 0.3
            pl, pr = pan_gains((i / max(1, P['voices'] - 1) - 0.5) * 0.6)
            L += w * pl
            R += w * pr
        brightness = (0.5 + 0.8 * vel)
        cut = np.minimum(f0 * 0 + P['cut'] * brightness * (P['sus'] / 2 + (P['peak'] - P['sus'] / 2) * fen) * (f0 / 300) ** 0.35, 15000)
        L = svf(L, cut, 0.8, 0, 1.2)
        R = svf(R, cut, 0.8, 0, 1.2)
        g = gain * env * (0.35 + 0.65 * vel) / math.sqrt(P['voices'])
        add(out, start, np.stack([L * g, R * g]))
    if P['body']:
        out = eq(out, [('hp', 60, 0.7, 0)] + [('peak', f, q, gdb) for f, q, gdb in P['body']])
    pl, pr = pan_gains(P['pan'])
    return np.stack([out[0] * pl * 1.414, out[1] * pr * 1.414])


VOWELS = {
    'a': [(800, 80, 0.0), (1150, 90, -4), (2900, 120, -18), (3900, 130, -22), (4950, 140, -40)],
    'o': [(450, 70, 0.0), (800, 80, -9), (2830, 100, -16), (3800, 130, -20), (4950, 135, -38)],
    'u': [(325, 50, 0.0), (700, 60, -12), (2530, 170, -30), (3500, 180, -40), (4950, 200, -50)],
    'e': [(400, 60, 0.0), (1600, 80, -14), (2700, 120, -16), (3300, 150, -26), (4950, 200, -38)],
}


def choir(ctx, notes, *, vowel='a', gain=0.16, voices=5, a=0.28, r=0.6, breath=0.12):
    """合唱（母音のフォルマントで「アー」「オー」）"""
    out = np.zeros((2, ctx.n))
    form = VOWELS[vowel]
    for k, nt in enumerate(notes):
        rng = ctx.rng('ch', nt.t, nt.p, k)
        start = ctx.s(nt.t)
        gate = max(1, ctx.s(nt.d))
        m = gate + int(r * SR) + 64
        f0 = float(mtof(nt.p))
        env = adsr(m, gate, a, 0.6, 0.9, r)
        L = np.zeros(m)
        R = np.zeros(m)
        for i in range(voices):
            vb = vibrato(m, 4.6 + rng.random() * 1.2, 14 + rng.random() * 10, 0.2 + rng.random() * 0.3, rng)
            fr = f0 * 2 ** (rng.normal(0, 6) / 1200) * vb
            src = osc_pulse(fr, np.full(m, 0.12 + 0.05 * rng.random()), rng.random()) * 0.5 + osc_saw(fr, rng.random()) * 0.5
            src = onepole_lp(src, 3500.0)
            src += rng.standard_normal(m) * breath
            pl, pr = pan_gains((i / max(1, voices - 1) - 0.5) * 1.4)
            L += src * pl
            R += src * pr
        yl = np.zeros(m)
        yr = np.zeros(m)
        for fc, bw, gdb in form:
            qv = fc / bw
            gl = 10 ** (gdb / 20)
            yl += svf(L, np.full(m, fc), qv, 1, 0.0) * gl
            yr += svf(R, np.full(m, fc), qv, 1, 0.0) * gl
        g = gain * env * (0.45 + 0.55 * nt.v) / math.sqrt(voices) * 0.4
        add(out, start, np.stack([yl * g, yr * g]))
    return out


def timpani(ctx, notes, *, gain=0.5, pan=0.15):
    out = np.zeros((2, ctx.n))
    ratios = [1.0, 1.504, 1.742, 2.0, 2.245, 2.494, 2.8, 2.985]
    amps = [1.0, 0.55, 0.35, 0.3, 0.18, 0.12, 0.08, 0.05]
    decs = [1.9, 1.3, 1.0, 0.8, 0.6, 0.5, 0.4, 0.35]
    for k, nt in enumerate(notes):
        rng = ctx.rng('timp', nt.t, nt.p, k)
        start = ctx.s(nt.t)
        roll = nt.x.get('roll') if nt.x else None
        f0 = float(mtof(nt.p))
        if roll:
            # トレモロ: 16分より細かい連打を音量の山で
            dur = nt.d * ctx.spb
            hits = int(dur * 14)
            for h in range(hits):
                tt = nt.t + h / hits * nt.d
                v = nt.v * (0.45 + 0.55 * (h / hits) ** 1.5) * (0.85 + 0.15 * rng.random())
                sub = _timp_hit(f0, v, ratios, amps, decs, rng, short=True)
                add(out, ctx.s(tt), sub * gain * 0.55, pan)
        else:
            add(out, start, _timp_hit(f0, nt.v, ratios, amps, decs, rng) * gain, pan)
    return out


def _timp_hit(f0, v, ratios, amps, decs, rng, short=False):
    m = int((1.2 if short else 2.4) * SR)
    t = np.arange(m) / SR
    glide = 2 ** ((20 * np.exp(-t / 0.05)) / 1200)
    y = np.zeros(m)
    for rr, aa, dd in zip(ratios, amps, decs):
        y += aa * osc_sine(np.full(m, f0 * rr) * glide, rng.random()) * np.exp(-t / (dd * (0.45 if short else 1.0)))
    mallet = butter(rng.standard_normal(m), 'bandpass', [80, 1500]) * np.exp(-t / 0.012) * 0.9
    y = (y * 0.6 + mallet) * (0.3 + 0.7 * v)
    return y


def drum_hit(kind, v, rng):
    """ドラムの1打（モノラル、またはステレオ）"""
    if kind in ('kick', 'kick_e', 'kick_h'):
        m = int(0.6 * SR)
        t = np.arange(m) / SR
        top = {'kick': 115, 'kick_e': 150, 'kick_h': 125}[kind]
        low = {'kick': 48, 'kick_e': 44, 'kick_h': 52}[kind]
        f = low + (top - low) * np.exp(-t / 0.032) + 260 * np.exp(-t / 0.0035)
        body = osc_sine(f, 0.0) * np.exp(-t / (0.30 if kind != 'kick_h' else 0.22))
        click = butter(rng.standard_normal(m), 'bandpass', [2500, 9000]) * np.exp(-t / 0.0025) * 0.55
        beat = osc_sine(np.full(m, 1900.0), 0.0) * np.exp(-t / 0.004) * 0.25
        y = saturate(body * 1.6, 1.6) * 0.8 + click + beat
        if kind == 'kick_e':
            y = y * 0.85 + osc_sine(np.full(m, 46.0), 0.0) * np.exp(-t / 0.45) * 0.35 * np.minimum(1, t / 0.004)
        return y * (0.35 + 0.65 * v)
    if kind in ('snare', 'snare_g', 'snare_b'):
        m = int(0.7 * SR)
        t = np.arange(m) / SR
        tone = (osc_sine(np.full(m, 186.0) * (1 + 0.25 * np.exp(-t / 0.01)), 0.0) * np.exp(-t / 0.09) * 0.8
                + osc_sine(np.full(m, 334.0), 0.0) * np.exp(-t / 0.055) * 0.45)
        nz = rng.standard_normal(m)
        wires = butter(nz, 'bandpass', [1800, 9500]) * np.exp(-t / (0.16 if kind == 'snare' else 0.22)) * 1.1
        crack = butter(rng.standard_normal(m), 'highpass', 3000) * np.exp(-t / 0.006) * 0.7
        y = tone + wires + crack
        if kind == 'snare_g':
            gate = np.where(t < 0.19, 1.0, np.exp(-(t - 0.19) / 0.012))
            y = (y + butter(rng.standard_normal(m), 'bandpass', [900, 6000]) * 0.6 * np.exp(-t / 0.35)) * gate
        if kind == 'snare_b':
            y = y * 1.1 + osc_sine(np.full(m, 160.0), 0.0) * np.exp(-t / 0.15) * 0.5
        return saturate(y * (0.3 + 0.7 * v), 1.4)
    if kind == 'clap':
        m = int(0.5 * SR)
        t = np.arange(m) / SR
        nz = butter(rng.standard_normal(m), 'bandpass', [900, 4500])
        env = np.zeros(m)
        for o in (0.0, 0.009, 0.019, 0.03):
            s0 = int(o * SR)
            env[s0:] += np.exp(-(t[s0:] - o) / 0.006)
        env += np.exp(-np.maximum(t - 0.03, 0) / 0.12) * (t >= 0.03) * 0.6
        return nz * env * (0.3 + 0.7 * v) * 0.8
    if kind in ('hat_c', 'hat_o', 'hat_p'):
        dec = {'hat_c': 0.045, 'hat_o': 0.38, 'hat_p': 0.025}[kind]
        m = int((dec * 5 + 0.02) * SR)
        t = np.arange(m) / SR
        y = np.zeros(m)
        for f in (205.3, 304.4, 369.6, 522.7, 540.0, 800.0):
            y += osc_pulse(np.full(m, f * 2.6), np.full(m, 0.5), rng.random())
        y = butter(y, 'bandpass', [7000, 15000]) * 0.35 + butter(rng.standard_normal(m), 'highpass', 8000) * 0.5
        return y * np.exp(-t / dec) * (0.25 + 0.75 * v) * 0.6
    if kind in ('crash', 'ride', 'china', 'ride_bell', 'splash'):
        dec = {'crash': 1.9, 'ride': 1.2, 'china': 1.3, 'ride_bell': 1.0, 'splash': 0.6}[kind]
        m = int(dec * 3.2 * SR)
        t = np.arange(m) / SR
        out = []
        for ch in range(2):
            y = np.zeros(m)
            fr = rng.uniform(300, 900, 18) if kind != 'ride_bell' else np.array([620, 1240 * 1.03, 1860 * 0.98, 2480, 3300])
            for f in fr:
                y += osc_pulse(np.full(m, f * (2.0 if kind != 'ride_bell' else 1.0)), np.full(m, 0.5), rng.random()) * 0.25
            y = butter(y, 'highpass', 2500 if kind != 'ride_bell' else 700)
            nz = butter(rng.standard_normal(m), 'highpass', 4500 if kind != 'china' else 2500)
            if kind == 'ride':
                y = y * 0.5 * np.exp(-t / 0.5) + nz * 0.25 * np.exp(-t / (dec * 0.6)) + butter(rng.standard_normal(m), 'bandpass', [5000, 12000]) * np.exp(-t / 0.02) * 0.6
            else:
                y = y * np.exp(-t / dec) + nz * np.exp(-t / (dec * 0.75)) * 0.7
            bright = onepole_lp(y, 9000.0) * 0.4
            y = y - bright * (1 - np.exp(-t / 0.4))
            out.append(y)
        y = np.stack(out) * (0.25 + 0.75 * v) * (0.42 if kind != 'ride_bell' else 0.3)
        return y
    if kind.startswith('tom'):
        f = {'tom_h': 210, 'tom_m': 160, 'tom_l': 118, 'tom_f': 88}[kind]
        m = int(1.0 * SR)
        t = np.arange(m) / SR
        fr = f * (1 + 0.35 * np.exp(-t / 0.05))
        y = osc_sine(fr, 0.0) * np.exp(-t / 0.42) + osc_sine(fr * 1.58, 0.0) * np.exp(-t / 0.18) * 0.3
        y += butter(rng.standard_normal(m), 'bandpass', [300, 5000]) * np.exp(-t / 0.02) * 0.5
        return saturate(y * (0.3 + 0.7 * v), 1.3)
    if kind in ('taiko', 'taiko_hi', 'bassdrum'):
        f = {'taiko': 62, 'taiko_hi': 128, 'bassdrum': 46}[kind]
        m = int(2.2 * SR)
        t = np.arange(m) / SR
        fr = f * (1 + 0.6 * np.exp(-t / 0.03))
        y = osc_sine(fr, 0.0) * np.exp(-t / (0.55 if kind != 'bassdrum' else 0.9))
        y += osc_sine(fr * 1.6, 0.0) * np.exp(-t / 0.15) * 0.35
        y += butter(rng.standard_normal(m), 'lowpass', 1400) * np.exp(-t / 0.035) * (0.9 if kind == 'taiko' else 0.6)
        y += butter(rng.standard_normal(m), 'bandpass', [1500, 6000]) * np.exp(-t / 0.008) * 0.35
        return saturate(y * (0.3 + 0.7 * v), 1.5)
    if kind == 'shaker':
        m = int(0.15 * SR)
        t = np.arange(m) / SR
        y = butter(rng.standard_normal(m), 'bandpass', [5000, 11000]) * (t / 0.02) ** 0.5 * np.exp(-t / 0.035)
        return y * (0.2 + 0.8 * v) * 0.35
    if kind == 'tamb':
        m = int(0.4 * SR)
        t = np.arange(m) / SR
        y = np.zeros(m)
        for f in rng.uniform(4000, 9000, 6):
            y += osc_sine(np.full(m, f), rng.random())
        y = y * 0.1 * np.exp(-t / 0.09) + butter(rng.standard_normal(m), 'highpass', 6000) * np.exp(-t / 0.07) * 0.5
        return y * (0.2 + 0.8 * v) * 0.5
    raise ValueError(kind)


DRUM_PAN = {'kick': 0, 'kick_e': 0, 'kick_h': 0, 'snare': 0.02, 'snare_g': 0.0, 'snare_b': 0.02, 'clap': 0.0, 'hat_c': 0.3, 'hat_o': 0.3,
            'hat_p': 0.3, 'tom_h': 0.35, 'tom_m': 0.1, 'tom_l': -0.2, 'tom_f': -0.4, 'taiko': -0.2, 'taiko_hi': 0.3,
            'bassdrum': 0.0, 'shaker': -0.4, 'tamb': 0.45}
DRUM_GROUP = {'kick': 'kick', 'kick_e': 'kick', 'kick_h': 'kick', 'snare': 'snare', 'snare_g': 'snare', 'snare_b': 'snare', 'clap': 'snare',
              'hat_c': 'cym', 'hat_o': 'cym', 'hat_p': 'cym', 'crash': 'cym', 'ride': 'cym', 'china': 'cym', 'ride_bell': 'cym', 'splash': 'cym',
              'tom_h': 'toms', 'tom_m': 'toms', 'tom_l': 'toms', 'tom_f': 'toms', 'taiko': 'perc', 'taiko_hi': 'perc', 'bassdrum': 'perc',
              'shaker': 'perc', 'tamb': 'perc'}


def drums(ctx, hits, humanize=0.004):
    """hits: Hit(t, kind, v)。グループごとのステムを返す"""
    stems = {g: np.zeros((2, ctx.n)) for g in ('kick', 'snare', 'toms', 'cym', 'perc')}
    for k, h in enumerate(hits):
        rng = ctx.rng('dr', h.t, h.kind, k)
        y = drum_hit(h.kind, h.v * (0.92 + 0.08 * rng.random()), rng)
        jitter = 0 if h.kind.startswith('kick') else int(rng.normal(0, humanize) * SR)
        start = ctx.s(h.t) + jitter
        pan = h.pan if h.pan is not None else DRUM_PAN.get(h.kind, 0.0)
        if y.ndim == 2:
            l, r = pan_gains(pan if h.kind != 'crash' else (h.pan or 0.0))
            add(stems[DRUM_GROUP[h.kind]], start, np.stack([y[0] * l * 1.414, y[1] * r * 1.414]))
        else:
            add(stems[DRUM_GROUP[h.kind]], start, y, pan)
    return stems


# ---------------------------------------------------------------- ギター（撥弦モデル＋歪み＋キャビネット）

def guitar(ctx, notes, *, mode='dist', gain=0.2, pan=0.0, palm=False, double=True, bright=1.0):
    """notes の各音を1本の弦として鳴らす（パワーコードは呼び出し側で根音・5度・オクターブを並べる）"""
    outs = []
    for side in ((0, -0.85), (1, 0.85)) if double else ((0, pan),):
        di = np.zeros(ctx.n)
        for k, nt in enumerate(notes):
            rng = ctx.rng('gt', side[0], nt.t, nt.p, k)
            pm = palm or (nt.x and nt.x.get('palm'))
            start = ctx.s(nt.t) + int(abs(rng.normal(0, 0.004 if side[0] else 0.002)) * SR) + int(nt.x.get('strum', 0) * SR if nt.x else 0)
            gate = max(1, ctx.s(nt.d))
            m = gate + int(0.08 * SR)
            f0 = float(mtof(nt.p)) * 2 ** (rng.normal(0, 3) / 1200)
            exc_n = int(SR / f0 * 2)
            exc = rng.uniform(-1, 1, exc_n)
            exc = butter(exc, 'lowpass', 2500 + 4000 * nt.v * bright)
            pick = int(len(exc) * 0.18)
            exc = exc - np.concatenate([np.zeros(pick), exc[:-pick]]) * 0.9
            damp = 0.982 if pm else 0.9985
            y = karplus(f0, m, exc, damp, 0.55 if not pm else 0.35, 0.5)
            env = np.ones(m)
            rel = min(gate, m - 1)
            env[rel:] = np.exp(-np.arange(m - rel) / (0.012 * SR))
            add_mono = y * env * (0.5 + 0.5 * nt.v)
            e = min(ctx.n, start + m)
            if start < ctx.n:
                di[start:e] += add_mono[:e - start]
        if mode == 'dist':
            x = eq(di, [('hp', 110, 0.7, 0), ('peak', 750, 0.9, 5), ('lp', 6000, 0.7, 0)])
            x = np.tanh(x * 22.0) * 0.6
            x = eq(x, [('hp', 85, 0.8, 0), ('peak', 420, 1.0, -4), ('peak', 2400, 1.2, 4), ('lp', 4800, 0.8, 0), ('lp', 6500, 0.7, 0)])
        elif mode == 'crunch':
            x = eq(di, [('hp', 100, 0.7, 0), ('peak', 900, 0.9, 3)])
            x = np.tanh(x * 6.0) * 0.7
            x = eq(x, [('hp', 90, 0.8, 0), ('peak', 2200, 1.2, 3), ('lp', 5500, 0.8, 0)])
        else:
            x = eq(di * 1.6, [('hp', 90, 0.7, 0), ('peak', 3000, 1.0, 2), ('lp', 9000, 0.7, 0)])
        outs.append(x * gain)
    if double:
        l1, r1 = pan_gains(-0.85)
        l2, r2 = pan_gains(0.85)
        return np.stack([outs[0] * l1 + outs[1] * l2, outs[0] * r1 + outs[1] * r2])
    l, r = pan_gains(pan)
    return np.stack([outs[0] * l, outs[0] * r])


def harp(ctx, notes, *, gain=0.2, pan_spread=0.5):
    out = np.zeros((2, ctx.n))
    for k, nt in enumerate(notes):
        rng = ctx.rng('hp', nt.t, nt.p, k)
        f0 = float(mtof(nt.p))
        m = int(2.5 * SR)
        exc = butter(rng.uniform(-1, 1, int(SR / f0 * 2)), 'lowpass', 1800 + 2500 * nt.v)
        y = karplus(f0, m, exc, 0.9992, 0.5, 0.5)
        y = y * np.minimum(1, np.arange(m) / 40)
        pan = ((nt.p - 60) / 24) * pan_spread
        add(out, ctx.s(nt.t), y * gain * (0.4 + 0.6 * nt.v), max(-0.9, min(0.9, pan)))
    return eq(out, [('hp', 120, 0.7, 0), ('peak', 2500, 1.0, 2)])


# ---------------------------------------------------------------- 効果音的な素材

def fx(ctx, items):
    """items: (t, kind, length_beats, v)。riser / downer / impact / swell（逆再生シンバル風）/ whoosh"""
    out = np.zeros((2, ctx.n))
    for k, (t0, kind, lb, v) in enumerate(items):
        rng = ctx.rng('fx', t0, kind, k)
        L = max(1, ctx.s(lb))
        tt = np.arange(L) / L
        if kind == 'riser':
            nz = rng.standard_normal((2, L))
            cut = 400 * (40 ** (tt ** 1.6))
            y = np.stack([svf(nz[c], cut, 2.5, 1, 0.0) for c in range(2)]) * (tt ** 2) * 0.5
            saw = osc_saw(mtof(48 + 36 * tt ** 1.4), 0.0) * (tt ** 2) * 0.08
            y = y + np.stack([saw, saw])
            add(out, ctx.s(t0), y * v)
        elif kind == 'swell':
            nz = rng.standard_normal((2, L))
            y = np.stack([butter(nz[c], 'highpass', 3500) for c in range(2)]) * (tt ** 3) * 0.4
            add(out, ctx.s(t0), y * v)
        elif kind == 'downer':
            nz = rng.standard_normal((2, L))
            cut = 9000 * (0.02 ** tt)
            y = np.stack([svf(nz[c], cut, 1.5, 1, 0.0) for c in range(2)]) * ((1 - tt) ** 2) * 0.5
            add(out, ctx.s(t0), y * v)
        elif kind == 'impact':
            m = int(3.0 * SR)
            t = np.arange(m) / SR
            sub = osc_sine(55 * (1 + 1.5 * np.exp(-t / 0.04)), 0.0) * np.exp(-t / 0.9) * 0.9
            nz = rng.standard_normal((2, m))
            hit = np.stack([butter(nz[c], 'lowpass', 3000) for c in range(2)]) * np.exp(-t / 0.25) * 0.5
            y = np.stack([sub, sub]) + hit
            add(out, ctx.s(t0), y * v)
        elif kind == 'whoosh':
            nz = rng.standard_normal((2, L))
            env = np.sin(math.pi * tt) ** 2
            cut = 600 + 5000 * np.sin(math.pi * tt)
            y = np.stack([svf(nz[c], cut, 1.8, 1, 0.0) for c in range(2)]) * env * 0.5
            add(out, ctx.s(t0), y * v)
    return out
