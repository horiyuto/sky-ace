"""Sky Ace BGM: 各曲の楽譜（すべてオリジナル）

メインテーマ（D メジャー 16 小節）を軸に、各面で調・テンポ・リズム・楽器・旋律の扱いを変える。
小節番号は 0 から。イントロの小節のあとにループ区間が続く。
"""
from score import Song, pad_chords, stabs, chord_at, bass_line, arpeggio, power_chords, strings_ostinato, voicing, chord, nm

# ---------------------------------------------------------------- メインテーマ（全曲の核）

THEME = ('A4:.5 D5:1 E5:.5 F#5:1.5 A5:.5 | G#5:1.5 F#5:.5 E5:1 B4:1 | D5:1.5 C#5:.5 B4:1 F#5:1 | E5:1.5 D5:.5 C#5:1 A4:1 | '
         'A4:.5 D5:1 E5:.5 F#5:1.5 A5:.5 | B5:1.5 A5:.5 G#5:1 E5:1 | D5:1 E5:.5 F#5:1 G5:1 A5:.5 | A5:3 G5:.5 E5:.5 | '
         'A4:.5 D5:1 E5:.5 F#5:1.5 A5:.5 | G#5:1.5 F#5:.5 E5:1 G#5:1 | B5:1.5 A5:.5 F#5:1 D5:1 | E5:1.5 F#5:.5 G5:1 A5:1 | '
         'B5:1.5 A5:.5 G5:1 B5:1 | C#6:1.5 B5:.5 A5:1 E5:1 | F#5:1 B5:1 D6:1.5 C#6:.5 | D6:3 r:1')
THEME_CH = 'D | E/D | Bm | G A | D | E/D | G | Asus4 A | D | E/D | Bm | G A | G | A | Bm G | D'


def cells(text):
    return [c.strip() for c in text.split('|')]


def sub(text, a, b):
    return ' | '.join(cells(text)[a:b])


def transpose(text, semis):
    """旋律の文字列を移調（音名で返す）"""
    names = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B']
    out = []
    for tok in text.split():
        if tok == '|':
            out.append(tok)
            continue
        ps, rest = tok.split(':', 1)
        if ps in ('r', '-'):
            out.append(tok)
            continue
        new = []
        for p in ps.split('/'):
            m = nm(p) + semis
            new.append(f'{names[m % 12]}{m // 12 - 1}')
        out.append('/'.join(new) + ':' + rest)
    return ' '.join(out)


# ---------------------------------------------------------------- ドラムの共通部品

def groove(s, bar0, bars, pats, vel=1.0, crash='crash', crash_v=0.95, swing=0.0, every=None):
    for i in range(bars):
        s.grid(bar0 + i, pats, vel=vel, swing=swing)
        if crash and (i == 0 or (every and i % every == 0)):
            s.hit(s.b(bar0 + i), crash, crash_v)


def fill(s, bar, start=2.0, kinds=('snare', 'tom_h', 'tom_h', 'tom_m', 'tom_m', 'tom_l', 'tom_l', 'tom_f'), step=0.25, v=0.85, kick=True):
    t = start
    for i, k in enumerate(kinds):
        if t > 3.99:
            break
        s.hit(s.b(bar, t), k, v * (0.78 + 0.22 * i / max(1, len(kinds) - 1)))
        if kick and i % 2 == 0:
            s.hit(s.b(bar, t), 'kick', 0.6)
        t += step


def snare_build(s, bar0, bars=4, kind='snare', stop_last=True):
    """4小節のスネア・ビルドアップ（4分→8分→16分→16分）"""
    rates = [1.0, 0.5, 0.25, 0.25][-bars:]
    for i, r in enumerate(rates):
        n = int(4 / r)
        for k in range(n):
            pos = k * r
            if stop_last and i == bars - 1 and pos >= 3.0:
                break
            v = 0.35 + 0.6 * (i * 4 + pos) / (bars * 4)
            s.hit(s.b(bar0 + i, pos), kind, v)
        s.grid(bar0 + i, {'kick': 'x...x...x...x...' if i < bars - 1 else 'x...x...x.......'}, vel=0.5 + 0.12 * i)


def timp_hits(s, part, bars_beats, v=0.9):
    for (bar, beat, p) in bars_beats:
        s.n(part, s.b(bar, beat), 1.0, nm(p) if isinstance(p, str) else p, v)


def roots(s, part, bar0, bars, octave_low=36, v=0.8, length_mul=1.0):
    """各和音の根音（ベース音）を伸ばす"""
    for bar, pos, ln, sym in s.chords_in(bar0, bars):
        r, iv, bs = chord(sym)
        p = octave_low + ((bs - octave_low) % 12)
        s.n(part, s.b(bar, pos), ln * length_mul, p, v)


def std_reverbs(s, hall='hall', hall_gain=0.0, duck=(0.2, 0.15)):
    s.reverbs = {
        'hall': dict(preset=hall, gain=hall_gain, duck=duck, hp=200, lp=8500),
        'room': dict(preset='room', gain=-3, hp=150, lp=9000),
        'plate': dict(preset='plate', gain=-3, hp=250, lp=9500),
    }


def augment(text, f):
    """旋律の音価を f 倍にする（小節線は外す。mel(check=False) で使う）"""
    out = []
    for tok in text.split():
        if tok == '|':
            continue
        ps, ln = tok.split(':')
        out.append(f'{ps}:{float(ln) * f:g}')
    return ' '.join(out)


def orchestra(s, hall=-4):
    """オーケストラ一式（音符が入ったパートだけが描画される）"""
    s.part('vln', 'strings', dict(level=-24, send={'hall': hall}), section='violins')
    s.part('vla', 'strings', dict(level=-28, send={'hall': hall}), section='violas')
    s.part('vc', 'strings', dict(level=-27, send={'hall': hall - 1}), section='celli')
    s.part('cb', 'strings', dict(level=-29, send={'hall': hall - 2}), section='basses')
    s.part('spic', 'strings', dict(level=-26, send={'hall': hall - 4}), art='spiccato', section='ensemble')
    s.part('marc', 'strings', dict(level=-26, send={'hall': hall - 2}), art='marcato', section='ensemble')
    s.part('tpt', 'brass', dict(level=-23, send={'hall': hall - 2}), kind='trumpets')
    s.part('hrn', 'brass', dict(level=-24, send={'hall': hall - 1}), kind='horns')
    s.part('tbn', 'brass', dict(level=-26, send={'hall': hall - 2}), kind='trombones')
    s.part('tuba', 'brass', dict(level=-29, send={'hall': hall - 3}), kind='tuba')
    s.part('choir', 'choir', dict(level=-27, send={'hall': hall + 2}), vowel='a')
    s.part('timp', 'timpani', dict(level=-25, send={'hall': hall - 2}))
    s.part('harp', 'harp', dict(level=-28, send={'hall': hall}))
    s.part('cel', 'fm', dict(level=-29, send={'hall': hall - 2}, delay=(.75, .5, .3, -12)), kind='celesta')


def drum_mix(kick=-21, snare=-22, toms=-25, cym=-28, perc=-27, snare_send=None):
    return {
        'kick': dict(level=kick, eq=[('peak', 60, 1, 2), ('peak', 350, 1, -4), ('peak', 3500, 1, 2)]),
        'snare': dict(level=snare, comp=(-14, 3, .003, .08), send=snare_send or {'plate': -8, 'room': -12}),
        'toms': dict(level=toms, send={'room': -8, 'hall': -14}),
        'cym': dict(level=cym, eq=[('hp', 400, .7, 0)]),
        'perc': dict(level=perc, send={'room': -10, 'hall': -12}),
    }


def synth_bass(s, name='bass', level=-21, duck=0.3, cutoff=800, **kw):
    s.part(name, 'mono', dict(level=level, comp=(-18, 4, .003, .1), duck=(duck, .12), eq=[('hp', 32, .7, 0), ('peak', 800, 1, 2)]),
           wave='bass', cutoff=cutoff, env_amt=2.2, vib=0, glide=0.0, gain=0.3, sub=0.45, **kw)


# ================================================================ S1 昼の海峡: メインテーマ（王道のロック＋オーケストラ）

