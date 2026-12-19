"""Sky Ace BGM: 曲の描画・ミックス・マスタリング・ループ化・MP3 出力

使い方: python render.py s1 s2 ...（引数なしで全曲）
出力: <repo>/bgm/<id>.mp3 と <repo>/bgm/manifest.json、解析画像は --out のフォルダ
"""
import argparse
import hashlib
import json
import math
import os
import sys
import time
from dataclasses import replace

import numpy as np
import soundfile as sf
import pyloudnorm as pyln
import lameenc

from engine import SR, db, eq, compress, saturate, chorus, delay, make_ir, convolve, limit, true_peak_db, width, mono_bass, butter
from instruments import Ctx, supersaw, mono_synth, pluck_synth, pad, fm_keys, strings, brass, choir, timpani, guitar, harp, drums, fx
import tracks

INSTS = {'supersaw': supersaw, 'mono': mono_synth, 'pluck': pluck_synth, 'pad': pad, 'fm': fm_keys, 'strings': strings,
         'brass': brass, 'choir': choir, 'timpani': timpani, 'guitar': guitar, 'harp': harp}

TAIL = 5.0          # 音の余韻を描く長さ（秒）
PRE = 7.0           # ループのエフェクト・マスター処理を定常状態にするための前置き（秒）
INTRO_TAIL = 3.0    # イントロの余韻（ループの頭に重ねてファイルに書き込む）
PAD = 0.5           # ループ区間の前後に置くループの続き（デコーダーの遅れの推定ずれを吸収）
BITRATE = 160

REVERB_PRESETS = {
    'hall': dict(t60=2.6, predelay=0.025, bright=0.55, width=1.0, er=0.3, seed=11),
    'plate': dict(t60=1.5, predelay=0.008, bright=0.8, width=1.0, er=0.1, seed=12),
    'room': dict(t60=0.55, predelay=0.004, bright=0.6, width=0.9, er=0.5, seed=13),
    'space': dict(t60=4.6, predelay=0.04, bright=0.5, width=1.2, er=0.15, seed=14, low_t60=3.0),
    'gate': dict(t60=0.35, predelay=0.002, bright=0.9, width=1.0, er=0.6, seed=15),
}


def samples(song, beats):
    return int(round(beats * 60.0 / song.bpm * SR))


def render_region(song, region):
    """region: 'intro' | 'loop' → (stems, n_body, kick_times(sec))"""
    split = song.intro * song.beats
    if region == 'intro':
        sel = lambda t: t < split
        shift = 0.0
        body_beats = split
    else:
        sel = lambda t: t >= split
        shift = split
        body_beats = song.loop * song.beats
    nb = samples(song, body_beats)
    ctx = Ctx(song.bpm, nb + int(TAIL * SR), seed=song.seed)
    stems = {}
    for name, P in song.parts.items():
        notes = [replace(n, t=n.t - shift) for n in P['notes'] if sel(n.t)]
        if not notes:
            continue
        stems[name] = INSTS[P['inst']](ctx, notes, **P['params'])
    hits = [replace(h, t=h.t - shift) for h in song.hits if sel(h.t)]
    kicks = [h.t * 60.0 / song.bpm for h in hits if h.kind.startswith('kick')]
    kicks += [(b - shift) * 60.0 / song.bpm for b in song.sidechain if sel(b)]
    if hits:
        for g, s in drums(ctx, hits).items():
            if np.any(s):
                stems['dr_' + g] = s
    items = [(t - shift, k, ln, v) for (t, k, ln, v) in song.fxs if sel(t)]
    if items:
        stems['fx'] = fx(ctx, items)
    return stems, nb, sorted(kicks)


def wrap(x, n):
    """余韻をループの頭に重ねて、継ぎ目のない周期信号にする"""
    y = x[:, :n].copy()
    tail = x[:, n:]
    k = 0
    while k < tail.shape[1]:
        m = min(n, tail.shape[1] - k)
        y[:, :m] += tail[:, k:k + m]
        k += m
    return y


def duck_env(n, kicks, depth, release, period=None, pre=0):
    """キックの位置でゲインを下げる（サイドチェイン風）。period: ループ長（周期的に計算）"""
    env = np.ones(n + pre)
    t = (np.arange(n + pre) - pre) / SR
    times = list(kicks)
    if period:
        times = [k - period for k in kicks] + times
    for k in times:
        i0 = int((k * SR)) + pre
        if i0 >= n + pre:
            continue
        i0c = max(0, i0)
        seg = t[i0c:] - k
        att = np.clip(seg / 0.004, 0, 1)
        g = 1 - depth * att * np.exp(-seg / release)
        m = min(len(seg), int(release * 6 * SR))
        env[i0c:i0c + m] = np.minimum(env[i0c:i0c + m], g[:m])
    return env


