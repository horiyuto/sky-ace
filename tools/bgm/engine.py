"""Sky Ace BGM: 音源の合成とミックス用の DSP（すべて自前の合成。サンプル素材は使わない）"""
import math
import numpy as np
import numba as nb
from scipy import signal

SR = 48000


def mtof(m):
    return 440.0 * 2.0 ** ((np.asarray(m, dtype=np.float64) - 69.0) / 12.0)


def db(x):
    return 10.0 ** (x / 20.0)


# ---------------------------------------------------------------- 発振器（帯域制限）

@nb.njit(cache=True, fastmath=True)
def _blep(t, dt):
    if t < dt:
        t = t / dt
        return t + t - t * t - 1.0
    if t > 1.0 - dt:
        t = (t - 1.0) / dt
        return t * t + t + t + 1.0
    return 0.0


@nb.njit(cache=True, fastmath=True)
def osc_saw(freq, phase):
    n = freq.shape[0]
    out = np.empty(n)
    ph = phase
    for i in range(n):
        dt = freq[i] / SR
        if dt > 0.45:
            dt = 0.45
        out[i] = 2.0 * ph - 1.0 - _blep(ph, dt)
        ph += dt
        if ph >= 1.0:
            ph -= 1.0
    return out


@nb.njit(cache=True, fastmath=True)
def osc_pulse(freq, pw, phase):
    n = freq.shape[0]
    out = np.empty(n)
    ph = phase
    for i in range(n):
        dt = freq[i] / SR
        if dt > 0.45:
            dt = 0.45
        w = pw[i]
        v = 1.0 if ph < w else -1.0
        v += _blep(ph, dt)
        p2 = ph - w
        if p2 < 0.0:
            p2 += 1.0
        v -= _blep(p2, dt)
        out[i] = v
        ph += dt
        if ph >= 1.0:
            ph -= 1.0
    return out


@nb.njit(cache=True, fastmath=True)
def osc_sine(freq, phase):
    n = freq.shape[0]
    out = np.empty(n)
    ph = phase
    for i in range(n):
        out[i] = math.sin(2.0 * math.pi * ph)
        ph += freq[i] / SR
        if ph >= 1.0:
            ph -= 1.0
    return out


@nb.njit(cache=True, fastmath=True)
def osc_tri(freq, phase):
    # 帯域制限した矩形波を積分した三角波
    n = freq.shape[0]
    out = np.empty(n)
    ph = phase
    acc = 0.0
    for i in range(n):
        dt = freq[i] / SR
        if dt > 0.45:
            dt = 0.45
        v = 1.0 if ph < 0.5 else -1.0
        v += _blep(ph, dt)
        p2 = ph - 0.5
        if p2 < 0.0:
            p2 += 1.0
        v -= _blep(p2, dt)
        acc = acc + 4.0 * dt * v
        acc *= 0.9995
        out[i] = acc
        ph += dt
        if ph >= 1.0:
            ph -= 1.0
    return out


@nb.njit(cache=True, fastmath=True)
def fm_op(freq, ratio, index, phase_c, phase_m, fb):
    """2オペレーター FM（モジュレーターに自己フィードバック）。index は配列"""
    n = freq.shape[0]
    out = np.empty(n)
    pc = phase_c
    pm = phase_m
    last = 0.0
    for i in range(n):
        m = math.sin(2.0 * math.pi * pm + fb * last)
        last = m
        out[i] = math.sin(2.0 * math.pi * pc + index[i] * m)
        pc += freq[i] / SR
        pm += freq[i] * ratio / SR
        if pc >= 1.0:
            pc -= 1.0
        if pm >= 1.0:
            pm -= 1.0
    return out


# ---------------------------------------------------------------- フィルター

@nb.njit(cache=True, fastmath=True)
def svf(x, cutoff, q, mode, drive):
    """ゼロ遅延 SVF。mode 0=LP 1=BP 2=HP 3=notch。cutoff は配列（8サンプルごとに係数更新）"""
    n = x.shape[0]
    out = np.empty(n)
    ic1 = 0.0
    ic2 = 0.0
    k = 1.0 / q
    a1 = a2 = a3 = 0.0
    for i in range(n):
        if (i & 7) == 0:
            fc = cutoff[i]
            if fc < 15.0:
                fc = 15.0
            if fc > SR * 0.47:
                fc = SR * 0.47
            g = math.tan(math.pi * fc / SR)
            a1 = 1.0 / (1.0 + g * (g + k))
            a2 = g * a1
            a3 = g * a2
        xi = x[i]
        if drive > 0.0:
            xi = math.tanh(xi * drive) / drive
        v3 = xi - ic2
        v1 = a1 * ic1 + a2 * v3
        v2 = ic2 + a2 * ic1 + a3 * v3
        ic1 = 2.0 * v1 - ic1
        ic2 = 2.0 * v2 - ic2
        if mode == 0:
            out[i] = v2
        elif mode == 1:
            out[i] = v1
        elif mode == 2:
            out[i] = xi - k * v1 - v2
        else:
            out[i] = xi - k * v1
    return out