def s1():
    s = Song('s1', '昼の海峡 — Skyline Run', 150, 4, 40, seed=101)
    std_reverbs(s)
    s.master = dict(lufs=-15.0, glue=(-14, 2.0, 0.02, 0.25), ceiling=-1.5)
    s.prog(0, 'D | E/D | G | A')
    s.prog(4, THEME_CH)
    s.prog(20, 'Bm | G | D | A | Bm | G | Em | F#sus4 F#')
    s.prog(28, 'Gmaj7 | A | F#m7 | Bm')
    s.prog(32, 'Em7 | G | Asus4 | A')
    s.prog(36, sub(THEME_CH, 8, 16))

    s.part('lead', 'mono', dict(level=-19, eq=[('hp', 180, .7, 0), ('peak', 2800, 1, 2)], comp=(-20, 3, .005, .12),
                                send={'hall': -10}, delay=(.75, 1.0, .28, -16)),
           wave='supersaw', voices=7, detune=16, cutoff=3000, env_amt=1.4, vib=14, gain=0.25, glide=0.035, octave_layer=0.12)
    s.part('cel', 'fm', dict(level=-29, send={'hall': -6}, delay=(.75, .5, .3, -12)), kind='celesta')
    s.part('tpt', 'brass', dict(level=-23, send={'hall': -6}), kind='trumpets')
    s.part('hrn', 'brass', dict(level=-24, send={'hall': -5}), kind='horns')
    s.part('tbn', 'brass', dict(level=-26, send={'hall': -6}), kind='trombones')
    s.part('vln', 'strings', dict(level=-24, send={'hall': -4}), section='violins')
    s.part('vla', 'strings', dict(level=-28, send={'hall': -4}), section='violas')
    s.part('vc', 'strings', dict(level=-27, send={'hall': -5}), section='celli')
    s.part('spic', 'strings', dict(level=-26, send={'hall': -8}), art='spiccato', section='ensemble')
    s.part('choir', 'choir', dict(level=-27, send={'hall': -2}), vowel='a')
    s.part('pad', 'supersaw', dict(level=-30, duck=(.5, .18), send={'hall': -8}, eq=[('hp', 250, .7, 0)]),
           voices=5, cutoff=2200, env_amt=0.4, a=0.05, r=0.6, s=0.9, gain=0.15)
    s.part('arp', 'pluck', dict(level=-28, duck=(.35, .15), delay=(.75, .5, .35, -10), send={'hall': -12}, eq=[('hp', 300, .7, 0)]),
           cutoff=1100, decay=0.15)
    s.part('gtr', 'guitar', dict(level=-24, send={'room': -16}), mode='dist')
    s.part('bass', 'mono', dict(level=-21, comp=(-18, 4, .003, .1), duck=(.3, .12), eq=[('hp', 32, .7, 0), ('peak', 900, 1, 2)]),
           wave='bass', cutoff=850, env_amt=2.2, vib=0, glide=0.0, gain=0.3, sub=0.45)
    s.part('timp', 'timpani', dict(level=-25, send={'hall': -6}))
    s.drum_mix = {
        'kick': dict(level=-21, eq=[('peak', 60, 1, 2), ('peak', 350, 1, -4), ('peak', 3500, 1, 2)]),
        'snare': dict(level=-22, comp=(-14, 3, .003, .08), send={'plate': -8, 'room': -12}),
        'toms': dict(level=-25, send={'room': -8}),
        'cym': dict(level=-28, eq=[('hp', 400, .7, 0)]),
        'perc': dict(level=-28),
    }

    # ---- イントロ（0-3）: 金管のファンファーレ
    fan = 'D5:.75 D5:.25 D5:.5 A5:2.5 | G#5:.75 E5:.25 B5:3 | B5:.75 A5:.25 G5:.5 D6:2.5 | C#6:1.5 B5:.5 A5:2'
    s.mel('tpt', 0, fan, v=0.9)
    s.mel('hrn', 0, transpose(fan, -12), v=0.85)
    roots(s, 'tbn', 0, 4, octave_low=38, v=0.85)
    pad_chords(s, 'vln', 0, 4, lo=62, hi=81, n=3, v=0.75)
    pad_chords(s, 'vla', 0, 4, lo=55, hi=69, n=2, v=0.7)
    roots(s, 'vc', 0, 4, octave_low=38, v=0.8)
    bass_line(s, 'bass', 0, 4, 'R---------------', octave=1, v=0.8)
    timp_hits(s, 'timp', [(0, 0, 'D2'), (1, 0, 'D2'), (2, 0, 'G2')])
    s.n('timp', s.b(3), 3.0, nm('A2'), 0.85, roll=True)
    for b in range(3):
        s.hit(s.b(b), 'crash', 0.9)
        s.hit(s.b(b), 'kick', 0.95)
        s.hit(s.b(b, 2.5), 'kick', 0.6)
    s.hit(s.b(3), 'kick', 0.9)
    s.hit(s.b(3), 'splash', 0.7)
    fill(s, 3, start=1.0, kinds=('snare',) * 4 + ('tom_h', 'tom_h', 'tom_m', 'tom_m', 'tom_l', 'tom_l', 'tom_f', 'tom_f'), v=0.9)
    s.fx(s.b(2), 'swell', 8, 0.8)

    # ---- A1（4-11）: テーマ前半。リードとミュートしたギター
    s.mel('lead', 4, sub(THEME, 0, 8), v=0.82)
    pm = [(i * 0.5, 0.5) for i in range(8)]
    power_chords(s, 'gtr', 4, 8, pm, lowest=38, v=0.8, palm={i * 0.5 for i in range(8)})
    bass_line(s, 'bass', 4, 8, 'R-R-R-R-R-R-O-R-', octave=1)
    arpeggio(s, 'arp', 4, 8, order=(0, 1, 2, 3, 2, 1, 3, 1), rate=0.25, lo=62, n=4, v=0.65)
    pad_chords(s, 'pad', 4, 8, lo=57, hi=72, n=3, v=0.6)
    rock = {'kick': 'X.....x.X.......', 'snare': '....X.......X...', 'hat_c': 'x.o.x.o.x.o.x.o.'}
    groove(s, 4, 8, rock)
    fill(s, 11, start=3.0, kinds=('snare', 'snare', 'tom_m', 'tom_l'))
    s.hit(s.b(4), 'kick', 1.0)

    # ---- A2（12-19）: テーマ後半。弦の対旋律、ホルン、開放したギター
    s.mel('lead', 12, sub(THEME, 8, 16), v=0.86)
    s.mel('vln', 12, 'F#4:4 | G#4:4 | F#4:4 | G4:2 A4:2 | B4:4 | C#5:4 | D5:2 B4:2 | A4:3 r:1', v=0.72)
    pad_chords(s, 'hrn', 12, 8, lo=53, hi=67, n=3, v=0.6)
    power_chords(s, 'gtr', 12, 8, [(i * 0.5, 0.5) for i in range(8)], lowest=38, v=0.85, palm={0.5, 1.5, 2.5, 3.5})
    bass_line(s, 'bass', 12, 8, 'R-R-O-R-R-R-O-R-', octave=1)
    arpeggio(s, 'arp', 12, 8, order=(0, 1, 2, 3, 2, 1, 3, 1), rate=0.25, lo=62, n=4, v=0.65)
    rock2 = {'kick': 'X.....x.X.x.....', 'snare': '....X.......X..o', 'hat_c': 'x.x.x.x.x.x.x...', 'hat_o': '..............x.'}
    groove(s, 12, 8, rock2, every=4)
    fill(s, 19, start=2.0)
    timp_hits(s, 'timp', [(12, 0, 'D2'), (16, 0, 'G2')])

    # ---- B（20-27）: ハーフタイムと弦のきざみ、合唱。旋律は短調へ
    s.mel('lead', 20, 'F#5:2 E5:1 D5:1 | D5:1.5 E5:.5 B4:2 | A4:1 D5:1 F#5:1 A5:1 | G5:2 E5:1 C#5:1 | '
                      'D5:2 F#5:1 B5:1 | B5:1.5 A5:.5 G5:1 D5:1 | E5:1 G5:1 B5:1 E6:1 | C#6:2 A#5:2', v=0.84)
    s.mel('vln', 20, 'F#4:2 E4:1 D4:1 | D4:1.5 E4:.5 B3:2 | A3:1 D4:1 F#4:1 A4:1 | G4:2 E4:1 C#4:1 | '
                     'D4:2 F#4:1 B4:1 | B4:1.5 A4:.5 G4:1 D4:1 | E4:1 G4:1 B4:1 E5:1 | C#5:2 A#4:2', v=0.6, check=False)
    strings_ostinato(s, 'spic', 20, 8, pattern='0120 1201 2012 0120', lo=54, hi=70, v=0.75)
    pad_chords(s, 'choir', 20, 8, lo=57, hi=74, n=3, v=0.7)
    roots(s, 'vc', 20, 8, octave_low=38, v=0.75)
    power_chords(s, 'gtr', 20, 8, [(0, 2.5), (2.5, 1.5)], lowest=38, v=0.85)
    bass_line(s, 'bass', 20, 8, 'R-------R---R---', octave=1)
    half = {'kick': 'X.......x.x.....', 'snare': '........X.......', 'hat_c': 'x.x.x.x.x.x.x.x.', 'tom_f': '..o.......o...o.'}
    groove(s, 20, 8, half, every=4)
    fill(s, 27, start=2.0, kinds=('snare', 'snare', 'snare', 'snare', 'tom_h', 'tom_m', 'tom_l', 'tom_f'))
    timp_hits(s, 'timp', [(20, 0, 'B1'), (24, 0, 'B1'), (27, 0, 'F#2'), (27, 2, 'F#2')])

    # ---- ブレイク（28-31）: 打楽器を抜いて、弦がテーマを引き伸ばして歌う
    s.mel('vln', 28, 'A4:1 D5:2 E5:1 | F#5:4 | E5:2 D5:1 C#5:1 | D5:4', v=0.7)
    pad_chords(s, 'vla', 28, 4, lo=55, hi=69, n=3, v=0.6)
    arpeggio(s, 'arp', 28, 4, order=(0, 1, 2, 3, 2, 1, 3, 1), rate=0.25, lo=62, n=4, v=0.4)
    arpeggio(s, 'cel', 28, 4, order=(3, 2, 1, 2), rate=0.5, lo=74, hi=96, n=4, v=0.6, length=1.0)
    pad_chords(s, 'pad', 28, 4, lo=57, hi=72, n=3, v=0.45)
    roots(s, 'vc', 28, 4, octave_low=38, v=0.55)
    for b in range(28, 32):
        s.grid(b, {'shaker': 'o.g.o.g.o.g.o.g.'})
    s.hit(s.b(28), 'crash', 0.7)

    # ---- ビルド（32-35）
    s.mel('vln', 32, 'B4:4 | D5:4 | E5:4 | C#5:2 E5:2', v=0.75)
    s.mel('vla', 32, 'G4:4 | B4:4 | A4:4 | A4:4', v=0.65)
    pad_chords(s, 'hrn', 32, 4, lo=55, hi=67, n=3, v=0.55)
    snare_build(s, 32, 4)
    s.n('timp', s.b(34), 7.0, nm('A2'), 0.9, roll=True)
    bass_line(s, 'bass', 32, 4, 'R-R-R-R-R-R-R-R-', octave=1, v=0.75)
    power_chords(s, 'gtr', 32, 4, [(i * 0.5, 0.5) for i in range(8)], lowest=38, v=0.75, palm={i * 0.5 for i in range(8)})
    s.fx(s.b(32), 'riser', 16, 0.9)
    s.fx(s.b(36), 'impact', 4, 0.9)

    # ---- 総奏（36-43）: テーマ後半を全員で
    s.mel('lead', 36, sub(THEME, 8, 16), v=0.9)
    s.mel('tpt', 36, sub(THEME, 8, 16), v=0.8)
    s.mel('hrn', 36, transpose(sub(THEME, 8, 16), -12), v=0.8)
    s.mel('vln', 36, sub(THEME, 8, 16), v=0.75)
    pad_chords(s, 'choir', 36, 8, lo=57, hi=74, n=3, v=0.75)
    pad_chords(s, 'vla', 36, 8, lo=55, hi=69, n=3, v=0.65)
    roots(s, 'tbn', 36, 8, octave_low=38, v=0.8)
    roots(s, 'vc', 36, 8, octave_low=38, v=0.8)
    power_chords(s, 'gtr', 36, 8, [(i * 0.5, 0.5) for i in range(8)], lowest=38, v=0.9, palm={0.5, 1.5, 2.5, 3.5})
    bass_line(s, 'bass', 36, 8, 'R-R-O-R-R-R-O-R-', octave=1)
    tutti = {'kick': 'X.x...x.X.x...x.', 'snare': '....X.......X...', 'ride': 'x.x.x.x.x.x.x.x.'}
    groove(s, 36, 8, tutti, every=2)
    fill(s, 43, start=2.0)
    timp_hits(s, 'timp', [(36, 0, 'D2'), (38, 0, 'B1'), (40, 0, 'G2'), (41, 0, 'A2'), (42, 0, 'B1'), (43, 0, 'D2')])
    s.fx(s.b(43), 'swell', 4, 0.6)
    return s


# ================================================================ S2 夕暮れの峡谷: B マイナー、ハーフタイム。スライド風リードとクリーンギター