def process_pre(x, mix, song, kicks, period, pre):
    """音量以外の加工（EQ・歪み・コンプ・コーラス・ダッキング）"""
    if 'eq' in mix:
        x = eq(x, mix['eq'])
    if 'sat' in mix:
        d, m = mix['sat']
        x = saturate(x, d, m)
    if 'comp' in mix:
        thr, ratio, att, rel = mix['comp']
        x = compress(x, thr, ratio, att, rel, makeup=mix.get('makeup', 0.0))
    if 'chorus' in mix:
        loop_len = song.loop * song.beats * 60.0 / song.bpm
        x = chorus(x, *mix['chorus'], period=loop_len, offset=pre / SR)
    if 'width' in mix:
        x = width(x, mix['width'])
    if 'duck' in mix and kicks:
        depth, rel = mix['duck']
        x = x * duck_env(x.shape[1] - pre, kicks, depth, rel, period, pre)
    if 'trem' in mix:
        rate_beats, depth = mix['trem']
        t = (np.arange(x.shape[1]) - pre) / SR
        ph = t * song.bpm / 60.0 / rate_beats
        x = x * (1 - depth * (0.5 - 0.5 * np.cos(2 * math.pi * ph)))
    return x


def process_post(x, mix, song, gain_db, sends):
    """音量・定位・送り（すべて線形）"""
    x = x * db(gain_db)
    if 'pan' in mix:
        p = mix['pan']
        x = np.stack([x[0] * min(1, 1 - p), x[1] * min(1, 1 + p)])
    for name, amt in mix.get('send', {}).items():
        sends.setdefault(name, np.zeros_like(x))
        sends[name] += x * db(amt)
    if 'delay' in mix:
        bl, br, fb, amt = mix['delay'][:4]
        lp = mix['delay'][4] if len(mix['delay']) > 4 else 4500
        spb = 60.0 / song.bpm
        dl = delay(x * db(amt), bl * spb, br * spb, fb, lp)
        sends.setdefault('_delay', np.zeros_like(x))
        sends['_delay'] += dl
    return x


def stem_mix(song, name):
    if name.startswith('dr_'):
        return song.drum_mix.get(name[3:], {})
    if name == 'fx':
        return getattr(song, 'fx_mix', None) or {'level': -27, 'send': {'hall': -8}}
    return song.parts[name]['mix']


def mixdown(song, stems, kicks, period, pre_signal, irs, gains):
    """pre_signal: 'loop'（周期的に前置き）| 'intro'（無音の前置き）。
    mix['level'] があれば、そのステムの音量（LUFS）に合わせる。決めた音量は gains に記録し、イントロでも同じ値を使う"""
    pre = int(PRE * SR)
    sends = {}
    total = None
    for name, x in stems.items():
        if pre_signal == 'loop':
            ext = np.concatenate([x[:, -pre:], x], axis=1)
        else:
            ext = np.concatenate([np.zeros((2, pre)), x], axis=1)
        mix = stem_mix(song, name)
        y = process_pre(ext, mix, song, kicks, period, pre)
        if name not in gains:
            g = mix.get('gain', 0.0)
            if 'level' in mix:
                try:
                    lu = loudness(y[:, pre:])
                    if np.isfinite(lu):
                        g = mix['level'] - lu
                except ValueError:
                    pass
            gains[name] = g
        y = process_post(y, mix, song, gains[name], sends)
        total = y if total is None else total + y
    for name, s in sends.items():
        if name == '_delay':
            total += s
            continue
        cfg = song.reverbs.get(name, {})
        wet = convolve(s, irs[name])
        wet = eq(wet, [('hp', cfg.get('hp', 180), 0.7, 0), ('lp', cfg.get('lp', 9000), 0.7, 0)] + cfg.get('eq', []))
        if cfg.get('duck') and kicks:
            wet = wet * duck_env(wet.shape[1] - pre, kicks, cfg['duck'][0], cfg['duck'][1], period, pre)
        total += wet * db(cfg.get('gain', 0.0))
    return total, pre


def master(song, x, gain_db):
    m = song.master
    x = eq(x, [('hp', 28, 0.7, 0)] + m.get('eq', []))
    x = mono_bass(x, 120)
    thr, ratio, att, rel = m['glue']
    x = compress(x * db(gain_db), thr, ratio, att, rel, rms_ms=10)
    x = saturate(x, 1.15, 0.35)
    x = limit(x, m.get('ceiling', -1.6), 1.5, 0.07)
    return x


def loudness(x):
    meter = pyln.Meter(SR)
    return meter.integrated_loudness(x.T)