@nb.njit(cache=True, fastmath=True)
def onepole_lp(x, fc):
    n = x.shape[0]
    out = np.empty(n)
    a = math.exp(-2.0 * math.pi * fc / SR)
    z = 0.0
    for i in range(n):
        z = (1.0 - a) * x[i] + a * z
        out[i] = z
    return out


def _rbj(kind, f, q=0.707, gain_db=0.0):
    A = 10 ** (gain_db / 40)
    w = 2 * math.pi * f / SR
    cw, sw = math.cos(w), math.sin(w)
    al = sw / (2 * q)
    if kind == 'lp':
        b = [(1 - cw) / 2, 1 - cw, (1 - cw) / 2]; a = [1 + al, -2 * cw, 1 - al]
    elif kind == 'hp':
        b = [(1 + cw) / 2, -(1 + cw), (1 + cw) / 2]; a = [1 + al, -2 * cw, 1 - al]
    elif kind == 'bp':
        b = [al, 0, -al]; a = [1 + al, -2 * cw, 1 - al]
    elif kind == 'peak':
        b = [1 + al * A, -2 * cw, 1 - al * A]; a = [1 + al / A, -2 * cw, 1 - al / A]
    elif kind == 'ls':
        sa = 2 * math.sqrt(A) * al
        b = [A * ((A + 1) - (A - 1) * cw + sa), 2 * A * ((A - 1) - (A + 1) * cw), A * ((A + 1) - (A - 1) * cw - sa)]
        a = [(A + 1) + (A - 1) * cw + sa, -2 * ((A - 1) + (A + 1) * cw), (A + 1) + (A - 1) * cw - sa]
    elif kind == 'hs':
        sa = 2 * math.sqrt(A) * al
        b = [A * ((A + 1) + (A - 1) * cw + sa), -2 * A * ((A - 1) + (A + 1) * cw), A * ((A + 1) + (A - 1) * cw - sa)]
        a = [(A + 1) - (A - 1) * cw + sa, 2 * ((A - 1) - (A + 1) * cw), (A + 1) - (A - 1) * cw - sa]
    else:
        raise ValueError(kind)
    b = np.array(b) / a[0]
    a = np.array(a) / a[0]
    return np.concatenate([b, a]).reshape(1, 6)


def eq(x, bands):
    """bands: [(kind, freq, q, gain_db), ...]。x は (n,) か (2, n)"""
    if not bands:
        return x
    sos = np.concatenate([_rbj(k, f, q, g) for (k, f, q, g) in bands])
    return signal.sosfilt(sos, x, axis=-1)


def butter(x, kind, f, order=2):
    sos = signal.butter(order, f, btype=kind, fs=SR, output='sos')
    return signal.sosfilt(sos, x, axis=-1)


# ---------------------------------------------------------------- エンベロープ

def adsr(n, gate, a, d, s, r, curve=4.0):
    """n: 全長, gate: 押している長さ（サンプル）。a,d,r 秒。減衰・余韻は指数カーブ"""
    t = np.arange(n, dtype=np.float64)
    na = max(1, int(a * SR))
    nd = max(1, int(d * SR))
    env = s + (1 - s) * np.exp(-(t - na) * curve / nd)
    att = t < na
    env[att] = (t[att] / na) ** 0.9
    if gate < n:
        g = min(gate, n - 1)
        level = env[g]
        nr = max(1, int(r * SR))
        env[g:] = level * np.exp(-(t[g:] - g) * 6.9 / nr)
    return env


def expdecay(n, t60):
    return np.exp(-np.arange(n) * 6.9 / max(1.0, t60 * SR))


# ---------------------------------------------------------------- 物理モデル（撥弦）

@nb.njit(cache=True, fastmath=True)
def karplus(freq, n, excite, damp, bright, stretch):
    """撥弦: 小数遅延（オールパス）で音程を合わせる。damp: 1周あたりの減衰, bright: ループ内LPの係数"""
    period = SR / freq
    N = int(period - 0.5)
    if N < 2:
        N = 2
    frac = period - N - 0.5
    c = (1.0 - frac) / (1.0 + frac)
    buf = np.zeros(N)
    m = excite.shape[0]
    for i in range(min(m, N)):
        buf[i] = excite[i]
    out = np.empty(n)
    idx = 0
    lp = 0.0
    ap_x = 0.0
    ap_y = 0.0
    for i in range(n):
        y = buf[idx]
        out[i] = y
        lp = bright * y + (1.0 - bright) * lp
        v = (stretch * lp + (1.0 - stretch) * y) * damp
        ap = c * v + ap_x - c * ap_y
        ap_x = v
        ap_y = ap
        if i + N < m:
            ap += excite[i + N]
        buf[idx] = ap
        idx += 1
        if idx >= N:
            idx = 0
    return out