def s2():
    s = Song('s2', '夕暮れの峡谷 — Canyon Dusk', 136, 2, 32, seed=202)
    std_reverbs(s, hall_gain=-1)
    s.master = dict(lufs=-15.5, glue=(-15, 2.0, 0.02, 0.25), ceiling=-1.5)
    orchestra(s)
    s.prog(0, 'Bm | F#sus4 F#')
    A = 'Bm | Gmaj7 | D | A | Bm | Gmaj7 | Em7 | F#sus4 F#'
    s.prog(2, A)
    s.prog(10, A)
    s.prog(18, 'Em | F#m | G | A | Em | F#m | G A | F#')
    s.prog(26, 'Bm | Bm/A | Gmaj7 | F# | Bm | Bm/A | Gmaj7 | F#sus4 F#')
    s.part('lead', 'mono', dict(level=-19, eq=[('hp', 200, .7, 0), ('peak', 1800, 1, 2)], comp=(-20, 3, .005, .12),
                                send={'hall': -8}, delay=(1.0, 1.5, .3, -14)),
           wave='sawsq', glide=0.09, vib=22, vib_delay=0.3, cutoff=2300, env_amt=1.0, drive=1.5, gain=0.25)
    s.part('cgt', 'guitar', dict(level=-25, send={'hall': -10}, delay=(.75, .75, .35, -11)), mode='clean', double=False, pan=0.25)
    s.part('gtr', 'guitar', dict(level=-25, send={'room': -14}), mode='crunch')
    synth_bass(s, cutoff=650)
    s.part('choiro', 'choir', dict(level=-27, send={'hall': -2}), vowel='o')
    s.drum_mix = drum_mix(toms=-23)

    # イントロ（0-1）
    s.mel('lead', 0, 'B4:2 F#5:2 | E5:2 C#5:1 A#4:1', v=0.8)
    arpeggio(s, 'cgt', 0, 2, order=(0, 1, 2, 1, 3, 2, 1, 2), rate=0.5, lo=59, hi=79, n=4, v=0.7)
    pad_chords(s, 'hrn', 0, 2, lo=54, hi=66, n=3, v=0.55)
    s.n('timp', s.b(1), 4.0, nm('F#2'), 0.8, roll=True)
    s.hit(s.b(0), 'crash', 0.7)
    s.hit(s.b(0), 'kick', 0.9)
    fill(s, 1, start=3.0, kinds=('tom_m', 'tom_m', 'tom_l', 'tom_f'))

    # A（2-9）: テーマの短調版をスライドで
    s.mel('lead', 2, 'F#4:.5 B4:1 C#5:.5 D5:1.5 F#5:.5 | F#5:2 E5:1 D5:1 | D5:1.5 C#5:.5 A4:1 F#4:1 | E4:2 r:1 A4:.5 C#5:.5 | '
                     'F#4:.5 B4:1 C#5:.5 D5:1.5 F#5:.5 | G5:2 F#5:1 D5:1 | E5:1.5 D5:.5 B4:1 G5:1 | F#5:3 r:1', v=0.82)
    arpeggio(s, 'cgt', 2, 8, order=(0, 1, 2, 1, 3, 2, 1, 2), rate=0.5, lo=59, hi=79, n=4, v=0.7)
    pad_chords(s, 'hrn', 2, 8, lo=54, hi=66, n=3, v=0.45)
    bass_line(s, 'bass', 2, 8, 'R-------R-R-R---', octave=1)
    half = {'kick': 'X.....x...x.....', 'snare': '........X.......', 'hat_c': 'x.o.x.o.x.o.x.o.', 'tamb': '....x.......x...'}
    groove(s, 2, 8, half)
    fill(s, 9, start=3.0, kinds=('snare', 'snare', 'tom_l', 'tom_f'))

    # A'（10-17）: 旋律を変奏、ホルンが1オクターブ下で重なる、ギターを鳴らしきる
    var = ('F#4:.5 B4:1 C#5:.5 D5:1 E5:.5 F#5:.5 | G5:1.5 F#5:.5 E5:1 D5:1 | A5:1.5 F#5:.5 D5:1 A4:1 | C#5:2 E5:1 A5:1 | '
           'B5:1.5 A5:.5 F#5:1 D5:1 | G5:1.5 F#5:.5 E5:1 D5:1 | E5:1 G5:1 B5:1 D6:1 | C#6:2 A#5:2')
    s.mel('lead', 10, var, v=0.86)
    s.mel('hrn', 10, transpose(var, -12), v=0.6)
    pad_chords(s, 'vln', 10, 8, lo=62, hi=78, n=3, v=0.6)
    roots(s, 'vc', 10, 8, octave_low=38, v=0.7)
    arpeggio(s, 'cgt', 10, 8, order=(0, 1, 2, 1, 3, 2, 1, 2), rate=0.5, lo=59, hi=79, n=4, v=0.6)
    power_chords(s, 'gtr', 10, 8, [(0, 2.5), (2.5, 1.5)], lowest=40, v=0.85)
    bass_line(s, 'bass', 10, 8, 'R-------R-R-R-O-', octave=1)
    half2 = {'kick': 'X.....x...x...x.', 'snare': '........X.......', 'ride': 'x.x.x.x.x.x.x.x.', 'tamb': '....x.......x...', 'tom_f': '..............o.'}
    groove(s, 10, 8, half2, every=4)
    fill(s, 17, start=2.0)
    timp_hits(s, 'timp', [(10, 0, 'B1'), (14, 0, 'B1')])

    # B（18-25）: 平行調へ。トランペットとバイオリンが歌い、リードは休む
    bmel = ('B4:1.5 E5:.5 G5:2 | F#5:1.5 E5:.5 C#5:2 | D5:1 E5:1 G5:1 B5:1 | A5:3 E5:1 | '
            'G5:1.5 F#5:.5 E5:2 | A5:1.5 G5:.5 F#5:2 | G5:1 B5:1 A5:1 C#6:1 | A#5:4')
    s.mel('tpt', 18, bmel, v=0.8)
    s.mel('vln', 18, bmel, v=0.72)
    pad_chords(s, 'hrn', 18, 8, lo=53, hi=67, n=3, v=0.55)
    pad_chords(s, 'choir', 18, 8, lo=55, hi=72, n=3, v=0.6)
    roots(s, 'tbn', 18, 8, octave_low=38, v=0.7)
    arpeggio(s, 'cgt', 18, 8, order=(0, 1, 2, 3), rate=0.25, lo=59, hi=79, n=4, v=0.55)
    power_chords(s, 'gtr', 18, 8, [(i * 0.5, 0.5) for i in range(8)], lowest=40, v=0.8, palm={0.5, 1.5, 2.5, 3.5})
    bass_line(s, 'bass', 18, 8, 'R-R-R-R-R-R-O-R-', octave=1)
    full = {'kick': 'X.....x.X.......', 'snare': '....X.......X...', 'ride': 'x.x.x.x.x.x.x.x.', 'tamb': 'o.o.o.o.o.o.o.o.'}
    groove(s, 18, 8, full, every=4)
    fill(s, 25, start=2.0, kinds=('tom_h', 'tom_h', 'tom_m', 'tom_m', 'tom_l', 'tom_l', 'tom_f', 'tom_f'))
    timp_hits(s, 'timp', [(18, 0, 'E2'), (22, 0, 'E2'), (25, 0, 'F#2')])

    # C（26-33）: 太鼓のような低いタムと合唱、チェロが主題をゆっくり。後半で盛り上げて A へ
    s.mel('vc', 26, 'F#3:1 B3:2 C#4:1 | D4:4 | E4:2 D4:1 C#4:1 | C#4:4', v=0.75)
    pad_chords(s, 'choiro', 26, 8, lo=54, hi=70, n=3, v=0.6)
    arpeggio(s, 'cgt', 26, 8, order=(0, 1, 2, 1, 3, 2, 1, 2), rate=0.5, lo=59, hi=79, n=4, v=0.6)
    bass_line(s, 'bass', 26, 4, 'R---------------', octave=1, v=0.7)
    trib = {'tom_f': 'X..x..x.X..x..x.', 'tom_l': '......x.......x.', 'kick': 'X.......X.......', 'shaker': 'o.g.o.g.o.g.o.g.'}
    groove(s, 26, 4, trib, crash=None)
    s.mel('lead', 30, 'B5:4 | A5:4 | G5:2 F#5:1 E5:1 | F#5:3 r:1', v=0.85)
    pad_chords(s, 'vln', 30, 4, lo=62, hi=78, n=3, v=0.6)
    bass_line(s, 'bass', 30, 4, 'R-R-R-R-R-R-R-R-', octave=1, v=0.75)
    power_chords(s, 'gtr', 30, 4, [(i * 0.5, 0.5) for i in range(8)], lowest=40, v=0.75, palm={i * 0.5 for i in range(8)})
    snare_build(s, 30, 4)
    s.n('timp', s.b(32), 7.0, nm('F#2'), 0.85, roll=True)
    s.fx(s.b(30), 'riser', 16, 0.8)
    return s


# ================================================================ S3 夜明けの雲海: E メジャー。ハープとフルート、引き伸ばしたテーマ、軽いブレイクビーツ