def render_song(song, out_dir, repo_bgm):
    t0 = time.time()
    irs = {k: make_ir(**{**REVERB_PRESETS[v.get('preset', k)], **{kk: vv for kk, vv in v.items() if kk in ('t60', 'predelay', 'bright', 'width')}}) for k, v in song.reverbs.items()}
    # ---- ループ
    stems, nL, kicks = render_region(song, 'loop')
    period = nL / SR
    for k in list(stems):
        stems[k] = wrap(stems[k], nL)
    gains = {}
    mixL, pre = mixdown(song, stems, kicks, period, 'loop', irs, gains)
    stem_lufs = {k: round(v, 1) for k, v in gains.items()}
    # 音量合わせ: 2回測って目標の LUFS に寄せる
    gain = 0.0
    for _ in range(3):
        out = master(song, mixL, gain)[:, pre:]
        lu = loudness(out)
        gain += song.master['lufs'] - lu
    out = master(song, mixL, gain)
    loop = out[:, pre:]
    # 周期性の確認: 前置き部分の最後と本体の最後が一致するか（エフェクトが定常状態か）
    seam = float(np.abs(out[:, pre - 2000:pre] - out[:, -2000:]).max())
    # ---- イントロ
    intro = None
    nI = 0
    if song.intro:
        istems, nI, ikicks = render_region(song, 'intro')
        mixI, pre2 = mixdown(song, istems, ikicks, None, 'intro', irs, gains)
        intro = master(song, mixI, gain)[:, pre2:pre2 + nI + int(INTRO_TAIL * SR)]
    info, report = finish(song, intro, nI, loop, out_dir, repo_bgm)
    report.update(lufs=round(loudness(loop), 2), seam=seam, gainDb=round(gain, 2), stems=stem_lufs, secs=round(time.time() - t0, 1))
    return info, report


def layout(intro, nI, loop):
    """1本の音源を頭から鳴らし、ループ区間 [loop.start, loop.end) を繰り返すだけで曲になる並びを作る。
    イントロあり: [イントロ][ループ先頭 T 秒 + イントロの余韻][ループの T 秒目〜終わり][ループ先頭 T 秒][ループの T 秒目から PAD 秒][無音]
      （T = 余韻の長さ。ループ区間は「ループの T 秒目」から1周ぶんで、meta['loop']['phase'] = T）
    イントロなし: [ループ末尾 PAD 秒][ループ][ループ先頭 PAD 秒][無音]
    ファイル全体がひと続きの演奏なので、再生中に処理落ちしても前後がずれない。
    ループ区間の前後 PAD 秒はどちらもループの続きなので、デコーダーの遅れの推定が PAD 以内ずれても継ぎ目は変わらない。"""
    pad = int(PAD * SR)
    nL = loop.shape[1]
    silence = np.zeros((2, int(0.2 * SR)))
    meta = {}
    if intro is None:
        parts = [loop[:, -pad:], loop, loop[:, :pad], silence]
        meta['loop'] = dict(start=pad / SR, end=(pad + nL) / SR, phase=0.0)
    else:
        T = intro.shape[1] - nI
        assert pad < T < nL - pad, '余韻の長さ'
        tail = intro[:, nI:].copy()
        # 余韻はループ区間の始まりより PAD 秒手前で消す（その先はループそのもの）
        keep, fade = T - pad, int(0.3 * SR)
        tail[:, keep:] = 0
        tail[:, keep - fade:keep] *= np.linspace(1, 0, fade)
        parts = [intro[:, :nI], loop[:, :T] + tail, loop[:, T:], loop[:, :T], loop[:, T:T + pad], silence]
        meta['intro'] = dict(start=0.0, end=nI / SR)
        meta['loop'] = dict(start=(nI + T) / SR, end=(nI + T + nL) / SR, phase=T / SR)
    return np.concatenate(parts, axis=1), meta


