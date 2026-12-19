"""Sky Ace BGM: 楽譜の記述（ノート、旋律の記法、和音、伴奏パターン）"""
import re
from dataclasses import dataclass, field

NAMES = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}


def nm(s):
    """'C#5' → 73"""
    m = re.fullmatch(r'([A-G])([#b]*)(-?\d)', s)
    if not m:
        raise ValueError(s)
    pc = NAMES[m.group(1)] + m.group(2).count('#') - m.group(2).count('b')
    return 12 * (int(m.group(3)) + 1) + pc


@dataclass
class Note:
    t: float
    d: float
    p: float
    v: float = 0.8
    x: dict = None


@dataclass
class Hit:
    t: float
    kind: str
    v: float = 0.8
    pan: float = None


QUAL = {
    '': (0, 4, 7), 'm': (0, 3, 7), '7': (0, 4, 7, 10), 'maj7': (0, 4, 7, 11), 'm7': (0, 3, 7, 10), 'sus4': (0, 5, 7),
    'sus2': (0, 2, 7), 'add9': (0, 4, 7, 14), 'madd9': (0, 3, 7, 14), '5': (0, 7), 'dim': (0, 3, 6), '6': (0, 4, 7, 9),
    'm6': (0, 3, 7, 9), '7sus4': (0, 5, 7, 10), 'aug': (0, 4, 8), 'maj9': (0, 4, 7, 11, 14), 'm9': (0, 3, 7, 10, 14),
}


def chord(sym):
    """'E/D' → (root_pc, intervals, bass_pc)"""
    m = re.fullmatch(r'([A-G][#b]?)(maj9|maj7|madd9|m9|m7|m6|7sus4|sus4|sus2|add9|dim|aug|m|7|5|6)?(?:/([A-G][#b]?))?', sym)
    if not m:
        raise ValueError(sym)
    root = nm(m.group(1) + '4') % 12
    iv = QUAL[m.group(2) or '']
    bass = nm(m.group(3) + '4') % 12 if m.group(3) else root
    return root, iv, bass


def chord_pcs(sym):
    r, iv, _ = chord(sym)
    return sorted({(r + i) % 12 for i in iv})


def nearest(pc, around):
    """around の近くにある pc の音"""
    base = around - ((around - pc) % 12)
    return base if around - base <= 6 else base + 12


def voicing(sym, lo, hi, n=4, prev=None, top=None):
    """lo..hi の範囲で、前の和音から最も動きの少ない配置を選ぶ"""
    r, iv, _ = chord(sym)
    tones = [(r + i) % 12 for i in iv]
    best = None
    for start in range(lo, hi + 1):
        if start % 12 not in tones:
            continue
        v = [start]
        idx = tones.index(start % 12)
        cur = start
        while len(v) < n:
            idx = (idx + 1) % len(tones)
            nxt = cur + ((tones[idx] - cur) % 12 or 12)
            v.append(nxt)
            cur = nxt
        if v[-1] > hi:
            continue
        if prev:
            cost = sum(abs(a - b) for a, b in zip(sorted(v), sorted(prev)))
        else:
            cost = abs(sum(v) / len(v) - (lo + hi) / 2) * 2
        if top is not None:
            cost += abs(v[-1] - top) * 0.5
        if best is None or cost < best[0]:
            best = (cost, v)
    if best is None:
        raise ValueError(f'no voicing {sym} {lo}-{hi}')
    return best[1]