def s3():
    s = Song('s3', '夜明けの雲海 — Above the Clouds', 126, 4, 32, seed=303)
    std_reverbs(s, hall='space', hall_gain=0, duck=(0.12, 0.2))
    s.master = dict(lufs=-16.0, glue=(-16, 1.8, 0.03, 0.3), ceiling=-1.5)
    orchestra(s, hall=-2)
    T = transpose(THEME, 2)
    s.prog(0, 'Emaj7 | F#/E | Emaj7 | F#/E')
    s.prog(4, 'E | E | F#/E | F#/E | C#m | C#m | A | B')
    s.prog(12, 'E | F#/E | C#m | A B | E | F#/E | A | Bsus4 B')
    s.prog(20, 'C#m | A | E | B | C#m | A | F#m7 | Bsus4 B')
    s.prog(28, 'E | F#/E | C#m | A B | A | B | C#m A | E')
    s.part('fl', 'mono', dict(level=-20, eq=[('hp', 250, .7, 0), ('peak', 2500, 1, 1.5)], send={'hall': -4}, delay=(.75, 1.0, .3, -16)),
           wave='flute', glide=0.03, vib=16, vib_delay=0.25, cutoff=5000, env_amt=0.5, a=0.03, r=0.25, gain=0.32)
    s.part('pad', 'pad', dict(level=-28, send={'hall': -4}, eq=[('hp', 200, .7, 0)]), cutoff=2200, a=1.2, r=2.0, gain=0.14, bright=0.4)
    synth_bass(s, level=-23, duck=0.15, cutoff=500)
    s.drum_mix = drum_mix(kick=-23, snare=-25, cym=-29, perc=-29, snare_send={'plate': -6, 'hall': -10})

    # イントロ（0-3）: 雲の上に出る
    pad_chords(s, 'pad', 0, 4, lo=56, hi=75, n=4, v=0.7)
    arpeggio(s, 'harp', 0, 4, order=(0, 1, 2, 3, 4, 3, 2, 1), rate=0.5, lo=52, hi=88, n=4, v=0.7, octaves=2)
    pad_chords(s, 'choir', 2, 2, lo=59, hi=76, n=3, v=0.55)
    s.mel('cel', 0, 'B5:1.5 E6:.5 F#6:2 | A#5:1.5 C#6:.5 F#6:2 | B5:1.5 E6:.5 G#6:2 | A#6:4', v=0.6)
    s.fx(s.b(2), 'swell', 8, 0.6)

    # A（4-11）: 引き伸ばしたテーマをフルートで
    s.mel('fl', 4, augment(sub(T, 0, 4), 2), v=0.8, check=False)
    arpeggio(s, 'harp', 4, 8, order=(0, 1, 2, 3, 4, 3, 2, 1), rate=0.5, lo=52, hi=88, n=4, v=0.65, octaves=2)
    pad_chords(s, 'vla', 4, 8, lo=56, hi=71, n=3, v=0.5)
    bass_line(s, 'bass', 4, 8, 'R---------R-----', octave=1, v=0.75)
    light = {'kick': 'X.........X.....', 'snare': '....X.......X...', 'hat_c': 'x.o.x.o.x.o.x.oo', 'shaker': 'g.o.g.o.g.o.g.o.'}
    groove(s, 4, 8, light, crash_v=0.6)

    # B（12-19）: 普通の速さのテーマをバイオリン、合唱が支える
    s.mel('vln', 12, sub(T, 0, 8), v=0.75)
    s.mel('vla', 12, transpose(sub(T, 0, 8), -12), v=0.55)
    pad_chords(s, 'choir', 12, 8, lo=56, hi=73, n=3, v=0.55)
    arpeggio(s, 'harp', 12, 8, order=(0, 1, 2, 3, 4, 3, 2, 1), rate=0.5, lo=52, hi=88, n=4, v=0.6, octaves=2)
    pad_chords(s, 'pad', 12, 8, lo=56, hi=75, n=4, v=0.5)
    bass_line(s, 'bass', 12, 8, 'R---R-----R-R---', octave=1)
    brk = {'kick': 'X.X.......X..x..', 'snare': '....X..o.o..X..o', 'hat_c': 'xoxoxoxoxoxoxoxo', 'tamb': '....x.......x...'}
    groove(s, 12, 8, brk, every=4, crash_v=0.75)
    fill(s, 19, start=3.0, kinds=('snare', 'snare', 'tom_m', 'tom_l'), v=0.7)

    # C（20-27）: フルートの新しい旋律、チェレスタの粒
    s.mel('fl', 20, 'G#5:1.5 E5:.5 C#5:2 | C#5:1 E5:1 A5:1.5 G#5:.5 | G#5:2 B5:1 E5:1 | F#5:3 D#5:1 | '
                    'E5:1.5 G#5:.5 C#6:2 | B5:1 A5:1 E5:1 C#5:1 | E5:1.5 F#5:.5 A5:1 C#6:1 | B5:2 A5:1 D#5:1', v=0.82)
    arpeggio(s, 'cel', 20, 8, order=(0, 2, 1, 3, 2, 1), rate=0.5, lo=68, hi=92, n=4, v=0.5)
    pad_chords(s, 'vc', 20, 8, lo=48, hi=62, n=2, v=0.55)
    pad_chords(s, 'pad', 20, 8, lo=56, hi=75, n=4, v=0.55)
    bass_line(s, 'bass', 20, 8, 'R-------R---R---', octave=1, v=0.75)
    groove(s, 20, 8, {'kick': 'X.........X.....', 'snare': '....o.......X...', 'hat_c': 'x.x.x.x.x.x.x.x.', 'shaker': 'o.g.o.g.o.g.o.g.'}, crash_v=0.6)
    s.fx(s.b(26), 'riser', 8, 0.6)
    fill(s, 27, start=2.0, kinds=('snare', 'snare', 'snare', 'snare', 'tom_h', 'tom_m', 'tom_l', 'tom_f'), v=0.75)

    # D（28-35）: テーマ後半の頂点。バイオリンとフルート、ホルン、合唱
    s.mel('vln', 28, sub(T, 8, 16), v=0.82)
    s.mel('fl', 28, sub(T, 8, 16), v=0.75)
    s.mel('hrn', 28, transpose(sub(T, 8, 16), -12), v=0.65)
    pad_chords(s, 'choir', 28, 8, lo=56, hi=73, n=3, v=0.7)
    roots(s, 'vc', 28, 8, octave_low=40, v=0.7)
    arpeggio(s, 'harp', 28, 8, order=(0, 1, 2, 3, 4, 3, 2, 1), rate=0.5, lo=52, hi=88, n=4, v=0.65, octaves=2)
    bass_line(s, 'bass', 28, 8, 'R---R-----R-R-O-', octave=1)
    groove(s, 28, 8, brk, every=2, crash_v=0.8)
    timp_hits(s, 'timp', [(28, 0, 'E2'), (32, 0, 'A2'), (35, 0, 'E2')])
    return s


# ================================================================ S4 夜の都市: F# マイナー、四つ打ちのシンセウェーブ

def s4():
    s = Song('s4', '夜の都市 — Neon Skyway', 120, 4, 32, seed=404)
    std_reverbs(s, hall_gain=-2, duck=(0.4, 0.2))
    s.reverbs['gate'] = dict(preset='gate', gain=-1, hp=200, lp=9000)
    s.master = dict(lufs=-14.5, glue=(-14, 2.5, 0.01, 0.15), ceiling=-1.5)
    orchestra(s)
    A = 'F#m | D | A | E | F#m | D | Bm | C#sus4 C#'
    s.prog(0, 'F#m | D | A | E')
    s.prog(4, A)
    s.prog(12, 'Bm | D | F#m | C# | Bm | D | E | C#')
    s.prog(20, 'Dmaj7 | C#m7 | Bm7 | C#sus4 C# | Dmaj7 | E | F#m | C#7')
    s.prog(28, A)
    s.part('lead', 'mono', dict(level=-19, eq=[('hp', 220, .7, 0)], send={'hall': -10}, delay=(.75, .75, .38, -11), chorus=(0.3, 9, 2.5, 0.5)),
           wave='square', pw=0.5, glide=0.025, vib=9, vib_delay=0.3, cutoff=3800, env_amt=1.2, gain=0.22)
    s.part('lead2', 'mono', dict(level=-20, eq=[('hp', 220, .7, 0)], send={'hall': -9}, delay=(.75, .5, .35, -12)),
           wave='sawsq', glide=0.04, vib=10, cutoff=3000, env_amt=1.6, gain=0.22, octave_layer=0.2)
    s.part('sbr', 'brass', dict(level=-24, duck=(.3, .12), send={'hall': -10}), kind='synth')
    s.part('ep', 'fm', dict(level=-26, chorus=(0.5, 12, 3, 0.7), send={'hall': -8}, delay=(.75, .75, .3, -14)), kind='epiano')
    s.part('arp', 'pluck', dict(level=-26, duck=(.45, .15), delay=(.75, .5, .4, -8), send={'hall': -12}, eq=[('hp', 300, .7, 0)]),
           cutoff=1000, decay=0.12, wave='pulse')
    s.part('pad', 'supersaw', dict(level=-28, duck=(.75, .22), send={'hall': -8}, eq=[('hp', 250, .7, 0)]),
           voices=7, cutoff=2600, env_amt=0.3, a=0.12, r=0.6, s=0.95, gain=0.15)
    s.part('choir', 'choir', dict(level=-28, send={'hall': -2}), vowel='u')
    synth_bass(s, duck=0.55, cutoff=1100)
    s.drum_mix = drum_mix(kick=-20, snare=-22, cym=-27, snare_send={'gate': -4, 'plate': -12})

    # イントロ（0-3）
    pad_chords(s, 'pad', 0, 4, lo=57, hi=73, n=4, v=0.6)
    arpeggio(s, 'arp', 0, 4, order=(0, 2, 1, 3), rate=0.25, lo=61, n=4, v=0.55)
    bass_line(s, 'bass', 2, 2, 'R-O-R-O-R-O-R-O-', octave=1, v=0.7)
    for b in (2, 3):
        s.grid(b, {'kick_e': 'x...x...x...x...', 'hat_c': 'o.o.o.o.o.o.o.o.' if b == 3 else '..o...o...o...o.'})
    s.fx(s.b(2), 'riser', 8, 0.7)

    # A（4-11）: 短調のテーマを矩形波で
    amel = ('C#5:.5 F#5:1 G#5:.5 A5:1.5 C#6:.5 | A5:1.5 G#5:.5 F#5:1 D5:1 | E5:1.5 C#5:.5 A4:1 C#5:1 | B4:1.5 G#4:.5 E4:1 B4:1 | '
            'C#5:.5 F#5:1 G#5:.5 A5:1.5 C#6:.5 | D6:1.5 C#6:.5 A5:1 F#5:1 | B5:1 A5:.5 F#5:1 D5:1 B4:.5 | C#5:3 r:1')
    s.mel('lead', 4, amel, v=0.82)
    pad_chords(s, 'pad', 4, 8, lo=57, hi=73, n=4, v=0.6)
    arpeggio(s, 'arp', 4, 8, order=(0, 2, 1, 3), rate=0.25, lo=61, n=4, v=0.6)
    bass_line(s, 'bass', 4, 8, 'R-O-R-O-R-O-R-O-', octave=1)
    four = {'kick_e': 'X...X...X...X...', 'clap': '....X.......X...', 'hat_c': '..x...x...x...x.', 'shaker': 'o.o.o.o.o.o.o.o.'}
    groove(s, 4, 8, four, crash_v=0.8)

    # B（12-19）: 別のリードと金管シンセ、エレピ
    bm = 'F#5:2 D5:1 B4:1 | A5:2 F#5:1 D5:1 | C#6:2 A5:1 F#5:1 | G#5:2 F5:1 C#5:1 | F#5:1 G#5:1 A5:1 B5:1 | A5:1.5 F#5:.5 D5:2 | E5:1 G#5:1 B5:1 E6:1 | F5:2 G#5:2'
    s.mel('lead2', 12, bm, v=0.84)
    stabs(s, 'sbr', 12, 8, [0.5, 1.5, 2.5, 3.5], lo=57, hi=72, n=3, v=0.7, length=0.35)
    stabs(s, 'ep', 12, 8, [0, 0.75, 2, 2.75], lo=57, hi=74, n=4, v=0.65, length=0.6)
    pad_chords(s, 'pad', 12, 8, lo=57, hi=73, n=4, v=0.5)
    arpeggio(s, 'arp', 12, 8, order=(0, 2, 1, 3), rate=0.25, lo=61, n=4, v=0.55)
    bass_line(s, 'bass', 12, 8, 'R-O-R-O-R-O-R-O-', octave=1)
    four2 = {'kick_e': 'X...X...X...X...', 'clap': '....X.......X...', 'snare_g': '....X.......X...', 'hat_c': 'x.x.x.x.x.x.x.x.', 'hat_o': '..x...x...x...x.'}
    groove(s, 12, 8, four2, every=4, crash_v=0.8)
    fill(s, 19, start=3.0, kinds=('snare_g', 'snare_g', 'tom_l', 'tom_f'), v=0.8)

    # C（20-27）: ブレイク（エレピの旋律と合唱）→ ビルド
    s.mel('ep', 20, 'F#5:1.5 E5:.5 C#5:2 | E5:1.5 C#5:.5 G#4:2 | F#4:1 A4:1 C#5:1 F#5:1 | F#5:2 F5:2', v=0.75)
    stabs(s, 'ep', 20, 4, [0, 2], lo=54, hi=66, n=3, v=0.5, length=1.8)
    pad_chords(s, 'choir', 20, 8, lo=56, hi=71, n=3, v=0.6)
    arpeggio(s, 'arp', 20, 8, order=(0, 2, 1, 3), rate=0.25, lo=61, n=4, v=0.45)
    bass_line(s, 'bass', 20, 4, 'R---------------', octave=1, v=0.7)
    for b in range(20, 24):
        s.grid(b, {'hat_c': '..o...o...o...o.', 'shaker': 'g.o.g.o.g.o.g.o.'})
    s.mel('lead2', 24, 'A5:4 | B5:4 | C#6:4 | B5:2 G#5:2', v=0.8)
    pad_chords(s, 'pad', 24, 4, lo=57, hi=73, n=4, v=0.6)
    bass_line(s, 'bass', 24, 4, 'R-R-R-R-R-R-R-R-', octave=1, v=0.75)
    snare_build(s, 24, 4, kind='snare_g')
    s.fx(s.b(24), 'riser', 16, 0.85)
    s.fx(s.b(28), 'impact', 4, 0.8)

    # D（28-35）: テーマを全員で
    s.mel('lead', 28, amel, v=0.88)
    s.mel('sbr', 28, transpose(amel, -12), v=0.7)
    pad_chords(s, 'choir', 28, 8, lo=56, hi=71, n=3, v=0.55)
    pad_chords(s, 'pad', 28, 8, lo=57, hi=73, n=4, v=0.65)
    stabs(s, 'ep', 28, 8, [0, 0.75, 2, 2.75], lo=57, hi=74, n=4, v=0.55, length=0.6)
    arpeggio(s, 'arp', 28, 8, order=(0, 2, 1, 3), rate=0.25, lo=61, n=4, v=0.6)
    bass_line(s, 'bass', 28, 8, 'RROORROORROORROO', octave=1)
    four3 = {'kick_e': 'X...X...X...X...', 'clap': '....X.......X...', 'snare_g': '....X.......X...', 'hat_c': 'xoxoxoxoxoxoxoxo', 'hat_o': '..x...x...x...x.'}
    groove(s, 28, 8, four3, every=4, crash_v=0.85)
    fill(s, 35, start=2.0, kinds=('snare_g',) * 4 + ('tom_h', 'tom_m', 'tom_l', 'tom_f'), v=0.8)
    return s