def finish(song, intro, nI, loop, out_dir, repo_bgm):
    """並べて書き出す（wav・mp3・解析画像）。intro: イントロ本体＋余韻（なければ None）"""
    full, meta = layout(intro, nI, loop)
    tp = true_peak_db(full)
    onset = int(np.argmax(np.abs(full).max(axis=0) > 0.02))
    os.makedirs(out_dir, exist_ok=True)
    sf.write(os.path.join(out_dir, f'{song.key}.wav'), full.T.astype(np.float32), SR, subtype='FLOAT')
    pcm = np.clip(full + (np.random.default_rng(1).random(full.shape) - np.random.default_rng(2).random(full.shape)) / 32768, -1, 1)
    pcm = (pcm.T * 32767).astype(np.int16)
    enc = lameenc.Encoder()
    enc.set_bit_rate(BITRATE)
    enc.set_in_sample_rate(SR)
    enc.set_channels(2)
    enc.set_quality(2)
    mp3 = enc.encode(pcm.tobytes()) + enc.flush()
    os.makedirs(repo_bgm, exist_ok=True)
    with open(os.path.join(repo_bgm, f'{song.key}.mp3'), 'wb') as f:
        f.write(mp3)
    info = dict(id=song.key, title=song.title, file=f'{song.key}.mp3', bpm=song.bpm, beats=song.beats, introBars=song.intro,
                loopBars=song.loop, onset=onset / SR, **meta, duration=full.shape[1] / SR)
    report = dict(info=info, truePeak=round(tp, 2), mp3KB=len(mp3) // 1024)
    analyze(song, full, meta, os.path.join(out_dir, f'{song.key}.png'))
    return info, report


def analyze(song, full, meta, path):
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    from scipy import signal as sg
    mono = full.mean(axis=0)
    fig, ax = plt.subplots(3, 1, figsize=(14, 9), gridspec_kw=dict(height_ratios=[1, 2.2, 1]))
    hop = int(0.05 * SR)
    rms = np.sqrt(np.convolve(mono ** 2, np.ones(hop) / hop, 'same')[::hop] + 1e-12)
    tt = np.arange(len(rms)) * hop / SR
    ax[0].plot(tt, 20 * np.log10(rms), lw=0.6)
    ax[0].set_ylim(-50, 0)
    ax[0].set_title(f'{song.key}  {song.bpm} BPM  intro {song.intro} bars + loop {song.loop} bars')
    bar = 4 * 60 / song.bpm
    for k, v in meta.items():
        ax[0].axvline(v['start'], color='g', lw=1)
        ax[0].axvline(v['end'], color='r', lw=1)
    if 'loop' in meta:
        b = meta['loop']['start']
        while b < meta['loop']['end']:
            ax[0].axvline(b, color='k', lw=0.2, alpha=0.4)
            b += bar
    f, t, S = sg.spectrogram(mono, SR, nperseg=4096, noverlap=3072)
    ax[1].pcolormesh(t, f, 10 * np.log10(S + 1e-12), shading='auto', vmin=-110, vmax=-30, cmap='magma')
    ax[1].set_yscale('symlog', linthresh=200)
    ax[1].set_ylim(30, 20000)
    fr, P = sg.welch(mono, SR, nperseg=8192)
    ax[2].semilogx(fr[1:], 10 * np.log10(P[1:] + 1e-15))
    ref = 10 * np.log10(P[np.argmin(abs(fr - 1000))] + 1e-15)
    ax[2].semilogx(fr[1:], ref - 4.5 * np.log2(fr[1:] / 1000), 'k--', lw=0.6)
    ax[2].set_xlim(30, 20000)
    ax[2].set_ylim(ref - 50, ref + 25)
    fig.tight_layout()
    fig.savefig(path, dpi=80)
    plt.close(fig)


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    ap = argparse.ArgumentParser()
    ap.add_argument('ids', nargs='*')
    ap.add_argument('--out', default=os.environ.get('BGM_OUT', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out')))
    ap.add_argument('--repo-bgm', default=os.path.join(os.path.dirname(__file__), '..', '..', 'bgm'))
    ap.add_argument('--manifest', action='store_true', help='描画せず、out の情報から manifest.json を作り直す')
    a = ap.parse_args()
    ids = [] if a.manifest else (a.ids or list(tracks.SONGS))
    man_path = os.path.join(a.repo_bgm, 'manifest.json')
    for key in ids:
        song = tracks.SONGS[key]()
        info, report = render_song(song, a.out, a.repo_bgm)
        with open(os.path.join(a.out, f'{key}.json'), 'w', encoding='utf-8') as f:
            json.dump(dict(info=info, report=report), f, ensure_ascii=False, indent=1)
        print(json.dumps(report, ensure_ascii=False), flush=True)
    # 描き直さなかった曲は、今の manifest.json の情報をそのまま使う
    old = json.load(open(man_path, encoding='utf-8')) if os.path.exists(man_path) else {}
    manifest = {}
    for key in tracks.SONGS:
        p = os.path.join(a.out, f'{key}.json')
        info = json.load(open(p, encoding='utf-8'))['info'] if os.path.exists(p) else old.get(key)
        if info:
            info = {k: v for k, v in info.items() if k != 'hash'}
            with open(os.path.join(a.repo_bgm, info['file']), 'rb') as f:
                info['hash'] = hashlib.sha1(f.read()).hexdigest()[:10]
            manifest[key] = info
    with open(man_path, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
        f.write('\n')
    js = os.path.join(os.path.dirname(__file__), '..', '..', 'src', 'bgm-tracks.js')
    with open(js, 'w', encoding='utf-8', newline='\n') as f:
        f.write('// 自動生成（tools/bgm/render.py）。収録BGMの再生位置（秒）とループ区間。手で書き換えない\n')
        f.write('export const BGM_TRACKS = ' + json.dumps(manifest, ensure_ascii=False, indent=2) + ';\n')


if __name__ == '__main__':
    main()