# ---------------------------------------------------------------- エフェクト

def make_ir(t60, length=None, predelay=0.012, bright=0.55, width=1.0, er=0.35, seed=7, low_t60=None):
    """合成ホール/プレート IR（ステレオ）。高い帯域ほど早く減衰させる"""
    rng = np.random.default_rng(seed)
    length = length or t60 * 1.15
    n = int(length * SR)
    pd = int(predelay * SR)
    bands = [(20, 250, (low_t60 or t60) * 1.1), (250, 1200, t60), (1200, 4000, t60 * (0.55 + 0.4 * bright)),
             (4000, 12000, t60 * (0.3 + 0.35 * bright)), (12000, 20000, t60 * 0.18)]
    ir = np.zeros((2, n + pd))
    for ch in range(2):
        acc = np.zeros(n)
        for lo, hi, T in bands:
            noise = rng.standard_normal(n)
            sos = signal.butter(2, [lo, min(hi, SR / 2 - 100)], btype='band', fs=SR, output='sos')
            acc += signal.sosfilt(sos, noise) * expdecay(n, T)
        acc *= np.minimum(1.0, np.arange(n) / (0.006 * SR))
        ir[ch, pd:] = acc
    for k in range(10):
        t = int((0.004 + rng.random() * 0.06) * SR) + pd // 2
        g = er * (0.85 ** k) * (0.6 + 0.4 * rng.random())
        ir[0, t] += g * (1 if rng.random() < 0.5 else -1)
        ir[1, t + int(rng.random() * 0.003 * SR)] += g * (1 if rng.random() < 0.5 else -1)
    mid = (ir[0] + ir[1]) / 2
    side = (ir[0] - ir[1]) / 2 * width
    ir = np.stack([mid + side, mid - side])
    ir /= np.sqrt((ir ** 2).sum() / 2) + 1e-12
    return ir


def convolve(x, ir):
    """x: (2, n), ir: (2, m) → (2, n)（末尾は切り捨て。呼び出し側で余白を確保する）"""
    n = x.shape[1]
    return np.stack([signal.oaconvolve(x[c], ir[c])[:n] for c in range(2)])


@nb.njit(cache=True, fastmath=True)
def _delay_pp(L, R, dl, dr, fb, lp_a, cross):
    n = L.shape[0]
    ol = np.zeros(n)
    orr = np.zeros(n)
    bl = np.zeros(dl)
    br = np.zeros(dr)
    il = 0
    ir_ = 0
    zl = 0.0
    zr = 0.0
    for i in range(n):
        yl = bl[il]
        yr = br[ir_]
        zl = (1.0 - lp_a) * yl + lp_a * zl
        zr = (1.0 - lp_a) * yr + lp_a * zr
        ol[i] = yl
        orr[i] = yr
        bl[il] = L[i] + fb * ((1.0 - cross) * zl + cross * zr)
        br[ir_] = R[i] + fb * ((1.0 - cross) * zr + cross * zl)
        il += 1
        if il >= dl:
            il = 0
        ir_ += 1
        if ir_ >= dr:
            ir_ = 0
    return ol, orr


def delay(x, t_left, t_right, fb=0.35, lp=5000, cross=0.6):
    a = math.exp(-2 * math.pi * lp / SR)
    l, r = _delay_pp(np.ascontiguousarray(x[0]), np.ascontiguousarray(x[1]), int(t_left * SR), int(t_right * SR), fb, a, cross)
    return np.stack([l, r])


@nb.njit(cache=True, fastmath=True)
def _chorus(x, base, depth, rate, phase):
    n = x.shape[0]
    out = np.empty(n)
    size = int(base + depth) + 4
    buf = np.zeros(size)
    w = 0
    for i in range(n):
        buf[w] = x[i]
        d = base + depth * math.sin(2 * math.pi * (rate * i / SR + phase))
        rpos = w - d
        while rpos < 0:
            rpos += size
        i0 = int(rpos)
        f = rpos - i0
        i1 = i0 + 1
        if i1 >= size:
            i1 = 0
        out[i] = buf[i0] * (1 - f) + buf[i1] * f
        w += 1
        if w >= size:
            w = 0
    return out