# ================================================================ S5 火山地帯: D フリギア寄りの短調。刻むギターと低音金管、和太鼓

def s5():
    s = Song('s5', '火山地帯 — Magma Run', 160, 2, 32, seed=505)
    std_reverbs(s, hall_gain=-2)
    s.master = dict(lufs=-14.5, glue=(-14, 2.2, 0.015, 0.2), ceiling=-1.5)
    orchestra(s, hall=-6)
    A = 'Dm | Eb | Dm | C Bb | Dm | Eb | Gm | A'
    s.prog(0, 'Dm | A')
    s.prog(2, A)
    s.prog(10, 'Bb | C | Dm | Dm | Bb | C | A | A')
    s.prog(18, 'Dm | Dm | Eb | Eb | Dm | Dm | C | A')
    s.prog(26, A)
    s.part('gtr', 'guitar', dict(level=-22, send={'room': -16}), mode='dist')
    s.part('gld', 'guitar', dict(level=-21, send={'hall': -10}, delay=(.75, .5, .25, -16)), mode='dist', double=False, pan=0.1, bright=1.2)
    s.part('choir', 'choir', dict(level=-26, send={'hall': -2}), vowel='o')
    synth_bass(s, duck=0.15, cutoff=700)
    s.drum_mix = drum_mix(kick=-21, snare=-21, cym=-28, perc=-23)
    riff = [(0, .5, False), (.5, .25, True), (.75, .25, True), (1, .5, False), (1.5, .25, True), (1.75, .25, True),
            (2, .25, True), (2.25, .25, True), (2.5, .5, False), (3, .25, True), (3.25, .25, True), (3.5, .5, False)]
    rr = [(p, l) for p, l, _ in riff]
    pm = {p for p, l, m in riff if m}

    # イントロ（0-1）
    power_chords(s, 'gtr', 0, 1, [(0, 4)], lowest=38, v=0.9)
    power_chords(s, 'gtr', 1, 1, rr, lowest=38, v=0.85, palm=pm)
    s.n('timp', s.b(0), 4.0, nm('D2'), 0.85, roll=True)
    s.hit(s.b(0), 'china', 0.9)
    s.hit(s.b(0), 'taiko', 1.0)
    s.hit(s.b(0), 'kick', 1.0)
    fill(s, 1, start=2.0, kinds=('tom_h', 'tom_h', 'tom_m', 'tom_m', 'tom_l', 'tom_l', 'tom_f', 'tom_f'))
    roots(s, 'tbn', 0, 2, octave_low=38, v=0.8)

    # A（2-9）: 低音金管のテーマ（短調）
    amel = ('A3:.5 D4:1 E4:.5 F4:1.5 A4:.5 | Bb4:1.5 A4:.5 G4:1 Eb4:1 | D4:1.5 E4:.5 F4:1 A4:1 | G4:1.5 E4:.5 F4:1 D4:1 | '
            'A3:.5 D4:1 E4:.5 F4:1.5 A4:.5 | Bb4:1.5 C5:.5 Bb4:1 G4:1 | D5:1.5 Bb4:.5 G4:1 Bb4:1 | A4:3 C#5:1')
    s.mel('hrn', 2, amel, v=0.88)
    s.mel('tbn', 2, transpose(amel, -12), v=0.82)
    roots(s, 'tuba', 2, 8, octave_low=26, v=0.8)
    power_chords(s, 'gtr', 2, 8, rr, lowest=38, v=0.85, palm=pm)
    bass_line(s, 'bass', 2, 8, 'R-R-R-R-R-R-R-R-', octave=1)
    heavy = {'kick': 'X.x.X.x.X.x.X.x.', 'snare': '....X.......X...', 'hat_c': 'x.x.x.x.x.x.x.x.'}
    groove(s, 2, 8, heavy, crash='china', every=2)
    fill(s, 9, start=3.0, kinds=('snare', 'snare', 'tom_l', 'tom_f'))
    timp_hits(s, 'timp', [(2, 0, 'D2'), (4, 0, 'D2'), (6, 0, 'D2'), (9, 0, 'A2'), (9, 2, 'A2')])

    # B（10-17）: 歪んだギターの旋律、合唱、2バスの連打
    bmel = ('F5:1.5 D5:.5 Bb4:1 D5:1 | E5:1.5 C5:.5 G4:1 C5:1 | D5:1 E5:.5 F5:1 G5:1 A5:.5 | A5:3 r:1 | '
            'Bb5:1.5 A5:.5 F5:1 D5:1 | C6:1.5 Bb5:.5 G5:1 E5:1 | C#5:1 E5:1 A5:1 C#6:1 | D6:2 C#6:2')
    s.mel('gld', 10, bmel, v=0.9)
    pad_chords(s, 'choir', 10, 8, lo=55, hi=70, n=3, v=0.7)
    strings_ostinato(s, 'spic', 10, 8, pattern='0101 0201 0101 0210', lo=50, hi=65, v=0.75)
    power_chords(s, 'gtr', 10, 8, [(0, 2), (2, 2)], lowest=38, v=0.85)
    bass_line(s, 'bass', 10, 8, 'R-R-R-R-R-R-R-R-', octave=1)
    dbl = {'kick': 'xxxxxxxxxxxxxxxx', 'snare': '....X.......X...', 'ride': 'x.x.x.x.x.x.x.x.'}
    groove(s, 10, 8, dbl, every=4)
    fill(s, 17, start=2.0)

    # C（18-25）: 和太鼓と合唱の詠唱、弦の低いきざみ → ビルド
    s.mel('choir', 18, 'D4:2 D4:1 E4:1 | F4:4 | Eb4:2 D4:1 Eb4:1 | G4:4 | F4:2 E4:1 D4:1 | A4:4 | G4:2 E4:2 | C#4:4', v=0.8)
    strings_ostinato(s, 'spic', 18, 8, pattern='0000 0101 0000 0201', lo=38, hi=55, v=0.75)
    roots(s, 'cb', 18, 8, octave_low=26, v=0.7)
    taiko = {'taiko': 'X..x..x.X.......', 'taiko_hi': '........x.x.x.x.', 'bassdrum': 'X...............'}
    groove(s, 18, 4, taiko, crash=None)
    groove(s, 22, 4, {**taiko, 'tom_f': 'x.x.x.x.x.x.x.x.'}, crash=None)
    snare_build(s, 22, 4)
    bass_line(s, 'bass', 22, 4, 'R-R-R-R-R-R-R-R-', octave=1, v=0.75)
    power_chords(s, 'gtr', 22, 4, [(i * 0.25, 0.25) for i in range(16)], lowest=38, v=0.7, palm={i * 0.25 for i in range(16)})
    s.n('timp', s.b(24), 7.0, nm('A2'), 0.9, roll=True)
    s.fx(s.b(22), 'riser', 16, 0.85)
    s.fx(s.b(26), 'impact', 4, 1.0)

    # D（26-33）: テーマを金管とギター全員で、トランペットが上に
    s.mel('hrn', 26, amel, v=0.9)
    s.mel('tbn', 26, transpose(amel, -12), v=0.85)
    s.mel('tpt', 26, transpose(amel, 12), v=0.8)
    pad_chords(s, 'choir', 26, 8, lo=55, hi=70, n=3, v=0.75)
    roots(s, 'tuba', 26, 8, octave_low=26, v=0.85)
    power_chords(s, 'gtr', 26, 8, rr, lowest=38, v=0.9, palm=pm)
    bass_line(s, 'bass', 26, 8, 'R-R-R-R-R-R-R-R-', octave=1)
    groove(s, 26, 6, heavy, crash='china', every=2)
    groove(s, 32, 2, dbl | {'snare': '....X.......X.XX'}, crash='crash')
    timp_hits(s, 'timp', [(26, 0, 'D2'), (28, 0, 'D2'), (30, 0, 'D2'), (32, 0, 'G2'), (33, 0, 'A2'), (33, 2, 'A2')])
    return s