class Song:
    def __init__(self, key, title, bpm, intro_bars, loop_bars, seed=1, beats=4):
        self.key = key
        self.title = title
        self.bpm = bpm
        self.intro = intro_bars
        self.loop = loop_bars
        self.beats = beats
        self.seed = seed
        self.parts = {}
        self.hits = []
        self.fxs = []
        self.harm = {}
        self.reverbs = {}
        self.drum_mix = {}
        self.master = dict(lufs=-16.0, glue=(-16, 2.0, 0.02, 0.2))
        self.sidechain = []  # 追加の拍（キック以外でダッキングしたいとき）

    @property
    def bars(self):
        return self.intro + self.loop

    def part(self, name, inst, mix=None, **params):
        self.parts[name] = dict(inst=inst, params=params, mix=mix or {}, notes=[])
        return name

    def n(self, part, t, d, p, v=0.8, **x):
        self.parts[part]['notes'].append(Note(t, d, p, v, x or None))

    def hit(self, t, kind, v=0.8, pan=None):
        self.hits.append(Hit(t, kind, v, pan))

    def fx(self, t, kind, length, v=1.0):
        self.fxs.append((t, kind, length, v))

    def b(self, bar, beat=0.0):
        return bar * self.beats + beat

    # ---- 和声
    def prog(self, bar0, text):
        """'D | E/D | Bm | G A' → 小節ごとの和音（同じ小節内は均等割り、'G:3 A:1' で拍指定）"""
        for i, cell in enumerate(text.split('|')):
            toks = cell.split()
            if not toks:
                continue
            out = []
            pos = 0.0
            each = self.beats / len(toks)
            for t in toks:
                if ':' in t:
                    sym, ln = t.split(':')
                    ln = float(ln)
                else:
                    sym, ln = t, each
                chord(sym)
                out.append((pos, ln, sym))
                pos += ln
            if abs(pos - self.beats) > 1e-6:
                raise ValueError(f'bar {bar0 + i}: {cell} = {pos} beats')
            self.harm[bar0 + i] = out

    def chords_in(self, bar0, bars):
        for bar in range(bar0, bar0 + bars):
            for pos, ln, sym in self.harm[bar]:
                yield bar, pos, ln, sym

    # ---- 旋律の記法
    def mel(self, part, bar, text, v=0.85, shift=0, check=True, **x):
        """'A4:.5 D5:1 r:1 | ...'。'-:1' で前の音を延ばす。'!' 強く、'.' 短く（半分）、'C5/E5:1' 重音"""
        t = self.b(bar)
        last = []
        bars = text.split('|')
        for bi, cell in enumerate(bars):
            start = t
            for tok in cell.split():
                acc = tok.endswith('!')
                tok = tok.rstrip('!')
                stac = tok.endswith('.') and not tok.endswith(':.')
                if stac:
                    tok = tok[:-1]
                ps, ln = tok.split(':')
                ln = float(ln)
                if ps == 'r':
                    last = []
                elif ps == '-':
                    for nt in last:
                        nt.d += ln
                else:
                    last = []
                    for p in ps.split('/'):
                        nt = Note(t, ln * (0.5 if stac else 1.0), nm(p) + shift, min(1.0, v + (0.12 if acc else 0)), dict(x) if x else None)
                        self.parts[part]['notes'].append(nt)
                        last.append(nt)
                t += ln
            if check and bi < len(bars) - 1 and abs(t - start - self.beats) > 1e-6:
                raise ValueError(f'{part} bar {bar + bi}: {cell.strip()} = {t - start} beats')
            if check and bi == len(bars) - 1 and cell.strip() and abs(t - start - self.beats) > 1e-6:
                raise ValueError(f'{part} bar {bar + bi} (last): {cell.strip()} = {t - start} beats')
        return t

    # ---- ドラム
    def grid(self, bar, pats, steps=16, vel=1.0, swing=0.0):
        """pats: {'kick': 'x...x...', ...}。X=強, x=普通, o=弱"""
        for kind, p in pats.items():
            p = p.replace(' ', '')
            n = len(p)
            for i, ch in enumerate(p):
                if ch == '.':
                    continue
                v = {'X': 1.0, 'x': 0.8, 'o': 0.45, 'g': 0.25}[ch] * vel
                pos = i * self.beats / n
                if swing and i % 2 == 1:
                    pos += swing * self.beats / n
                self.hit(self.b(bar, pos), kind, v)


# ---------------------------------------------------------------- 伴奏パターン

def pad_chords(song, part, bar0, bars, lo=55, hi=74, n=4, v=0.7, legato=1.0, split=None):
    prev = None
    for bar, pos, ln, sym in song.chords_in(bar0, bars):
        if split and ln > split:
            pass
        vc = voicing(sym, lo, hi, n, prev)
        prev = vc
        for p in vc:
            song.n(part, song.b(bar, pos), ln * legato, p, v)


