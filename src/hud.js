// HUD（Canvas2D）: 照準・ピッチラダー・速度/高度・ロックオン・レーダー・警報・無線字幕
import * as THREE from 'three';
import { forwardOf, rightOf } from './flight.js';
import { gunLead, LOCK } from './weapons.js';
import { AREA_RADIUS } from './ai.js';
import { formatTime } from './mission.js';
import { OUT_OF_AREA_LIMIT } from './game.js';

const GREEN = '#7dffa6';
const GREEN_DIM = 'rgba(154,255,205,0.78)';
const PANEL = 'rgba(4,22,40,0.76)';
const RED = '#ff4a3d';
const AMBER = '#ffc23a';
const MONO = '"SFMono-Regular", ui-monospace, Menlo, Consolas, monospace';
const SANS = 'system-ui, -apple-system, "Hiragino Sans", "Noto Sans JP", "Segoe UI", sans-serif';

const _v = new THREE.Vector3();
const _f = new THREE.Vector3();
const _r = new THREE.Vector3();
const _h = new THREE.Vector3();
const _hr = new THREE.Vector3();
const _d = new THREE.Vector3();
const _p1 = { x: 0, y: 0, behind: false };
const _p2 = { x: 0, y: 0, behind: false };
const _lead = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

export class Hud {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.messages = [];
    this.radioQueue = [];
    this.radio = null;
    this.damageFlash = 0;
    this.time = 0;
    this.endBanner = null;
    this.insets = { l: 0, r: 0, t: 0, b: 0 };
    this.resize();
  }

  /** ノッチ等のセーフエリア（CSS px） */
  setInsets(insets) {
    this.insets = { l: 0, r: 0, t: 0, b: 0, ...insets };
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.dpr = dpr;
    this.W = window.innerWidth;
    this.H = window.innerHeight;
    this.canvas.width = Math.round(this.W * dpr);
    this.canvas.height = Math.round(this.H * dpr);
    this.u = Math.max(0.7, Math.min(this.W, this.H) / 400);
    this.portrait = this.W <= this.H;
  }

  reset() {
    this.messages.length = 0;
    this.radioQueue.length = 0;
    this.radio = null;
    this.damageFlash = 0;
    this.endBanner = null;
  }

  message(text, color = GREEN, dur = 1.4, big = false) {
    this.messages.push({ text, color, t: 0, dur, big });
    if (this.messages.length > 3) this.messages.shift();
  }

  onEvents(events, game) {
    for (const e of events) {
      switch (e.type) {
        case 'radio':
          this.radioQueue.push({ who: e.who, text: e.text });
          break;
        case 'wave':
          if (e.index > 0) this.message(e.index === game.mission.waves.length - 1 ? '最終波 接近' : `第${e.index + 1}波 接近`, GREEN, 2.2, true);
          break;
        case 'hit':
          if (e.player) this.damageFlash = Math.min(1, this.damageFlash + (e.kind === 'missile' ? 1 : 0.18));
          else if (e.byPlayer && e.kind === 'missile') this.message('HIT', GREEN, 1.2);
          break;
        case 'kill':
          if (e.plane.team === 'red' && e.by === game.player) this.message(e.plane.kind === 'ace' ? 'エース撃墜' : '撃墜', GREEN, 1.8, true);
          else if (e.plane.team === 'red') this.message('撃墜', GREEN, 1.6, true);
          break;
        case 'missileResult':
          if (!e.hit) this.message('MISS', AMBER, 1.0);
          break;
        case 'missionEnd':
          this.endBanner = e.success
            ? { text: 'MISSION ACCOMPLISHED', color: GREEN, t: 0 }
            : { text: 'MISSION FAILED', color: RED, t: 0, sub: e.reason };
          break;
        default:
          break;
      }
    }
  }

  setFont(px, mono = true, weight = '600') {
    this.ctx.font = `${weight} ${Math.round(px)}px ${mono ? MONO : SANS}`;
  }

  text(str, x, y, color = GREEN, align = 'center', base = 'middle') {
    const c = this.ctx;
    c.textAlign = align;
    c.textBaseline = base;
    c.save();
    c.lineJoin = 'round';
    c.lineWidth = Math.max(2, 1.6 * this.u);
    c.strokeStyle = 'rgba(4,20,35,0.72)';
    c.strokeText(str, x, y);
    c.restore();
    c.fillStyle = color;
    c.fillText(str, x, y);
  }

  line(x1, y1, x2, y2) {
    const c = this.ctx;
    c.beginPath();
    c.moveTo(x1, y1);
    c.lineTo(x2, y2);
    c.stroke();
  }

  stroke(color, width) {
    this.ctx.strokeStyle = color;
    this.ctx.lineWidth = width;
  }

  draw(game, view, dt, { paused = false, cockpit = false } = {}) {
    const c = this.ctx;
    const { W, H, u } = this;
    this.time += dt;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, W, H);
    if (!game) return;
    const p = game.player;
    const cam = view.camera;
    const blink = Math.floor(this.time * 4) % 2 === 0;

    // 被弾時の赤いフラッシュ
    if (this.damageFlash > 0.01) {
      const g = c.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
      g.addColorStop(0, 'rgba(255,0,0,0)');
      g.addColorStop(1, `rgba(255,20,10,${0.55 * this.damageFlash})`);
      c.fillStyle = g;
      c.fillRect(0, 0, W, H);
      this.damageFlash = Math.max(0, this.damageFlash - dt * 1.6);
    }

    if (p.alive) {
      forwardOf(p, _f);
      rightOf(p, _r);
      // 照準（機首方向の遠方点）
      _v.copy(p.pos).addScaledVector(_f, 3000);
      view.project(_v, _p1);
      const bx = _p1.x, by = _p1.y;

      this.drawLadder(game, view, bx, by);
      this.drawBoresight(bx, by);
      this.drawTapes(game);
      this.drawHeading(game);
      this.drawTargets(game, view, bx, by, blink);
      this.drawIncoming(game, view);
      this.drawRadar(game);
      this.drawStatus(game);
      this.drawWarnings(game, blink);
    }
    this.drawTopRight(game);
    this.drawMessages(dt);
    this.drawRadio(dt);
    if (this.endBanner) {
      const b = this.endBanner;
      b.t += dt;
      const a = Math.min(1, b.t * 2);
      c.globalAlpha = a;
      this.setFont(26 * u, false, '800');
      this.text(b.text, W / 2, H * 0.4, b.color);
      if (b.sub) {
        this.setFont(14 * u, false, '600');
        this.text(b.sub, W / 2, H * 0.4 + 30 * u, '#ffffff');
      }
      c.globalAlpha = 1;
    }
    if (paused) {
      c.fillStyle = 'rgba(0,0,0,0.25)';
      c.fillRect(0, 0, W, H);
    }
  }

  drawBoresight(x, y) {
    const u = this.u;
    this.stroke(GREEN, 1.6);
    const s = 9 * u;
    // ガンクロス（W 字）
    const c = this.ctx;
    c.beginPath();
    c.moveTo(x - s * 1.6, y);
    c.lineTo(x - s * 0.8, y);
    c.lineTo(x - s * 0.4, y + s * 0.6);
    c.lineTo(x, y);
    c.lineTo(x + s * 0.4, y + s * 0.6);
    c.lineTo(x + s * 0.8, y);
    c.lineTo(x + s * 1.6, y);
    c.stroke();
  }

  drawLadder(game, view, bx, by) {
    const c = this.ctx;
    const { u } = this;
    const p = game.player;
    // 水平面での前方・右方向
    _h.copy(_f).setY(0);
    if (_h.lengthSq() < 1e-4) _h.copy(_r).cross(UP).negate().setY(0);
    _h.normalize();
    _hr.set(-_h.z, 0, _h.x);
    const camPos = view.camera.position;
    const R = Math.min(this.W, this.H) * 0.36;
    c.save();
    c.beginPath();
    c.arc(bx, by, R, 0, Math.PI * 2);
    c.clip();
    this.setFont(9 * u);
    const pitchDeg = Math.asin(Math.max(-1, Math.min(1, _f.y))) * 57.2958;
    for (let deg = -80; deg <= 80; deg += 10) {
      if (Math.abs(deg - pitchDeg) > 35) continue;
      const th = deg / 57.2958;
      _d.copy(_h).multiplyScalar(Math.cos(th)).addScaledVector(UP, Math.sin(th)).multiplyScalar(5000).add(camPos);
      view.project(_d, _p1);
      if (_p1.behind) continue;
      _d.addScaledVector(_hr, 400);
      view.project(_d, _p2);
      let dx = _p2.x - _p1.x, dy = _p2.y - _p1.y;
      const l = Math.hypot(dx, dy) || 1;
      dx /= l; dy /= l;
      const half = (deg === 0 ? 90 : 46) * u;
      const gap = (deg === 0 ? 26 : 18) * u;
      this.stroke(deg === 0 ? GREEN : GREEN_DIM, deg === 0 ? 1.6 : 1.2);
      if (deg < 0) c.setLineDash([5 * u, 4 * u]);
      for (const s of [-1, 1]) {
        const x1 = _p1.x + dx * gap * s, y1 = _p1.y + dy * gap * s;
        const x2 = _p1.x + dx * half * s, y2 = _p1.y + dy * half * s;
        this.line(x1, y1, x2, y2);
        if (deg !== 0) {
          // 端のヒゲ（水平線の方向を示す）
          const tick = 6 * u * (deg > 0 ? 1 : -1);
          this.line(x2, y2, x2 - dy * tick, y2 + dx * tick);
        }
      }
      c.setLineDash([]);
      if (deg !== 0) {
        c.save();
        c.translate(_p1.x + dx * (half + 12 * u), _p1.y + dy * (half + 12 * u));
        c.rotate(Math.atan2(dy, dx));
        this.text(String(Math.abs(deg)), 0, 0, GREEN_DIM);
        c.restore();
      }
    }
    c.restore();
    void p;
  }

  drawTapes(game) {
    const c = this.ctx;
    const { W, H, u } = this;
    const p = game.player;
    const cx = W / 2, cy = H / 2;
    const off = this.portrait ? W * 0.41 : Math.min(W * 0.3, 190 * u);
    const spd = Math.round(p.speed * 3.6);
    const alt = Math.round(p.pos.y);
    this.setFont(13 * u);
    // 速度（左）
    this.drawTape(cx - off, cy, spd, 100, -1);
    this.drawTape(cx + off, cy, alt, 500, 1);
    this.setFont(9 * u);
    const labelY = cy - (this.portrait ? 21 : 62) * u;
    this.text('SPEED', cx - off, labelY, GREEN_DIM);
    this.text('ALT', cx + off, labelY, GREEN_DIM);
    const gTxt = `${p.g.toFixed(1)}G`;
    if (!this.portrait) this.text(gTxt, cx - off, cy + 62 * u, p.g > 7 ? AMBER : GREEN_DIM);
    const throttle = p.boost ? 'BOOST' : p.brake ? 'BRAKE' : 'MIL';
    this.text(throttle, cx - off, cy + (this.portrait ? 22 : 76) * u, p.boost ? AMBER : GREEN_DIM);
    void c;
  }

  drawTape(x, y, value, step, side) {
    const c = this.ctx;
    const u = this.u;
    const h = 50 * u;
    this.setFont(13 * u);
    const bw = 50 * u, bh = 20 * u;
    c.fillStyle = PANEL;
    c.fillRect(x - bw / 2, y - bh / 2, bw, bh);
    this.stroke(GREEN, 1.4);
    c.strokeRect(x - bw / 2, y - bh / 2, bw, bh);
    this.text(String(value), x, y + 1, GREEN);
    if (this.portrait) return;
    const ppu = h / (step * 2.2); // 1 単位あたりのピクセル
    this.stroke(GREEN_DIM, 1.2);
    this.line(x + side * 26 * u, y - h, x + side * 26 * u, y + h);
    const first = Math.ceil((value - h / ppu) / (step / 2)) * (step / 2);
    this.setFont(8 * u, true, '500');
    for (let v = first; v <= value + h / ppu; v += step / 2) {
      const ty = y - (v - value) * ppu;
      if (Math.abs(ty - y) > h) continue;
      const major = Math.round(v / step) * step === Math.round(v);
      const tl = major ? 7 * u : 4 * u;
      this.line(x + side * 26 * u, ty, x + side * (26 * u + tl), ty);
      if (major && Math.abs(ty - y) > 10 * u && v >= 0) this.text(String(Math.round(v)), x + side * 46 * u, ty, GREEN_DIM);
    }
  }

  drawHeading(game) {
    const c = this.ctx;
    const { W, u } = this;
    const hdg = ((Math.atan2(_f.x, -_f.z) * 57.2958) + 360) % 360;
    const cx = W / 2, y = this.insets.t + 18 * u;
    const width = Math.min(W * 0.36, 200 * u);
    const ppd = width / 60;
    this.stroke(GREEN_DIM, 1.2);
    this.setFont(8 * u, true, '500');
    for (let d = Math.ceil((hdg - 30) / 5) * 5; d <= hdg + 30; d += 5) {
      const x = cx + (d - hdg) * ppd;
      const dd = ((d % 360) + 360) % 360;
      const major = dd % 30 === 0;
      this.line(x, y, x, y + (major ? 7 : 4) * u);
      if (major) {
        const lab = dd === 0 ? 'N' : dd === 90 ? 'E' : dd === 180 ? 'S' : dd === 270 ? 'W' : String(dd / 10).padStart(2, '0');
        this.text(lab, x, y + 15 * u, GREEN_DIM);
      }
    }
    this.setFont(11 * u);
    this.stroke(GREEN, 1.4);
    c.strokeRect(cx - 18 * u, y + 22 * u, 36 * u, 15 * u);
    this.text(String(Math.round(hdg) % 360).padStart(3, '0'), cx, y + 30 * u, GREEN);
  }

  drawTargets(game, view, bx, by, blink) {
    const c = this.ctx;
    const { u, W, H } = this;
    const p = game.player;
    const st = game.targeting;
    for (const e of game.enemies) {
      if (!e.alive) continue;
      view.project(e.pos, _p1);
      const dist = p.pos.distanceTo(e.pos);
      const isT = e === st.target;
      if (_p1.behind || _p1.x < -20 || _p1.x > W + 20 || _p1.y < -20 || _p1.y > H + 20) {
        if (isT) this.drawOffscreenArrow(view, e, bx, by, st.locked);
        continue;
      }
      const s = (isT ? 13 : 7) * u;
      const col = isT && st.locked ? RED : e.kind === 'ace' ? AMBER : GREEN;
      c.beginPath();
      for (const dx of [-1, 1]) {
        for (const dy of [-1, 1]) {
          c.moveTo(_p1.x + dx * s * 0.35, _p1.y + dy * s);
          c.lineTo(_p1.x + dx * s, _p1.y + dy * s);
          c.lineTo(_p1.x + dx * s, _p1.y + dy * s * 0.35);
        }
      }
      this.stroke(PANEL, isT ? 4 : 3);
      c.stroke();
      this.stroke(col, isT ? 2 : 1.3);
      c.stroke();
      this.setFont(10 * u, true, '600');
      const label = e.kind === 'ace' ? 'ACE' : 'TGT';
      if (isT || (!this.portrait && dist < 4000)) {
        this.text(`${label} ${dist < 1000 ? Math.round(dist) + 'm' : (dist / 1000).toFixed(1) + 'km'}`, _p1.x, _p1.y + s + 9 * u, col);
      }
      if (isT) {
        if (e.kind === 'ace') this.text(e.name, _p1.x, _p1.y - s - 8 * u, AMBER);
        // ロックオン進行（回転しながら縮むダイヤ）
        if (st.progress > 0 && !st.locked) {
          const k = 1 - st.progress;
          const d = s * (1.2 + k * 3.2);
          const a = this.time * 5;
          this.stroke(AMBER, 1.6);
          c.beginPath();
          for (let i = 0; i < 4; i++) {
            const ang = a + (i * Math.PI) / 2;
            const x = _p1.x + Math.cos(ang) * d, y = _p1.y + Math.sin(ang) * d;
            if (i === 0) c.moveTo(x, y); else c.lineTo(x, y);
          }
          c.closePath();
          c.stroke();
        } else if (st.locked) {
          this.stroke(RED, 2);
          const d = s * 1.45;
          c.beginPath();
          c.moveTo(_p1.x, _p1.y - d); c.lineTo(_p1.x + d, _p1.y); c.lineTo(_p1.x, _p1.y + d); c.lineTo(_p1.x - d, _p1.y);
          c.closePath();
          c.stroke();
          this.setFont(10 * u, true, '800');
          this.text('LOCK', _p1.x, _p1.y - s - (e.kind === 'ace' ? 20 : 9) * u, RED);
        }
        // 機銃の見越し点
        if (dist < 1300) {
          gunLead(p, e, _lead);
          view.project(_lead, _p2);
          if (!_p2.behind) {
            this.stroke(dist < 900 ? RED : GREEN, 1.6);
            c.beginPath();
            c.arc(_p2.x, _p2.y, 9 * u, 0, Math.PI * 2);
            c.stroke();
            c.fillStyle = dist < 900 ? RED : GREEN;
            c.fillRect(_p2.x - 1.5, _p2.y - 1.5, 3, 3);
          }
        }
      }
    }
    // ロック範囲の目安（照準周りの円）
    if (st.target) {
      const lockR = Math.tan(LOCK.cone) / Math.tan((view.camera.fov * Math.PI) / 360) * (H / 2);
      this.stroke('rgba(125,255,166,0.18)', 1);
      c.beginPath();
      c.arc(bx, by, lockR, 0, Math.PI * 2);
      c.stroke();
    }
    void blink;
  }

  drawOffscreenArrow(view, e, bx, by, locked) {
    const c = this.ctx;
    const u = this.u;
    _v.copy(e.pos).applyMatrix4(view.camera.matrixWorldInverse);
    let dx = _v.x, dy = -_v.y;
    if (Math.abs(dx) < 1e-3 && Math.abs(dy) < 1e-3) dy = 1;
    const a = Math.atan2(dy, dx);
    const r = Math.min(this.W, this.H) * 0.27;
    const x = bx + Math.cos(a) * r, y = by + Math.sin(a) * r;
    c.save();
    c.translate(x, y);
    c.rotate(a);
    c.fillStyle = locked ? RED : e.kind === 'ace' ? AMBER : GREEN;
    c.beginPath();
    c.moveTo(14 * u, 0);
    c.lineTo(-4 * u, -9 * u);
    c.lineTo(-4 * u, 9 * u);
    c.closePath();
    c.fill();
    c.restore();
    this.setFont(8 * u);
    const dist = view.camera.position.distanceTo(e.pos);
    this.text(`${(dist / 1000).toFixed(1)}km`, bx + Math.cos(a) * (r - 22 * u), by + Math.sin(a) * (r - 22 * u), GREEN_DIM);
  }

  drawIncoming(game, view) {
    const c = this.ctx;
    const u = this.u;
    for (const m of game.incoming) {
      view.project(m.pos, _p1);
      if (_p1.behind) continue;
      this.stroke(RED, 1.6);
      c.beginPath();
      c.arc(_p1.x, _p1.y, 7 * u, 0, Math.PI * 2);
      c.stroke();
    }
  }

  drawRadar(game) {
    const c = this.ctx;
    const { u } = this;
    const p = game.player;
    const r = 50 * u;
    const cx = 12 * u + r + this.insets.l, cy = 12 * u + r + this.insets.t;
    const range = 6000;
    c.fillStyle = PANEL;
    c.beginPath();
    c.arc(cx, cy, r, 0, Math.PI * 2);
    c.fill();
    this.stroke(GREEN_DIM, 1.2);
    c.stroke();
    c.beginPath();
    c.arc(cx, cy, r / 2, 0, Math.PI * 2);
    c.stroke();
    this.stroke('rgba(146,235,255,0.28)', 1);
    this.line(cx - r, cy, cx + r, cy);
    this.line(cx, cy - r, cx, cy + r);
    c.fillStyle = 'rgba(100,240,210,0.12)';
    c.beginPath();
    c.moveTo(cx, cy);
    c.arc(cx, cy, r, -2.1, -1.04);
    c.fill();
    _h.copy(_f).setY(0);
    if (_h.lengthSq() < 1e-4) _h.set(0, 0, -1);
    _h.normalize();
    const hx = _h.x, hz = _h.z;
    const toRadar = (x, z) => {
      const dx = x - p.pos.x, dz = z - p.pos.z;
      const fwd = dx * hx + dz * hz;
      const side = dx * -hz + dz * hx;
      return [side / range * r, -fwd / range * r];
    };
    c.save();
    c.beginPath();
    c.arc(cx, cy, r, 0, Math.PI * 2);
    c.clip();
    // 作戦空域の境界
    const [ox, oy] = toRadar(0, 0);
    this.stroke('rgba(255,194,58,0.6)', 1.2);
    c.setLineDash([4 * u, 3 * u]);
    c.beginPath();
    c.arc(cx + ox, cy + oy, (AREA_RADIUS / range) * r, 0, Math.PI * 2);
    c.stroke();
    c.setLineDash([]);
    c.restore();

    for (const m of game.missiles) {
      const [x, y] = toRadar(m.pos.x, m.pos.z);
      if (Math.hypot(x, y) > r) continue;
      c.fillStyle = m.team === 'blue' ? '#ffffff' : RED;
      c.fillRect(cx + x - 1.5, cy + y - 1.5, 3, 3);
    }
    for (const e of game.enemies) {
      if (!e.alive) continue;
      let [x, y] = toRadar(e.pos.x, e.pos.z);
      const l = Math.hypot(x, y);
      const out = l > r - 4 * u;
      if (out) { x *= (r - 4 * u) / l; y *= (r - 4 * u) / l; }
      const isT = e === game.targeting.target;
      c.fillStyle = e.kind === 'ace' ? AMBER : RED;
      const s = (isT ? 4 : 3) * u;
      c.beginPath();
      c.moveTo(cx + x, cy + y - s);
      c.lineTo(cx + x + s, cy + y + s);
      c.lineTo(cx + x - s, cy + y + s);
      c.closePath();
      c.globalAlpha = out ? 0.55 : 1;
      c.fill();
      c.globalAlpha = 1;
      if (isT) {
        this.stroke(GREEN, 1.2);
        c.strokeRect(cx + x - s - 2, cy + y - s - 2, s * 2 + 4, s * 2 + 4);
      }
    }
    // 自機
    c.fillStyle = GREEN;
    c.beginPath();
    c.moveTo(cx, cy - 5 * u);
    c.lineTo(cx + 4 * u, cy + 4 * u);
    c.lineTo(cx - 4 * u, cy + 4 * u);
    c.closePath();
    c.fill();
  }

  drawStatus(game) {
    const c = this.ctx;
    const { W, H } = this;
    const u = this.touch && !this.portrait ? Math.min(this.u, W / 800) : this.u;
    const p = game.player;
    const w = game.weapons;
    const y = this.portrait ? this.statusY() : H - 17 * u - this.insets.b;
    const cx = W / 2;
    c.fillStyle = PANEL;
    c.fillRect(cx - 190 * u, y - 13 * u, 380 * u, 26 * u);
    this.setFont(12 * u, true, '700');
    this.text(`GUN ${w.gunAmmo}`, cx - 133 * u, y, w.gunAmmo > 0 ? GREEN : RED);
    this.text(`MSL ${w.missiles}`, cx - 30 * u, y, w.missiles > 0 ? GREEN : RED);
    // パイロンの装填状態
    for (let i = 0; i < 2; i++) {
      const ready = w.pylons[i] <= 0;
      const x = cx + 12 * u + i * 10 * u;
      this.stroke(ready ? GREEN : GREEN_DIM, 1.2);
      c.strokeRect(x, y - 6 * u, 7 * u, 12 * u);
      const fill = ready ? 1 : 1 - w.pylons[i] / 3.2;
      c.fillStyle = ready ? GREEN : GREEN_DIM;
      c.fillRect(x, y + 6 * u - 12 * u * fill, 7 * u, 12 * u * fill);
    }
    // 機体耐久
    const hp = Math.max(0, p.hp / p.maxHp);
    const col = hp > 0.5 ? GREEN : hp > 0.25 ? AMBER : RED;
    this.text('ARMOR', cx + 64 * u, y, GREEN_DIM);
    const bw = 64 * u;
    this.stroke(col, 1.2);
    c.strokeRect(cx + 88 * u, y - 5 * u, bw, 10 * u);
    c.fillStyle = col;
    c.fillRect(cx + 88 * u, y - 5 * u, bw * hp, 10 * u);
    this.text(`${Math.round(hp * 100)}%`, cx + 88 * u + bw + 18 * u, y, col);
  }

  statusY() {
    return this.insets.t + Math.max(132 * this.u, 60 * this.u + 61);
  }

  drawWarnings(game, blink) {
    const c = this.ctx;
    const { W, H, u } = this;
    const p = game.player;
    let y = this.portrait ? Math.max(H * 0.25, this.statusY() + 76 * u) : H * 0.19;
    if (game.incoming.length) {
      if (blink) {
        this.setFont(18 * u, true, '800');
        this.text('MISSILE', W / 2, y, RED);
      }
      this.stroke(`rgba(255,60,40,${blink ? 0.6 : 0.25})`, 6 * u);
      c.strokeRect(3 * u, 3 * u, W - 6 * u, H - 6 * u);
      y += 22 * u;
    } else if (game.enemyLocking) {
      this.setFont(14 * u, true, '800');
      this.text('WARNING', W / 2, y, AMBER);
      y += 20 * u;
    }
    const agl = p.pos.y - game.terrain.groundAt(p.pos.x, p.pos.z);
    if (agl < 350 && p.vel.y < -25 && agl / -p.vel.y < 6) {
      if (blink) {
        this.setFont(16 * u, true, '800');
        this.text('PULL UP', W / 2, y, RED);
      }
      y += 22 * u;
    }
    if (game.outOfArea > 0 && game.phase === 'combat') {
      this.setFont(13 * u, false, '800');
      const left = Math.max(0, OUT_OF_AREA_LIMIT - game.outOfArea);
      this.text(`作戦空域に戻れ  ${left.toFixed(1)}`, W / 2, y, AMBER);
    }
  }

  drawTopRight(game) {
    const { W, u } = this;
    const x = W - 12 * u - this.insets.r;
    const t = this.insets.t;
    this.setFont(11 * u, true, '700');
    const remain = Math.max(0, game.mission.timeLimit - game.time);
    this.text(`TIME ${formatTime(remain)}`, x, t + 16 * u, remain < 60 ? AMBER : GREEN, 'right');
    this.text(`SCORE ${String(game.score).padStart(5, '0')}`, x, t + 31 * u, GREEN, 'right');
    const total = game.mission.waves.reduce((n, w) => n + w.enemies.length, 0);
    this.text(`W${game.waveIndex + 1}/${game.mission.waves.length}  撃墜 ${game.kills}/${total}`, x, t + 46 * u, GREEN, 'right');
  }

  drawMessages(dt) {
    const { W, H, u } = this;
    let y = this.portrait ? Math.max(this.statusY() + 76 * u, H * 0.31) : H * 0.26;
    for (const m of this.messages) {
      m.t += dt;
      const a = m.t < 0.15 ? m.t / 0.15 : Math.max(0, 1 - (m.t - m.dur * 0.6) / (m.dur * 0.4));
      this.ctx.globalAlpha = Math.min(1, a);
      this.setFont((m.big ? 17 : 14) * u, !m.big, '800');
      const half = this.ctx.measureText(m.text).width / 2 + 18 * u;
      this.ctx.fillStyle = PANEL;
      this.ctx.fillRect(W / 2 - half, y - 12 * u, half * 2, 24 * u);
      this.ctx.fillStyle = m.color;
      for (const x of [W / 2 - half, W / 2 + half]) this.ctx.fillRect(x, y - 12 * u, 2 * u, 24 * u);
      this.text(m.text, W / 2, y, m.color);
      y -= 24 * u;
    }
    this.ctx.globalAlpha = 1;
    this.messages = this.messages.filter((m) => m.t < m.dur);
  }

  drawRadio(dt) {
    const { W, H, u } = this;
    if (this.radio) {
      this.radio.t += dt;
      const dur = Math.max(3, this.radio.text.length * 0.11);
      if (this.radio.t > dur && this.radioQueue.length) this.radio = null;
      else if (this.radio.t > dur + 1.5) this.radio = null;
    }
    if (!this.radio && this.radioQueue.length) this.radio = { ...this.radioQueue.shift(), t: 0 };
    if (!this.radio) return;
    const r = this.radio;
    const a = Math.min(1, r.t * 4);
    const c = this.ctx;
    c.globalAlpha = a;
    this.setFont((this.portrait ? 13 : 12) * u, false, '600');
    const str = `${r.who}：${r.text}`;
    const maxW = W * (this.touch && !this.portrait ? 0.55 : 0.88);
    const lines = [str];
    if (c.measureText(str).width > maxW) {
      const stop = str.indexOf('。') + 1;
      const split = stop > str.length * 0.3 && stop < str.length * 0.7 ? stop : Math.ceil(str.length / 2);
      lines.splice(0, 1, str.slice(0, split), str.slice(split));
    }
    const tw = Math.min(Math.max(...lines.map(line => c.measureText(line).width)), maxW);
    const y = this.portrait ? this.statusY() + 34 * u : H - (lines.length === 2 ? 58 : 46) * u - this.insets.b;
    c.fillStyle = PANEL;
    c.fillRect(W / 2 - tw / 2 - 10 * u, y - 12 * u, tw + 20 * u, (6 + lines.length * 18) * u);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = '#ffffff';
    lines.forEach((line, i) => c.fillText(line, W / 2, y + i * 18 * u, maxW));
    c.globalAlpha = 1;
  }
}