# ================================================================ S6 宇宙要塞: D メジャー → E メジャー。オーケストラと合唱の大団円

def s6():
    s = Song('s6', '宇宙要塞 — Starfortress', 144, 4, 40, seed=606)
    std_reverbs(s, hall='space', hall_gain=0, duck=(0.2, 0.2))
    s.master = dict(lufs=-15.0, glue=(-15, 2.0, 0.02, 0.25), ceiling=-1.5)
    orchestra(s, hall=-3)
    s.prog(0, 'Dmaj7 | Em/D | Dmaj7 | A/C#')
    s.prog(4, sub(THEME_CH, 0, 8))
    s.prog(12, sub(THEME_CH, 8, 16))
    s.prog(20, 'Bm | G | Em | F# | Bm | G | C | A')
    s.prog(28, 'Em7 | F#m7 | G | A | Bm | C | D | Esus4 E')
    s.prog(36, 'E | F#/E | C#m | A B | A | B | C#m A | E')
    s.part('lead', 'mono', dict(level=-19, eq=[('hp', 180, .7, 0), ('peak', 2800, 1, 2)], comp=(-20, 3, .005, .12),
                                send={'hall': -9}, delay=(.75, 1.0, .25, -17)),
           wave='supersaw', voices=7, detune=18, cutoff=3200, env_amt=1.2, vib=12, gain=0.25, glide=0.035, octave_layer=0.15)
    s.part('arp', 'pluck', dict(level=-28, duck=(.3, .15), delay=(.75, .5, .4, -9), send={'hall': -9}, eq=[('hp', 350, .7, 0)]),
           cutoff=1400, decay=0.14)
    s.part('pad', 'pad', dict(level=-28, send={'hall': -4}, eq=[('hp', 200, .7, 0)]), cutoff=2000, a=1.0, r=1.8, gain=0.14, bright=0.4)
    synth_bass(s, duck=0.25, cutoff=700)
    s.drum_mix = drum_mix(kick=-22, snare=-22, toms=-23, perc=-24, snare_send={'hall': -8, 'plate': -10})

    # イントロ（0-3）: 要塞が見えてくる
    pad_chords(s, 'pad', 0, 4, lo=55, hi=74, n=4, v=0.65)
    s.part('choir', 'choir', dict(level=-26, send={'hall': 0}), vowel='o')
    pad_chords(s, 'choir', 0, 4, lo=55, hi=72, n=3, v=0.65)
    strings_ostinato(s, 'spic', 2, 2, pattern='0101 0101 0101 0101', lo=50, hi=66, v=0.6)
    roots(s, 'cb', 0, 4, octave_low=26, v=0.7)
    s.n('timp', s.b(3), 4.0, nm('A2'), 0.8, roll=True)
    s.fx(s.b(2), 'swell', 8, 0.7)

    # A（4-11）: ホルンが低くテーマを宣言、弦のきざみ、和太鼓
    s.mel('hrn', 4, transpose(sub(THEME, 0, 8), -12), v=0.88)
    s.mel('vc', 4, transpose(sub(THEME, 0, 8), -12), v=0.65)
    strings_ostinato(s, 'spic', 4, 8, pattern='0101 0201 0101 0210', lo=55, hi=70, v=0.7)
    arpeggio(s, 'arp', 4, 8, order=(0, 1, 2, 3, 2, 1), rate=0.25, lo=66, n=4, v=0.55)
    roots(s, 'cb', 4, 8, octave_low=26, v=0.7)
    bass_line(s, 'bass', 4, 8, 'R-------R-R-----', octave=1, v=0.8)
    epic = {'taiko': 'X.......X..x....', 'tom_l': '......x.......x.', 'snare': '....x.......x...', 'hat_c': 'x.x.x.x.x.x.x.x.'}
    groove(s, 4, 8, epic, crash_v=0.8)
    timp_hits(s, 'timp', [(4, 0, 'D2'), (8, 0, 'D2')])

    # B（12-19）: テーマ後半をトランペットとバイオリン、合唱。リズムが本格的に
    s.mel('tpt', 12, sub(THEME, 8, 16), v=0.85)
    s.mel('vln', 12, sub(THEME, 8, 16), v=0.75)
    pad_chords(s, 'choir', 12, 8, lo=55, hi=72, n=3, v=0.7)
    pad_chords(s, 'hrn', 12, 8, lo=53, hi=67, n=3, v=0.55)
    roots(s, 'tbn', 12, 8, octave_low=38, v=0.7)
    arpeggio(s, 'arp', 12, 8, order=(0, 1, 2, 3, 2, 1), rate=0.25, lo=66, n=4, v=0.6)
    bass_line(s, 'bass', 12, 8, 'R-R-R-R-R-R-O-R-', octave=1)
    drive = {'kick': 'X.....x.X.......', 'snare': '....X.......X...', 'ride': 'x.x.x.x.x.x.x.x.', 'taiko': 'X...............'}
    groove(s, 12, 8, drive, every=2)
    fill(s, 19, start=2.0)
    timp_hits(s, 'timp', [(12, 0, 'D2'), (14, 0, 'B1'), (16, 0, 'G2'), (18, 0, 'B1')])

    # C（20-27）: 短調の新しい旋律を合唱とバイオリンで
    cm = 'F#5:3 B4:1 | D5:3 G5:1 | G5:2 F#5:1 E5:1 | F#5:3 A#4:1 | B4:1 D5:1 F#5:1 B5:1 | B5:2 A5:1 G5:1 | G5:2 E5:1 C5:1 | C#5:2 E5:1 A5:1'
    s.mel('vln', 20, cm, v=0.8)
    s.mel('choir', 20, transpose(cm, -12), v=0.75)
    strings_ostinato(s, 'spic', 20, 8, pattern='0120 1201 2012 0120', lo=50, hi=66, v=0.7)
    pad_chords(s, 'hrn', 20, 8, lo=53, hi=67, n=3, v=0.5)
    roots(s, 'cb', 20, 8, octave_low=26, v=0.75)
    bass_line(s, 'bass', 20, 8, 'R-------R---R---', octave=1)
    halfe = {'kick': 'X.......X.x.....', 'snare': '........X.......', 'taiko': 'X.....x.........', 'hat_c': 'x.x.x.x.x.x.x.x.'}
    groove(s, 20, 8, halfe, every=4)
    timp_hits(s, 'timp', [(20, 0, 'B1'), (24, 0, 'B1'), (26, 0, 'C2'), (27, 0, 'A1')])

    # D（28-35）: 上昇しながら E メジャーへ転調するビルド
    s.mel('vln', 28, 'B4:4 | C#5:4 | D5:4 | E5:4 | F#5:4 | G5:4 | A5:4 | A5:2 G#5:2', v=0.78)
    pad_chords(s, 'vla', 28, 8, lo=55, hi=69, n=3, v=0.6)
    pad_chords(s, 'hrn', 28, 8, lo=53, hi=67, n=3, v=0.55)
    pad_chords(s, 'choir', 32, 4, lo=55, hi=72, n=3, v=0.65)
    roots(s, 'tbn', 28, 8, octave_low=38, v=0.7)
    strings_ostinato(s, 'spic', 28, 8, pattern='0101 0101 0101 0101', lo=50, hi=66, v=0.7)
    arpeggio(s, 'arp', 28, 8, order=(0, 1, 2, 3), rate=0.25, lo=66, n=4, v=0.55)
    bass_line(s, 'bass', 28, 8, 'R-R-R-R-R-R-R-R-', octave=1, v=0.75)
    groove(s, 28, 4, {'taiko': 'X.......X.......', 'tom_f': '....x.......x...', 'hat_c': 'x.x.x.x.x.x.x.x.'}, crash_v=0.7)
    snare_build(s, 32, 4)
    s.n('timp', s.b(34), 7.0, nm('B1'), 0.9, roll=True)
    s.fx(s.b(32), 'riser', 16, 0.9)
    s.fx(s.b(36), 'impact', 4, 1.0)

    # E（36-43）: E メジャーでテーマ後半を総奏
    TE = transpose(sub(THEME, 8, 16), 2)
    s.mel('lead', 36, TE, v=0.9)
    s.mel('tpt', 36, TE, v=0.8)
    s.mel('vln', 36, TE, v=0.75)
    s.mel('hrn', 36, transpose(TE, -12), v=0.75)
    pad_chords(s, 'choir', 36, 8, lo=56, hi=73, n=3, v=0.8)
    pad_chords(s, 'vla', 36, 8, lo=56, hi=70, n=3, v=0.65)
    roots(s, 'tbn', 36, 8, octave_low=40, v=0.8)
    roots(s, 'cb', 36, 8, octave_low=28, v=0.8)
    arpeggio(s, 'arp', 36, 8, order=(0, 1, 2, 3, 2, 1), rate=0.25, lo=68, n=4, v=0.6)
    bass_line(s, 'bass', 36, 8, 'R-R-O-R-R-R-O-R-', octave=1)
    tutti = {'kick': 'X.x...x.X.x...x.', 'snare': '....X.......X...', 'ride': 'x.x.x.x.x.x.x.x.', 'taiko': 'X.......X.......'}
    groove(s, 36, 8, tutti, every=2)
    fill(s, 43, start=2.0)
    timp_hits(s, 'timp', [(36, 0, 'E2'), (38, 0, 'C#2'), (40, 0, 'A1'), (41, 0, 'B1'), (42, 0, 'C#2'), (43, 0, 'E2')])
    return s


# ================================================================ ボス: E マイナー 164。弦のきざみと金管、ロックバンド

