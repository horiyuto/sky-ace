// HUD（Canvas2D）: 照準・ロックオン・スコア/チェイン・シールド・進行度・ボス体力・警告・案内
import { SHOT, LOCKON } from './game.js';

const CYAN = '#7ff6ff';
const WHITE = '#f4fbff';
const RED = '#ff4a3d';
const AMBER = '#ffc23a';
const GREEN = '#6dff9a';
const MONO = '"SFMono-Regular", ui-monospace, Menlo, Consolas, monospace';
const SANS = 'system-ui, -apple-system, "Hiragino Sans", "Noto Sans JP", "Segoe UI", sans-serif';

const _a = { x: 0, y: 0, behind: false };
const _b = { x: 0, y: 0, behind: false };
const _c = { x: 0, y: 0, behind: false };

/**
 * ステージ中の案内文。ctx: { touch, mode: 'stick'|'tilt', autoFire }
 * キャラクターや物語は出さず、操作と状況だけを短く伝える。
 */
export function noticeText(id, { touch = false, mode = 'stick', autoFire = false } = {}) {
  const tilt = touch && mode === 'tilt';
  switch (id) {
    case 'move':
      return !touch ? 'WASD / 矢印キーで移動' : tilt ? 'スマホを傾けて移動' : '画面左側をドラッグして移動';
    case 'shoot':
      if (autoFire) return '弾は自動で連射。照準（○）を敵に重ねよう';
      return touch ? 'SHOT を押している間 連射' : 'Space / J を押している間 連射';
    case 'obstacle':
      return '前方に岩柱。ぶつかるとシールドが減る';
    case 'behind':
      return '後方から敵！ 追い越して前に出てくる';
    case 'roll':
      return touch ? 'ROLL でローリング：敵弾をはじく' : 'Shift でローリング：敵弾をはじく（Q / E で向き指定）';
    case 'arch':
      return '岩のアーチ。上か下をくぐり抜けろ';
    case 'mines':
      return '機雷原。撃ち落とすか、すき間を抜けろ';
    case 'lock':
      return touch ? 'MSL を押し続けてロック → 離して誘導ミサイル' : 'F / K を押し続けてロック → 離して誘導ミサイル';
    case 'gate':
      return 'ゲート。光る枠の中をくぐれ';
    case 'heavy':
      return '大型機 接近！ ミサイルでまとめて削れ';
    case 'boss':
      return '巨大要塞 接近。まわりの砲台から壊せ';
    case 'core':
      return 'コアの装甲が開いた！ 中心を狙え';
    case 'checkpoint':
      return 'ボス戦から再開';
    // ステージ3〜6
    case 'clouds':
      return '雲海の下から敵が浮かび上がってくる';
    case 'peaks':
      return '雲を突き抜ける岩峰。ぶつからないように';
    case 'rocks':
      return '浮かぶ岩は壊せない。すき間を抜けろ';
    case 'city':
      return '夜の都市へ。ビル街の上空を抜けろ';
    case 'rooftop':
      return 'ビルの屋上に砲台。上を飛び越えながら撃て';
    case 'laser':
      return 'レーザーの柵。上か下のすき間をくぐれ';
    case 'laserMove':
      return '上下に動くレーザー。タイミングを見て抜けろ';
    case 'bridge':
      return '連絡橋。上か下をくぐり抜けろ';
    case 'volcano':
      return '火山地帯へ。溶岩に注意して進め';
    case 'bombs':
      return '噴石が降ってくる！ 撃ち落とすか、よけろ';
    case 'geyser':
      return '地面が赤く光ったら火柱。その場所を避けろ';
    case 'space':
      return '宇宙へ。最後の要塞を目指せ';
    case 'asteroids':
      return '小惑星帯。小さい岩は撃てば砕ける';
    case 'walls':
      return '横に走るレーザー！ 上下に動いてかわせ';
    case 'launch':
      return '艦載機が発進！ 撃ち落とせ';
    default:
      return '';
  }
}