def chorus(x, mix=0.45, base_ms=12.0, depth_ms=3.0, rate=0.6, period=None, offset=0.0):
    """period: ループの長さ（秒）。指定すると揺れの周期をループにちょうど収め、offset 秒の位置で位相 0 にする"""
    rl, rr = rate, rate * 1.07
    if period:
        rl = max(1, round(rate * period)) / period
        rr = max(1, round(rate * 1.07 * period)) / period
        if rr == rl:
            rr = rl + 1 / period
    pl = (-rl * offset) % 1.0
    pr = (0.25 - rr * offset) % 1.0
    l = _chorus(np.ascontiguousarray(x[0]), base_ms * SR / 1000, depth_ms * SR / 1000, rl, pl)
    r = _chorus(np.ascontiguousarray(x[1]), base_ms * SR / 1000, depth_ms * SR / 1000, rr, pr)
    return np.stack([x[0] * (1 - mix) + l * mix, x[1] * (1 - mix) + r * mix])


@nb.njit(cache=True, fastmath=True)
def _comp_gain(det, thr, ratio, knee, att, rel):
    n = det.shape[0]
    g = np.empty(n)
    a_att = math.exp(-1.0 / (att * SR))
    a_rel = math.exp(-1.0 / (rel * SR))
    env = 0.0
    for i in range(n):
        lv = 20.0 * math.log10(det[i] + 1e-9)
        over = lv - thr
        if over <= -knee / 2:
            red = 0.0
        elif over >= knee / 2:
            red = over * (1.0 - 1.0 / ratio)
        else:
            red = (1.0 - 1.0 / ratio) * (over + knee / 2) ** 2 / (2 * knee)
        if red > env:
            env = a_att * env + (1 - a_att) * red
        else:
            env = a_rel * env + (1 - a_rel) * red
        g[i] = 10.0 ** (-env / 20.0)
    return g


def compress(x, thr=-18, ratio=3, att=0.01, rel=0.12, knee=6, makeup=0.0, side=None, rms_ms=5.0):
    sc = x if side is None else side
    m = np.abs(sc).max(axis=0) if sc.ndim == 2 else np.abs(sc)
    if rms_ms > 0:
        k = max(1, int(rms_ms * SR / 1000))
        m = np.sqrt(np.maximum(signal.lfilter([1.0 / k], [1, -(1 - 1.0 / k)], m ** 2), 0))
    g = _comp_gain(np.ascontiguousarray(m, dtype=np.float64), thr, ratio, knee, att, rel)
    return x * g * db(makeup)


def saturate(x, drive=2.0, mix=1.0, bias=0.0):
    y = (np.tanh(drive * x + bias) - math.tanh(bias)) / math.tanh(drive)
    return x * (1 - mix) + y * mix


@nb.njit(cache=True, fastmath=True)
def _limiter(peak, ceiling, look, rel):
    n = peak.shape[0]
    need = np.ones(n)
    for i in range(n):
        if peak[i] > ceiling:
            need[i] = ceiling / peak[i]
    # 先読み: 先の look サンプルで必要な最小ゲイン → 移動平均で look サンプルかけて下げる（ピーク時点では必ず need 以下）
    req = np.ones(n)
    for i in range(n):
        m = 1.0
        hi = min(n, i + look)
        for j in range(i, hi):
            if need[j] < m:
                m = need[j]
        req[i] = m
    avg = np.empty(n)
    s = 0.0
    for i in range(n):
        s += req[i]
        if i >= look:
            s -= req[i - look]
        avg[i] = s / min(i + 1, look)
    a_rel = math.exp(-1.0 / (rel * SR))
    g = np.ones(n)
    env = 1.0
    for i in range(n):
        r = avg[i]
        if r < env:
            env = r
        else:
            env = a_rel * env + (1 - a_rel) * r
        g[i] = env
    return g


def limit(x, ceiling_db=-1.5, look_ms=1.5, rel=0.06):
    peak = np.abs(x).max(axis=0)
    look = max(2, int(look_ms * SR / 1000))
    g = _limiter(np.ascontiguousarray(peak, dtype=np.float64), db(ceiling_db), look, rel)
    return x * g


def true_peak_db(x):
    up = signal.resample_poly(x, 4, 1, axis=-1)
    return 20 * math.log10(np.abs(up).max() + 1e-12)


def pan_gains(p):
    a = (p + 1) * math.pi / 4
    return math.cos(a), math.sin(a)


def to_stereo(mono, pan=0.0):
    l, r = pan_gains(pan)
    return np.stack([mono * l, mono * r])


def width(x, w):
    m = (x[0] + x[1]) / 2
    s = (x[0] - x[1]) / 2 * w
    return np.stack([m + s, m - s])


def mono_bass(x, f=140):
    lo = butter(x, 'lowpass', f, 4)
    m = (lo[0] + lo[1]) / 2
    return x - lo + np.stack([m, m])