def boss():
    s = Song('boss', 'ボス戦 — Interceptor', 164, 2, 24, seed=707)
    std_reverbs(s, hall_gain=-2)
    s.master = dict(lufs=-14.5, glue=(-14, 2.2, 0.015, 0.2), ceiling=-1.5)
    orchestra(s, hall=-6)
    s.prog(0, 'Em | B')
    s.prog(2, 'Em | Em | C | D | Em | Em | Am | B')
    s.prog(10, 'C | D | Bm | Em | C | D | B | B')
    s.prog(18, 'Em | F | Em | F | Em | F | B | B')
    s.part('lead', 'mono', dict(level=-19, eq=[('hp', 200, .7, 0), ('peak', 2600, 1, 2)], comp=(-20, 3, .005, .12),
                                send={'hall': -11}, delay=(.5, .75, .25, -17)),
           wave='supersaw', voices=7, detune=20, cutoff=3400, env_amt=1.6, vib=10, gain=0.25, glide=0.03, drive=1.2)
    s.part('gtr', 'guitar', dict(level=-23, send={'room': -16}), mode='dist')
    synth_bass(s, duck=0.2, cutoff=900)
    s.drum_mix = drum_mix(kick=-21, snare=-21, cym=-28)
    ost = '0010 0201 0010 0210'

    # イントロ（0-1）: 警報のような弦と金管
    strings_ostinato(s, 'spic', 0, 2, pattern=ost, lo=52, hi=71, v=0.8)
    stabs(s, 'tbn', 0, 2, [0, 1.5, 3], lo=47, hi=62, n=3, v=0.8, length=0.5)
    s.mel('tpt', 1, 'F#5:1.5 F#5:.5 A5:1 D#6:1', v=0.85)
    s.n('timp', s.b(0), 4.0, nm('E2'), 0.8, roll=True)
    s.hit(s.b(0), 'crash', 0.9)
    s.hit(s.b(0), 'kick', 1.0)
    fill(s, 1, start=2.0, kinds=('snare',) * 4 + ('tom_h', 'tom_m', 'tom_l', 'tom_f'))
    s.fx(s.b(0), 'riser', 8, 0.7)

    # A（2-9）: テーマの頭を短調で、リードとトランペット
    amel = ('B4:.5 E5:1 F#5:.5 G5:1.5 B5:.5 | B5:1.5 A5:.5 G5:1 E5:1 | E5:1.5 G5:.5 C6:2 | B5:1 A5:1 F#5:1 D5:1 | '
            'B4:.5 E5:1 F#5:.5 G5:1.5 B5:.5 | E6:1.5 D6:.5 B5:1 G5:1 | A5:1.5 C6:.5 E6:1 C6:1 | D#6:2 B5:1 F#5:1')
    s.mel('lead', 2, amel, v=0.86)
    stabs(s, 'tpt', 2, 8, [0, 0.75, 2.5], lo=60, hi=74, n=3, v=0.65, length=0.3)
    strings_ostinato(s, 'spic', 2, 8, pattern=ost, lo=52, hi=71, v=0.75)
    power_chords(s, 'gtr', 2, 8, [(i * 0.5, 0.5) for i in range(8)], lowest=40, v=0.85, palm={0.5, 1.5, 2.5, 3.5})
    roots(s, 'tbn', 2, 8, octave_low=40, v=0.7)
    bass_line(s, 'bass', 2, 8, 'R-R-O-R-R-R-O-R-', octave=1)
    drive = {'kick': 'X.x...x.X.x...x.', 'snare': '....X.......X...', 'hat_c': 'xoxoxoxoxoxoxoxo'}
    groove(s, 2, 8, drive, every=4)
    fill(s, 9, start=3.0, kinds=('snare', 'snare', 'tom_l', 'tom_f'))
    timp_hits(s, 'timp', [(2, 0, 'E2'), (4, 0, 'C2'), (5, 0, 'D2'), (6, 0, 'E2'), (8, 0, 'A2'), (9, 0, 'B1')])

    # B（10-17）: 長調に寄って反撃。弦が旋律を重ねる
    bmel = ('G5:1.5 E5:.5 C5:1 E5:1 | F#5:1.5 A5:.5 D6:2 | D6:1.5 C#6:.5 B5:1 F#5:1 | G5:3 r:1 | '
            'G5:1.5 A5:.5 B5:1 C6:1 | D6:1.5 C6:.5 A5:1 F#5:1 | D#6:1.5 C#6:.5 B5:1 A5:1 | F#5:2 D#5:2')
    s.mel('lead', 10, bmel, v=0.86)
    s.mel('vln', 10, transpose(bmel, -12), v=0.7)
    pad_chords(s, 'hrn', 10, 8, lo=53, hi=67, n=3, v=0.6)
    strings_ostinato(s, 'spic', 10, 8, pattern=ost, lo=52, hi=71, v=0.7)
    power_chords(s, 'gtr', 10, 8, [(0, 1.5), (1.5, 1), (2.5, 1.5)], lowest=40, v=0.85)
    bass_line(s, 'bass', 10, 8, 'R-R-R-R-R-R-R-R-', octave=1)
    drive2 = {'kick': 'X.x...x.X.x...x.', 'snare': '....X.......X...', 'ride': 'x.x.x.x.x.x.x.x.'}
    groove(s, 10, 8, drive2, every=2)
    fill(s, 17, start=2.0)

    # C（18-25）: フリギアの不穏な部分。ホルンと合唱、低音金管、タム
    cmel = 'B4:2 C5:2 | A4:4 | B4:2 C5:2 | F5:4 | G5:2 E5:2 | A5:2 F5:2 | D#5:4 | F#5:4'
    s.mel('tpt', 18, cmel, v=0.8)
    s.mel('hrn', 18, transpose(cmel, -12), v=0.85)
    pad_chords(s, 'choir', 18, 8, lo=55, hi=71, n=3, v=0.7)
    s.mel('tbn', 18, 'E3:4 | F3:4 | E3:4 | F3:4 | E3:4 | F3:4 | B2:4 | B2:2 D#3:2', v=0.8)
    strings_ostinato(s, 'spic', 18, 8, pattern='0000 0101 0000 0201', lo=40, hi=57, v=0.8)
    power_chords(s, 'gtr', 18, 8, [(i * 0.25, 0.25) for i in range(16)], lowest=40, v=0.75, palm={i * 0.25 for i in range(16)})
    bass_line(s, 'bass', 18, 8, 'R-R-R-R-R-R-R-R-', octave=1)
    toms = {'kick': 'X.......X.......', 'tom_f': 'x..x..x.x..x..x.', 'tom_l': '..........x...x.', 'snare': '....X.......X...', 'hat_c': 'x.x.x.x.x.x.x.x.'}
    groove(s, 18, 6, toms, every=2, crash='china')
    snare_build(s, 24, 2)
    s.fx(s.b(24), 'riser', 8, 0.8)
    s.n('timp', s.b(24), 7.0, nm('B1'), 0.85, roll=True)
    return s


# ================================================================ 巨大戦艦・溶鉱炉: C マイナー 172。重い刻みと和太鼓、金属音

def boss2():
    s = Song('boss2', '巨大戦艦 — Dreadnought', 172, 2, 24, seed=808)
    std_reverbs(s, hall_gain=-3)
    s.master = dict(lufs=-14.0, glue=(-13, 2.5, 0.01, 0.18), ceiling=-1.5)
    orchestra(s, hall=-7)
    s.prog(0, 'Cm | G')
    s.prog(2, 'Cm | Cm | Ab | Bb | Cm | Cm | Fm | G')
    s.prog(10, 'Ab | Bb | Gm | Cm | Ab | Bb | G | G')
    s.prog(18, 'Cm | Db | Cm | Db | Cm | Db | G | G')
    s.part('gtr', 'guitar', dict(level=-21, send={'room': -16}), mode='dist')
    s.part('lead', 'mono', dict(level=-20, eq=[('hp', 200, .7, 0)], comp=(-20, 3, .005, .12), send={'hall': -10}, delay=(.5, .75, .25, -16)),
           wave='sawsq', glide=0.04, vib=14, cutoff=2800, env_amt=1.8, drive=2.0, gain=0.24, octave_layer=0.15)
    s.part('choir', 'choir', dict(level=-25, send={'hall': -1}), vowel='o')
    synth_bass(s, duck=0.15, cutoff=650)
    s.drum_mix = drum_mix(kick=-21, snare=-21, cym=-27, perc=-22)
    riff = [(0, .25, False), (.25, .25, True), (.5, .25, True), (.75, .25, False), (1, .25, True), (1.25, .25, True), (1.5, .5, False),
            (2, .25, True), (2.25, .25, True), (2.5, .25, False), (2.75, .25, True), (3, .25, True), (3.25, .25, True), (3.5, .5, False)]
    rr = [(p, l) for p, l, _ in riff]
    pm = {p for p, l, m in riff if m}

    # イントロ（0-1）: 汽笛のような低音金管と鉄の音
    s.mel('tbn', 0, 'C3:3 C3:.5 D3:.5 | Eb3:2 D3:1 B2:1', v=0.9)
    s.mel('tuba', 0, 'C2:4 | G1:4', v=0.85)
    s.hit(s.b(0), 'bassdrum', 1.0)
    s.hit(s.b(0), 'china', 0.9)
    s.hit(s.b(1), 'bassdrum', 0.9)
    for k in range(8):
        s.hit(s.b(1, k * 0.5), 'ride_bell', 0.4 + 0.07 * k, pan=0.5 if k % 2 else -0.5)
    fill(s, 1, start=3.0, kinds=('taiko', 'taiko', 'taiko_hi', 'taiko_hi'))

    # A（2-9）: テーマの頭を金管が低く、ギターの刻み
    amel = ('G4:.5 C5:1 D5:.5 Eb5:1.5 G5:.5 | F5:1.5 Eb5:.5 D5:1 Bb4:1 | C5:1.5 Eb5:.5 Ab5:2 | G5:1 F5:1 D5:1 Bb4:1 | '
            'G4:.5 C5:1 D5:.5 Eb5:1.5 G5:.5 | C6:1.5 Bb5:.5 G5:1 Eb5:1 | F5:1.5 Ab5:.5 C6:1 Ab5:1 | B5:2 G5:1 D5:1')
    s.mel('hrn', 2, transpose(amel, -12), v=0.9)
    s.mel('tbn', 2, transpose(amel, -24), v=0.85)
    power_chords(s, 'gtr', 2, 8, rr, lowest=36, v=0.88, palm=pm)
    roots(s, 'tuba', 2, 8, octave_low=24, v=0.8)
    bass_line(s, 'bass', 2, 8, 'R-R-R-R-R-R-R-R-', octave=1)
    hv = {'kick': 'X.xxX.x.X.xxX.x.', 'snare': '....X.......X...', 'hat_c': 'x.x.x.x.x.x.x.x.', 'ride_bell': '..x...x...x...x.'}
    groove(s, 2, 8, hv, crash='china', every=2)
    fill(s, 9, start=3.0, kinds=('taiko', 'taiko', 'tom_l', 'tom_f'))
    timp_hits(s, 'timp', [(2, 0, 'C2'), (4, 0, 'Ab2'), (5, 0, 'Bb2'), (6, 0, 'C2'), (8, 0, 'F2'), (9, 0, 'G2')])

    # B（10-17）: シンセリードと弦の旋律、合唱の和音
    bmel = ('Eb5:2 C5:1 Eb5:1 | D5:1.5 F5:.5 Bb5:2 | Bb5:1.5 A5:.5 G5:1 D5:1 | Eb5:3 r:1 | '
            'Eb5:1.5 F5:.5 G5:1 Ab5:1 | Bb5:1.5 Ab5:.5 F5:1 D5:1 | B5:1.5 A5:.5 G5:1 F5:1 | D5:2 B4:2')
    s.mel('lead', 10, bmel, v=0.86)
    s.mel('vln', 10, bmel, v=0.7)
    pad_chords(s, 'choir', 10, 8, lo=55, hi=70, n=3, v=0.7)
    power_chords(s, 'gtr', 10, 8, [(0, 1), (1, 1), (2, .5), (2.5, 1.5)], lowest=36, v=0.85)
    roots(s, 'tbn', 10, 8, octave_low=36, v=0.75)
    bass_line(s, 'bass', 10, 8, 'R-R-R-R-R-R-R-R-', octave=1)
    dbl = {'kick': 'xxxxxxxxxxxxxxxx', 'snare': '....X.......X...', 'ride': 'x.x.x.x.x.x.x.x.'}
    groove(s, 10, 8, dbl, every=4)
    fill(s, 17, start=2.0, kinds=('taiko', 'taiko', 'taiko', 'taiko', 'tom_l', 'tom_l', 'tom_f', 'tom_f'))

    # C（18-25）: 炉の鼓動。和太鼓と合唱の詠唱、半音の揺れ
    s.mel('choir', 18, 'C4:2 Db4:2 | F4:4 | C4:2 Db4:2 | Ab4:4 | G4:2 Ab4:2 | F4:4 | D4:4 | B3:4', v=0.85)
    s.mel('tbn', 18, 'C3:4 | Db3:4 | C3:4 | Db3:4 | C3:4 | Db3:4 | G2:4 | G2:4', v=0.85)
    strings_ostinato(s, 'spic', 18, 8, pattern='0000 0101 0000 0201', lo=43, hi=60, v=0.8)
    power_chords(s, 'gtr', 18, 6, rr, lowest=36, v=0.8, palm=pm)
    bass_line(s, 'bass', 18, 8, 'R-R-R-R-R-R-R-R-', octave=1)
    forge = {'taiko': 'X..x..x.X..x..x.', 'taiko_hi': '....x.......x...', 'kick': 'X.......X.......', 'ride_bell': 'x...x...x...x...'}
    groove(s, 18, 6, forge, crash='china', every=2)
    snare_build(s, 24, 2)
    s.n('timp', s.b(24), 7.0, nm('G2'), 0.9, roll=True)
    s.fx(s.b(24), 'riser', 8, 0.85)
    return s