def stabs(song, part, bar0, bars, rhythm, lo=60, hi=79, n=3, v=0.8, length=0.4):
    """rhythm: 1小節内の拍位置リスト"""
    prev = None
    for bar in range(bar0, bar0 + bars):
        for pos in rhythm:
            sym = chord_at(song, bar, pos)
            vc = voicing(sym, lo, hi, n, prev)
            prev = vc
            for p in vc:
                song.n(part, song.b(bar, pos), length, p, v + (0.1 if pos == 0 else 0))


def chord_at(song, bar, pos):
    for p0, ln, sym in song.harm[bar]:
        if p0 <= pos < p0 + ln:
            return sym
    return song.harm[bar][-1][2]


def bass_line(song, part, bar0, bars, pattern, octave=2, v=0.85, length=None):
    """pattern: 16分グリッドの文字列。'R'=根音, 'O'=オクターブ上, '5'=5度, 'b'=ベース音(分数和音), '.'=休み, '-'=延ばす"""
    pat = pattern.replace(' ', '')
    step = song.beats / len(pat)
    for bar in range(bar0, bar0 + bars):
        i = 0
        while i < len(pat):
            ch = pat[i]
            if ch in '.-':
                i += 1
                continue
            j = i + 1
            while j < len(pat) and pat[j] == '-':
                j += 1
            pos = i * step
            sym = chord_at(song, bar, pos)
            r, iv, bs = chord(sym)
            # 音域: octave=1 → E1〜D#2、octave=2 → E2〜D#3
            low = 28 + ((bs - 4) % 12) + 12 * (octave - 1)
            p = {'R': low, 'b': low, 'O': low + 12, '5': low + ((r + 7 - low) % 12),
                 '3': low + ((r + iv[1] - low) % 12)}[ch]
            dur = (j - i) * step if length is None else min(length, (j - i) * step)
            song.n(part, song.b(bar, pos), dur * 0.92, p, v * (1.0 if i % 4 == 0 else 0.85))
            i = j


def arpeggio(song, part, bar0, bars, order=(0, 1, 2, 3, 2, 1), rate=0.25, lo=62, hi=86, n=4, v=0.7, length=None, octaves=1):
    prev = None
    for bar in range(bar0, bar0 + bars):
        k = 0
        pos = 0.0
        while pos < song.beats - 1e-9:
            sym = chord_at(song, bar, pos)
            vc = voicing(sym, lo, min(hi, lo + 24), n, prev)
            prev = vc
            seq = list(vc) + [p + 12 for p in vc][:max(0, (octaves - 1) * n)]
            p = seq[order[k % len(order)] % len(seq)]
            song.n(part, song.b(bar, pos), (length or rate) * 0.95, p, v * (1.0 if k % 4 == 0 else 0.8))
            pos += rate
            k += 1


def power_chords(song, part, bar0, bars, rhythm, lowest=40, v=0.85, palm=None, fifth=True, octave=True):
    """rhythm: [(pos, len), ...]。palm: 消音する拍位置の集合。lowest: いちばん低い根音（40=E2, 38=ドロップD）"""
    for bar in range(bar0, bar0 + bars):
        for pos, ln in rhythm:
            sym = chord_at(song, bar, pos)
            r, iv, bs = chord(sym)
            root = lowest + ((r - lowest) % 12)
            pm = palm is not None and pos in palm
            notes = [root] + ([root + 7] if fifth else []) + ([root + 12] if octave and not pm else [])
            for k, p in enumerate(notes):
                song.n(part, song.b(bar, pos), ln * 0.95, p, v * (0.85 if pm else 1.0), palm=pm, strum=k * 0.006)


def strings_ostinato(song, part, bar0, bars, pattern='0101 2121 0101 2121', lo=55, hi=72, v=0.75):
    pat = pattern.replace(' ', '')
    step = song.beats / len(pat)
    prev = None
    for bar in range(bar0, bar0 + bars):
        for i, ch in enumerate(pat):
            if ch == '.':
                continue
            pos = i * step
            sym = chord_at(song, bar, pos)
            vc = voicing(sym, lo, hi, 3, prev)
            prev = vc
            song.n(part, song.b(bar, pos), step * 0.9, vc[int(ch) % 3], v * (1.0 if i % 4 == 0 else 0.82))