export class Hud {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.insets = { l: 0, r: 0, t: 0, b: 0 };
    this.touch = false;
    this.mode = 'stick';
    this.autoFire = false;
    this.time = 0;
    this.reset();
    this.resize();
  }

  setInsets(insets) {
    this.insets = { l: 0, r: 0, t: 0, b: 0, ...insets };
  }

  resize() {
    // 文字がにじまないよう、高精細画面では端末の解像度で描く
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.dpr = dpr;
    this.W = window.innerWidth;
    this.H = window.innerHeight;
    this.canvas.width = Math.round(this.W * dpr);
    this.canvas.height = Math.round(this.H * dpr);
    this.u = Math.max(0.72, Math.min(1.5, Math.min(this.W, this.H) / 420));
    this.portrait = this.W <= this.H;
  }

  reset() {
    this.noticeNow = null;
    this.popups = [];
    this.banner = null;
    this.damageFlash = 0;
    this.hitFlash = 0;
    this.lockPulse = 0;
    this.endBanner = null;
    this.intro = null;
    this.preview = false;
    this.told = new Set(); // ボス戦の初めての攻撃だけ説明する
  }

  /** ステージ開始時のタイトル表示（preview: 未解放の面のお試し。記録されないことを表示する） */
  startStage(stage, { fromBoss = false, preview = false } = {}) {
    this.reset();
    this.intro = { title: stage.title, t: 0, fromBoss };
    this.preview = preview;
  }

  notice(text, dur = 3.4, color = WHITE) {
    if (!text) return;
    this.noticeNow = { text, t: 0, dur, color };
  }

  popup(at, text, color = WHITE, size = 1) {
    this.popups.push({ at: { ...at }, text, color, size, t: 0 });
    if (this.popups.length > 14) this.popups.shift();
  }

  onEvents(events, game) {
    const p = game.player;
    for (const e of events) {
      switch (e.type) {
        case 'notice':
          if (e.id === 'boss') break;
          this.notice(noticeText(e.id, this), e.id === 'core' ? 2.6 : 3.4, e.id === 'core' || e.id === 'heavy' ? AMBER : WHITE);
          break;
        case 'bossWarning':
          this.banner = { kind: 'warning', t: 0, dur: 3.6 };
          this.notice(game.stage.boss.warn || noticeText('boss', this), 4.2, AMBER);
          break;
        case 'wallWarn':
        case 'launch': {
          const id = e.type === 'wallWarn' ? 'walls' : 'launch';
          if (!this.told.has(id) && !this.noticeNow) {
            this.told.add(id);
            this.notice(noticeText(id, this), 2.6, AMBER);
          }
          break;
        }
        case 'kill':
          if (e.gained > 0) {
            const chain = e.chain >= 2 && !e.big ? ` ×${Math.min(e.chain, 8)}` : '';
            this.popup(e.at, `+${e.gained}${chain}`, e.big ? AMBER : e.chain >= 3 ? '#ffe36a' : WHITE, e.big ? 1.5 : 1);
          }
          break;
        case 'hit':
          if (e.by === 'shot') this.hitFlash = 0.09;
          break;
        case 'lock':
          this.lockPulse = 0.25;
          break;
        case 'multi':
          this.popup({ s: p.s + 160, x: p.x, y: p.y + 12 }, `MULTI ×${e.count}  +${e.bonus}`, '#ffe36a', 1.4);
          break;
        case 'deflect':
          this.popup(e.at, '+20', CYAN, 0.8);
          break;
        case 'damage':
          this.damageFlash = Math.min(1, this.damageFlash + (e.cause === 'beam' ? 0.9 : e.cause === 'crash' ? 0.8 : 0.5));
          break;
        case 'item':
          this.popup({ s: p.s + 40, x: p.x, y: p.y + 6 }, e.kind === 'repair' ? 'SHIELD +30' : e.power >= 3 ? 'POWER MAX' : 'POWER UP', e.kind === 'repair' ? GREEN : AMBER, 1.2);
          break;
        case 'missionEnd':
          this.endBanner = e.success
            ? { text: 'STAGE CLEAR', color: CYAN, t: 0 }
            : { text: 'SHIELD DOWN', color: RED, t: 0, sub: e.reason };
          break;
        default:
          break;
      }
    }
  }

  setFont(px, mono = true, weight = '700') {
    this.ctx.font = `${weight} ${Math.round(px)}px ${mono ? MONO : SANS}`;
  }

  text(str, x, y, color = WHITE, align = 'center', base = 'middle') {
    const c = this.ctx;
    c.textAlign = align;
    c.textBaseline = base;
    c.lineJoin = 'round';
    c.lineWidth = Math.max(2.5, 2.2 * this.u);
    c.strokeStyle = 'rgba(2,10,22,0.8)';
    c.strokeText(str, x, y);
    c.fillStyle = color;
    c.fillText(str, x, y);
  }

  bar(x, y, w, h, frac, color, back = 'rgba(255,255,255,0.14)') {
    const c = this.ctx;
    c.fillStyle = 'rgba(2,10,22,0.6)';
    c.fillRect(x - 2, y - 2, w + 4, h + 4);
    c.fillStyle = back;
    c.fillRect(x, y, w, h);
    c.fillStyle = color;
    c.fillRect(x, y, w * Math.max(0, Math.min(1, frac)), h);
  }

  draw(game, view, dt, { paused = false } = {}) {
    const c = this.ctx;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, this.W, this.H);
    if (!game) return;
    this.time += dt;
    this.damageFlash = Math.max(0, this.damageFlash - dt * 1.8);
    this.hitFlash = Math.max(0, this.hitFlash - dt);
    this.lockPulse = Math.max(0, this.lockPulse - dt);

    this.drawVignette(game);
    if (game.player.alive && game.phase !== 'clear') {
      this.drawBeams(game, view);
      this.drawThreats(game, view);
      this.drawLocks(game, view);
      this.drawReticle(game, view);
    }
    this.drawPopups(game, view, dt);
    this.drawStatus(game);
    this.drawTop(game);
    this.drawNotice(dt);
    this.drawBanners(game, dt);
  }

  drawVignette(game) {
    const c = this.ctx;
    const p = game.player;
    const low = p.alive && p.shield < 30 ? (0.25 + 0.2 * Math.sin(this.time * 7)) * (1 - p.shield / 30) : 0;
    const a = Math.max(this.damageFlash * 0.55, low);
    if (a <= 0.01) return;
    const g = c.createRadialGradient(this.W / 2, this.H / 2, Math.min(this.W, this.H) * 0.3, this.W / 2, this.H / 2, Math.hypot(this.W, this.H) * 0.6);
    g.addColorStop(0, 'rgba(255,30,20,0)');
    g.addColorStop(1, `rgba(255,30,20,${a.toFixed(3)})`);
    c.fillStyle = g;
    c.fillRect(0, 0, this.W, this.H);
  }

  aimPoint(game, dist, out = [0, 0, 0]) {
    const p = game.player;
    const a = game.aimDir();
    out[0] = p.s + a[0] * dist;
    out[1] = p.x + a[1] * dist;
    out[2] = p.y + a[2] * dist;
    return out;
  }

  drawReticle(game, view) {
    const c = this.ctx;
    const u = this.u;
    const far = this.aimPoint(game, 380);
    const near = this.aimPoint(game, 110);
    view.projectRail(far[0], far[1], far[2], _a);
    view.projectRail(near[0], near[1], near[2], _b);
    const target = game.bestInCone(SHOT.assistAngle, SHOT.assistRange);
    const color = this.hitFlash > 0 ? WHITE : target ? RED : CYAN;
    const r = (target ? 17 : 20) * u;
    c.lineWidth = 2.4 * u;
    c.strokeStyle = 'rgba(2,10,22,0.55)';
    c.beginPath();
    c.arc(_a.x, _a.y, r + 1.5, 0, Math.PI * 2);
    c.stroke();
    c.strokeStyle = color;
    c.lineWidth = 2 * u;
    c.beginPath();
    c.arc(_a.x, _a.y, r, 0, Math.PI * 2);
    c.stroke();
    // 十字の切れ込み
    c.beginPath();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      c.moveTo(_a.x + dx * (r - 5 * u), _a.y + dy * (r - 5 * u));
      c.lineTo(_a.x + dx * (r + 7 * u), _a.y + dy * (r + 7 * u));
    }
    c.stroke();
    c.fillStyle = color;
    c.beginPath();
    c.arc(_a.x, _a.y, 2.2 * u, 0, Math.PI * 2);
    c.fill();
    // 手前の小さな照準
    c.globalAlpha = 0.75;
    c.lineWidth = 1.6 * u;
    c.strokeStyle = color;
    c.strokeRect(_b.x - 7 * u, _b.y - 7 * u, 14 * u, 14 * u);
    c.globalAlpha = 1;
    if (target) {
      view.projectRail(target.s, target.x, target.y, _c);
      if (!_c.behind) {
        const s = 14 * u;
        c.strokeStyle = RED;
        c.lineWidth = 2 * u;
        c.beginPath();
        for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          c.moveTo(_c.x + sx * s, _c.y + sy * s * 0.45);
          c.lineTo(_c.x + sx * s, _c.y + sy * s);
          c.lineTo(_c.x + sx * s * 0.45, _c.y + sy * s);
        }
        c.stroke();
      }
    }

    // ロックオン中は照準のまわりにロック範囲を出す
    if (game.lockHeld) {
      const p = game.player;
      const a = game.aimDir();
      const D = 380;
      view.projectRail(p.s + a[0] * D, p.x + a[1] * D + Math.tan(LOCKON.angle) * D, p.y + a[2] * D, _b);
      const R = Math.hypot(_b.x - _a.x, _b.y - _a.y);
      c.strokeStyle = this.lockPulse > 0 ? WHITE : AMBER;
      c.lineWidth = 2 * u;
      c.setLineDash([10 * u, 8 * u]);
      c.lineDashOffset = -this.time * 40;
      c.beginPath();
      c.arc(_a.x, _a.y, R, 0, Math.PI * 2);
      c.stroke();
      c.setLineDash([]);
      this.setFont(12 * u);
      this.text(`LOCK ${game.locks.length}/${LOCKON.max}`, _a.x, _a.y + R + 14 * u, AMBER);
    }
  }

  drawLocks(game, view) {
    const c = this.ctx;
    const u = this.u;
    game.locks.forEach((e, i) => {
      if (!e.alive) return;
      view.projectRail(e.s, e.x, e.y, _c);
      if (_c.behind) return;
      const s = (12 + e.radius * 0.6) * u;
      c.save();
      c.translate(_c.x, _c.y);
      c.rotate(this.time * 2 + i);
      c.strokeStyle = AMBER;
      c.lineWidth = 2.2 * u;
      c.strokeRect(-s, -s, s * 2, s * 2);
      c.restore();
      this.setFont(11 * u);
      this.text(String(i + 1), _c.x + s + 6 * u, _c.y - s, AMBER, 'left');
    });
  }

  /** 画面外の敵の方向・迫る誘導弾・後方から来る敵 */
  drawThreats(game, view) {
    const c = this.ctx;
    const u = this.u;
    const p = game.player;
    let behind = 0;
    const m = 26 * u;
    for (const e of game.enemies) {
      if (!e.alive || e.removed || e.boss) continue;
      const rel = e.s - p.s;
      if (rel < 0) {
        if (rel > -150 && e.hold !== null && e.kind !== 'rocket') behind++;
        continue;
      }
      if (rel > 700) continue;
      view.projectRail(e.s, e.x, e.y, _c);
      if (e.kind === 'rocket') {
        if (_c.behind) continue;
        const s = 11 * u;
        c.strokeStyle = RED;
        c.lineWidth = 2 * u;
        c.beginPath();
        c.moveTo(_c.x, _c.y - s * 1.3);
        c.lineTo(_c.x + s * 1.2, _c.y + s * 0.8);
        c.lineTo(_c.x - s * 1.2, _c.y + s * 0.8);
        c.closePath();
        c.stroke();
        continue;
      }
      const off = _c.behind || _c.x < 0 || _c.x > this.W || _c.y < 0 || _c.y > this.H;
      if (!off) continue;
      // 画面の端に方向を示す矢印
      let dx = _c.x - this.W / 2, dy = _c.y - this.H / 2;
      if (_c.behind) { dx = -dx; dy = -dy; }
      const k = Math.min((this.W / 2 - m) / Math.max(1e-3, Math.abs(dx)), (this.H / 2 - m) / Math.max(1e-3, Math.abs(dy)));
      const x = this.W / 2 + dx * k, y = this.H / 2 + dy * k;
      const ang = Math.atan2(dy, dx);
      c.save();
      c.translate(x, y);
      c.rotate(ang);
      c.fillStyle = 'rgba(255,90,60,0.85)';
      c.beginPath();
      c.moveTo(9 * u, 0);
      c.lineTo(-6 * u, -7 * u);
      c.lineTo(-6 * u, 7 * u);
      c.closePath();
      c.fill();
      c.restore();
    }
    if (behind > 0) {
      const y = this.H - this.insets.b - (this.touch ? 150 : 70) * u;
      const blink = Math.floor(this.time * 4) % 2 === 0;
      this.setFont(15 * u, false, '800');
      this.text(`▼ 後方から接近 ×${behind}`, this.W / 2, y, blink ? RED : AMBER);
    }
  }

  /** ボスのビーム予告: 当たる位置に赤い円。横一文字のレーザーは、その高さに画面の端から端まで赤い線 */
  drawBeams(game, view) {
    const c = this.ctx;
    const u = this.u;
    const p = game.player;
    for (const bm of game.beams) {
      const warn = bm.t < bm.warn;
      const blink = Math.floor(this.time * 10) % 2 === 0;
      if (bm.shape === 'h') {
        // 自機の少し前の、狙われた高さの線（左右は画面の外まで）
        view.projectRail(p.s + 40, -400, bm.ty, _a);
        view.projectRail(p.s + 40, 400, bm.ty, _b);
        if (_a.behind || _b.behind) continue;
        c.save();
        c.strokeStyle = warn ? (blink ? RED : AMBER) : 'rgba(255,120,90,0.9)';
        c.lineWidth = (warn ? 3 : 6) * u;
        c.setLineDash(warn ? [16 * u, 10 * u] : []);
        c.lineDashOffset = -this.time * 60 * u;
        c.beginPath();
        c.moveTo(_a.x, _a.y);
        c.lineTo(_b.x, _b.y);
        c.stroke();
        c.restore();
        if (warn) {
          this.setFont(18 * u, false, '900');
          const y = _a.y + ((_b.y - _a.y) * (this.W * 0.06 - _a.x)) / (_b.x - _a.x || 1);
          const y2 = _a.y + ((_b.y - _a.y) * (this.W * 0.94 - _a.x)) / (_b.x - _a.x || 1);
          this.text('!', this.W * 0.06, y - 14 * u, RED);
          this.text('!', this.W * 0.94, y2 - 14 * u, RED);
        }
        continue;
      }
      view.projectRail(p.s, bm.tx, bm.ty, _c);
      view.projectRail(p.s, bm.tx + 7, bm.ty, _b);
      if (_c.behind) continue;
      const R = Math.max(14 * u, Math.hypot(_b.x - _c.x, _b.y - _c.y));
      c.strokeStyle = warn ? (blink ? RED : AMBER) : 'rgba(255,120,90,0.9)';
      c.lineWidth = 3 * u;
      c.beginPath();
      c.arc(_c.x, _c.y, R, 0, Math.PI * 2);
      c.stroke();
      if (warn) {
        this.setFont(18 * u, false, '900');
        this.text('!', _c.x, _c.y, RED);
      }
    }
  }

  drawPopups(game, view, dt) {
    const u = this.u;
    this.popups = this.popups.filter((p) => (p.t += dt) < 1.1);
    for (const p of this.popups) {
      view.projectRail(p.at.s, p.at.x, p.at.y, _c);
      if (_c.behind) continue;
      const k = p.t / 1.1;
      this.ctx.globalAlpha = 1 - k * k;
      this.setFont(15 * u * p.size, true, '800');
      this.text(p.text, _c.x, _c.y - 18 * u - k * 34 * u, p.color);
    }
    this.ctx.globalAlpha = 1;
  }

  /** 左上: スコア・チェイン・シールド・パワー・ミサイル */
  drawStatus(game) {
    const c = this.ctx;
    const u = this.u;
    const p = game.player;
    const x = this.insets.l + 14 * u;
    let y = this.insets.t + 16 * u;
    this.setFont(11 * u);
    this.text('SCORE', x, y, 'rgba(220,240,255,0.75)', 'left');
    this.setFont(22 * u, true, '800');
    this.text(game.score.toLocaleString('en-US'), x, y + 20 * u, WHITE, 'left');

    const scoreY = y + 20 * u;
    y += 44 * u;
    const w = 150 * u;
    const frac = p.shield / p.maxShield;
    const col = frac > 0.5 ? CYAN : frac > 0.25 ? AMBER : RED;
    this.setFont(11 * u);
    this.text('SHIELD', x, y, 'rgba(220,240,255,0.75)', 'left');
    this.bar(x + 52 * u, y - 5 * u, w - 52 * u, 10 * u, frac, col);

    y += 18 * u;
    this.text('LASER', x, y, 'rgba(220,240,255,0.75)', 'left');
    for (let i = 0; i < 3; i++) {
      c.fillStyle = i < p.power ? AMBER : 'rgba(255,255,255,0.18)';
      c.fillRect(x + 52 * u + i * 16 * u, y - 4 * u, 12 * u, 8 * u);
    }

    y += 18 * u;
    this.text('MISSILE', x, y, 'rgba(220,240,255,0.75)', 'left');
    if (game.missileCd > 0) {
      this.bar(x + 58 * u, y - 4 * u, w - 58 * u, 8 * u, 1 - game.missileCd / LOCKON.cooldown, 'rgba(255,194,58,0.6)');
    } else {
      this.setFont(11 * u, true, '800');
      this.text(game.lockHeld ? `LOCK ${game.locks.length}` : 'READY', x + 58 * u, y, AMBER, 'left');
    }

    // チェイン（縦画面では上中央の進行バーと重ならないよう、ステータスの下に出す）
    const since = game.time - game.lastKill;
    if (game.chain >= 2 && since < 2.2) {
      const cx = this.portrait ? x : x + 150 * u;
      const cy = this.portrait ? y + 24 * u : scoreY;
      this.setFont(16 * u, true, '900');
      this.text(`×${Math.min(game.chain, 8)} CHAIN`, cx, cy, game.chain >= 5 ? '#ffe36a' : AMBER, 'left');
      this.bar(cx, cy + 11 * u, 70 * u, 3 * u, 1 - since / 2.2, AMBER);
    }
  }

  /** 上中央: ステージの進行度、ボス戦中はボスの体力 */
  drawTop(game) {
    const c = this.ctx;
    const u = this.u;
    const cx = this.W / 2;
    const y = this.insets.t + 14 * u;
    const w = Math.min(this.W * (this.portrait ? 0.42 : 0.34), 320 * u);
    const big = game.boss && game.boss.phase !== 'dead' ? game.boss : null;
    const heavy = !big && game.enemies.find((e) => e.kind === 'heavy' && e.alive && !e.removed && e.entered);
    if (big) {
      const parts = [...big.parts, big.core];
      const max = parts.reduce((a, e) => a + e.maxHp, 0);
      const cur = parts.reduce((a, e) => a + Math.max(0, e.hp), 0);
      this.setFont(11 * u, true, '800');
      this.text(big.phase === 'core' ? `${big.label} — CORE` : big.label, cx, y, RED);
      this.bar(cx - w / 2, y + 9 * u, w, 7 * u, cur / max, RED);
      return;
    }
    if (heavy) {
      this.setFont(11 * u, true, '800');
      this.text('GUNSHIP', cx, y, AMBER);
      this.bar(cx - w / 2, y + 9 * u, w, 6 * u, heavy.hp / heavy.maxHp, AMBER);
      return;
    }
    this.setFont(10 * u, true, '700');
    this.text(game.stage.code, cx - w / 2, y, 'rgba(220,240,255,0.75)', 'left');
    this.text('BOSS', cx + w / 2, y, 'rgba(255,120,100,0.9)', 'right');
    this.bar(cx - w / 2, y + 9 * u, w, 4 * u, game.progress, CYAN);
    c.fillStyle = WHITE;
    c.beginPath();
    c.arc(cx - w / 2 + w * game.progress, y + 11 * u, 3.5 * u, 0, Math.PI * 2);
    c.fill();
    if (this.preview) {
      this.setFont(10 * u, false, '800');
      this.text('PREVIEW（記録されません）', cx, y + 26 * u, AMBER);
    }
  }

  drawNotice(dt) {
    const n = this.noticeNow;
    if (!n) return;
    n.t += dt;
    if (n.t > n.dur) { this.noticeNow = null; return; }
    const c = this.ctx;
    const u = this.u;
    const a = Math.min(1, n.t * 5, (n.dur - n.t) * 3);
    const size = (this.portrait ? 14 : 16) * u;
    this.setFont(size, false, '800');
    const tw = c.measureText(n.text).width;
    const maxW = this.W - 24;
    const scale = tw + 30 > maxW ? maxW / (tw + 30) : 1;
    const y = this.insets.t + (this.portrait ? 120 : 92) * u;
    c.globalAlpha = a;
    c.fillStyle = 'rgba(3,14,28,0.66)';
    const bw = (tw + 30) * scale, bh = size * 1.9;
    c.fillRect(this.W / 2 - bw / 2, y - bh / 2, bw, bh);
    if (scale < 1) this.setFont(size * scale, false, '800');
    this.text(n.text, this.W / 2, y, n.color);
    c.globalAlpha = 1;
  }

  drawBanners(game, dt) {
    const c = this.ctx;
    const u = this.u;
    const cx = this.W / 2, cy = this.H * 0.4;
    if (this.intro) {
      const it = this.intro;
      it.t += dt;
      if (it.t > 3) this.intro = null;
      else {
        const a = Math.min(1, it.t * 3, (3 - it.t) * 3);
        c.globalAlpha = a;
        if (it.t < 1.9) {
          this.setFont(26 * u, false, '900');
          this.text(it.title, cx, cy, WHITE);
          this.setFont(14 * u, true, '800');
          this.text(it.fromBoss ? 'CHECKPOINT — BOSS' : 'READY', cx, cy + 30 * u, CYAN);
        } else {
          this.setFont(44 * u, true, '900');
          this.text('GO!', cx, cy, CYAN);
        }
        c.globalAlpha = 1;
      }
    }
    if (this.banner && this.banner.kind === 'warning') {
      const b = this.banner;
      b.t += dt;
      if (b.t > b.dur) this.banner = null;
      else {
        const a = Math.min(1, b.t * 4, (b.dur - b.t) * 3);
        const h = 54 * u;
        c.globalAlpha = a * 0.85;
        c.fillStyle = 'rgba(90,0,0,0.55)';
        c.fillRect(0, cy - h / 2, this.W, h);
        c.fillStyle = Math.floor(b.t * 6) % 2 ? RED : AMBER;
        const stripe = 18 * u;
        for (let x = -stripe * 2 + ((b.t * 80) % (stripe * 2)); x < this.W; x += stripe * 2) {
          c.fillRect(x, cy - h / 2, stripe, 5 * u);
          c.fillRect(x, cy + h / 2 - 5 * u, stripe, 5 * u);
        }
        c.globalAlpha = a;
        this.setFont(34 * u, true, '900');
        this.text('WARNING', cx, cy, Math.floor(b.t * 6) % 2 ? RED : WHITE);
        c.globalAlpha = 1;
      }
    }
    if (this.endBanner) {
      const e = this.endBanner;
      e.t += dt;
      const a = Math.min(1, e.t * 2);
      c.globalAlpha = a;
      this.setFont(36 * u, true, '900');
      this.text(e.text, cx, cy, e.color);
      if (e.sub) {
        this.setFont(15 * u, false, '700');
        this.text(e.sub, cx, cy + 32 * u, WHITE);
      }
      c.globalAlpha = 1;
    }
  }
}