# ================================================================ 最終決戦: D マイナー 168。合唱の主題 → 最後にメインテーマが長調で帰ってくる

def final():
    s = Song('final', '最終決戦 — Final Approach', 168, 2, 32, seed=909)
    std_reverbs(s, hall='space', hall_gain=-2, duck=(0.25, 0.18))
    s.master = dict(lufs=-14.5, glue=(-14, 2.2, 0.015, 0.2), ceiling=-1.5)
    orchestra(s, hall=-5)
    s.prog(0, 'Dm | A')
    s.prog(2, 'Dm | Bb | C | A | Dm | Bb | Gm | A')
    s.prog(10, 'Gm | A | Dm | Bb | Gm | A | Bb | A')
    s.prog(18, 'Bb | C | Dm | Dm | Bb | C | A | A')
    s.prog(26, sub(THEME_CH, 8, 16))
    s.part('lead', 'mono', dict(level=-19, eq=[('hp', 180, .7, 0), ('peak', 2800, 1, 2)], comp=(-20, 3, .005, .12),
                                send={'hall': -10}, delay=(.75, 1.0, .25, -17)),
           wave='supersaw', voices=7, detune=18, cutoff=3300, env_amt=1.4, vib=12, gain=0.25, glide=0.035, octave_layer=0.15)
    s.part('gtr', 'guitar', dict(level=-23, send={'room': -16}), mode='dist')
    s.part('choir', 'choir', dict(level=-24, send={'hall': 0}), vowel='a')
    synth_bass(s, duck=0.2, cutoff=850)
    s.drum_mix = drum_mix(kick=-21, snare=-21, cym=-28, perc=-24)

    # イントロ（0-1）: 合唱の一撃
    pad_chords(s, 'choir', 0, 2, lo=57, hi=74, n=3, v=0.85)
    roots(s, 'tbn', 0, 2, octave_low=38, v=0.85)
    roots(s, 'cb', 0, 2, octave_low=26, v=0.8)
    s.n('timp', s.b(0), 8.0, nm('D2'), 0.9, roll=True)
    s.hit(s.b(0), 'crash', 0.9)
    s.hit(s.b(0), 'taiko', 1.0)
    fill(s, 1, start=2.0, kinds=('snare',) * 4 + ('tom_h', 'tom_m', 'tom_l', 'tom_f'))
    s.fx(s.b(0), 'riser', 8, 0.7)

    # A（2-9）: 短調のテーマを合唱とトランペット
    amel = ('A4:.5 D5:1 E5:.5 F5:1.5 A5:.5 | Bb5:1.5 A5:.5 F5:1 D5:1 | C5:1.5 E5:.5 G5:1 C6:1 | A5:1.5 G5:.5 E5:1 C#5:1 | '
            'A4:.5 D5:1 E5:.5 F5:1.5 A5:.5 | D6:1.5 C6:.5 Bb5:1 F5:1 | G5:1.5 Bb5:.5 D6:1 Bb5:1 | A5:2 C#6:1 E6:1')
    s.mel('tpt', 2, amel, v=0.88)
    s.mel('choir', 2, transpose(amel, -12), v=0.85)
    s.mel('hrn', 2, transpose(amel, -12), v=0.7)
    strings_ostinato(s, 'spic', 2, 8, pattern='0010 0201 0010 0210', lo=52, hi=71, v=0.75)
    power_chords(s, 'gtr', 2, 8, [(i * 0.5, 0.5) for i in range(8)], lowest=38, v=0.85, palm={0.5, 1.5, 2.5, 3.5})
    roots(s, 'tbn', 2, 8, octave_low=38, v=0.75)
    bass_line(s, 'bass', 2, 8, 'R-R-O-R-R-R-O-R-', octave=1)
    epic = {'kick': 'X.x...x.X.x...x.', 'snare': '....X.......X...', 'hat_c': 'xoxoxoxoxoxoxoxo', 'taiko': 'X.......X.......'}
    groove(s, 2, 8, epic, every=2)
    fill(s, 9, start=3.0, kinds=('snare', 'snare', 'tom_l', 'tom_f'))
    timp_hits(s, 'timp', [(2, 0, 'D2'), (3, 0, 'Bb1'), (4, 0, 'C2'), (5, 0, 'A1'), (6, 0, 'D2'), (8, 0, 'G2'), (9, 0, 'A1')])

    # B（10-17）: シンセリードの新しい動機、弦のマルカート
    bmel = ('G5:1 A5:.5 Bb5:1 D6:1 Bb5:.5 | C#6:1.5 A5:.5 E5:2 | F5:1 E5:.5 D5:1 A5:1 F5:.5 | Bb5:3 r:1 | '
            'G5:1 A5:.5 Bb5:1 D6:1 Bb5:.5 | E6:1.5 C#6:.5 A5:2 | D6:1.5 C6:.5 Bb5:1 F5:1 | E5:2 A5:2')
    s.mel('lead', 10, bmel, v=0.86)
    stabs(s, 'marc', 10, 8, [0, 0.75, 1.5, 2.5, 3], lo=55, hi=72, n=3, v=0.75, length=0.4)
    pad_chords(s, 'hrn', 10, 8, lo=53, hi=67, n=3, v=0.55)
    power_chords(s, 'gtr', 10, 8, [(0, .75), (.75, .75), (1.5, 1), (2.5, .5), (3, 1)], lowest=38, v=0.85)
    roots(s, 'cb', 10, 8, octave_low=26, v=0.75)
    bass_line(s, 'bass', 10, 8, 'R-R-R-R-R-R-R-R-', octave=1)
    drive = {'kick': 'X.x...x.X.x...x.', 'snare': '....X.......X...', 'ride': 'x.x.x.x.x.x.x.x.'}
    groove(s, 10, 8, drive, every=4)
    fill(s, 17, start=2.0)

    # C（18-25）: 合唱の詠唱とティンパニ、最後の大きなビルド
    s.mel('choir', 18, 'D5:2 F5:2 | E5:2 G5:2 | F5:2 A5:2 | D5:4 | D5:2 F5:2 | G5:2 E5:2 | E5:2 C#5:2 | A4:2 E5:2', v=0.85)
    s.mel('vc', 18, 'D3:2 F3:2 | E3:2 G3:2 | F3:2 A3:2 | D3:4 | D3:2 F3:2 | G3:2 E3:2 | E3:2 C#3:2 | A2:2 E3:2', v=0.75)
    strings_ostinato(s, 'spic', 18, 8, pattern='0101 0101 0101 0101', lo=50, hi=66, v=0.75)
    roots(s, 'tbn', 18, 8, octave_low=38, v=0.75)
    bass_line(s, 'bass', 18, 8, 'R-------R-------', octave=1, v=0.8)
    groove(s, 18, 4, {'taiko': 'X..x..x.X.......', 'taiko_hi': '........x.x.x.x.', 'kick': 'X.......X.......'}, crash='crash')
    groove(s, 22, 2, {'taiko': 'X.x.X.x.X.x.X.x.', 'kick': 'X...X...X...X...'}, crash=None)
    snare_build(s, 24, 2)
    s.n('timp', s.b(22), 15.0, nm('A1'), 0.9, roll=True)
    s.fx(s.b(22), 'riser', 16, 0.9)
    s.fx(s.b(26), 'impact', 4, 1.0)

    # D（26-33）: メインテーマ後半が長調で帰ってくる。全員で
    T = sub(THEME, 8, 16)
    s.mel('lead', 26, T, v=0.92)
    s.mel('tpt', 26, T, v=0.85)
    s.mel('vln', 26, T, v=0.78)
    s.mel('hrn', 26, transpose(T, -12), v=0.8)
    pad_chords(s, 'choir', 26, 8, lo=57, hi=74, n=3, v=0.85)
    pad_chords(s, 'vla', 26, 8, lo=55, hi=69, n=3, v=0.65)
    roots(s, 'tbn', 26, 8, octave_low=38, v=0.85)
    roots(s, 'cb', 26, 8, octave_low=26, v=0.8)
    power_chords(s, 'gtr', 26, 8, [(i * 0.5, 0.5) for i in range(8)], lowest=38, v=0.9, palm={0.5, 1.5, 2.5, 3.5})
    bass_line(s, 'bass', 26, 8, 'R-R-O-R-R-R-O-R-', octave=1)
    tutti = {'kick': 'X.x...x.X.x...x.', 'snare': '....X.......X...', 'ride': 'x.x.x.x.x.x.x.x.', 'taiko': 'X.......X.......'}
    groove(s, 26, 8, tutti, every=2)
    fill(s, 33, start=2.0)
    timp_hits(s, 'timp', [(26, 0, 'D2'), (28, 0, 'B1'), (30, 0, 'G2'), (31, 0, 'A2'), (32, 0, 'B1'), (33, 0, 'D2')])
    return s


SONGS = {
    's1': s1,
    's2': s2,
    's3': s3,
    's4': s4,
    's5': s5,
    's6': s6,
    'boss': boss,
    'boss2': boss2,
    'final': final,
}
