// 入力: 仮想スティック・傾き（DeviceOrientation）・タッチボタン・キーボード
// 出力は自機の移動方向 (x: 右が+, y: 上が+) と、射撃・ロックオン・ロール
import { clamp } from './util.js';

const DEG = Math.PI / 180;

export const TILT = {
  rollFull: 28 * DEG, // この傾きで左右移動が最大
  pitchFull: 22 * DEG, // 基準姿勢からこの角度で上下移動が最大
  deadzone: 3 * DEG,
};

/** 不感帯を除いて -1..1 に正規化 */
export function shapeAxis(angle, full, deadzone) {
  const a = Math.abs(angle);
  if (a <= deadzone) return 0;
  const v = clamp((a - deadzone) / (full - deadzone), 0, 1);
  // 中央付近を少し穏やかにして細かい照準をしやすくする
  return Math.sign(angle) * (0.45 * v + 0.55 * v * v);
}

/**
 * 端末の向き(beta, gamma: 度)と画面の回転角(度)から、画面座標系での重力方向を返す。
 * x: 画面右, y: 画面上, z: 画面から手前
 */
export function gravityInScreen(beta, gamma, screenAngle) {
  const b = beta * DEG, g = gamma * DEG, a = (screenAngle || 0) * DEG;
  const dx = Math.cos(b) * Math.sin(g);
  const dy = -Math.sin(b);
  const dz = -Math.cos(b) * Math.cos(g);
  const ca = Math.cos(a), sa = Math.sin(a);
  return {
    x: dx * ca - dy * sa,
    y: dx * sa + dy * ca,
    z: dz,
  };
}

/** 画面の傾きを左右の傾き角・前後の傾き角(rad)に変換 */
export function tiltAngles(beta, gamma, screenAngle) {
  const d = gravityInScreen(beta, gamma, screenAngle);
  const roll = Math.asin(clamp(d.x, -1, 1));
  const pitch = Math.atan2(-d.z, -d.y); // 画面を立てると0、仰向けで+90°
  return { roll, pitch };
}

/**
 * 傾き → 移動。neutralPitch は構えたときの基準角(rad)。
 * 右側を下げると右へ、画面の上側を奥へ倒すと下へ（機首を下げる感覚）。invert で上下反転。
 */
export function tiltToControls(beta, gamma, screenAngle, neutralPitch, { invert = false } = {}) {
  const t = tiltAngles(beta, gamma, screenAngle);
  const x = shapeAxis(t.roll, TILT.rollFull, TILT.deadzone);
  let y = shapeAxis(neutralPitch - t.pitch, TILT.pitchFull, TILT.deadzone);
  if (invert) y = -y;
  return { x, y, rawPitch: t.pitch };
}

/**
 * 仮想スティック: dx,dy は画面ピクセル（右・下が正）。
 * 既定は倒した方向へそのまま動く（上に倒すと上へ）。invert で上下反転。
 */
export function stickToControls(dx, dy, radius, { invert = false } = {}) {
  let kx = dx / radius, ky = dy / radius;
  const len = Math.hypot(kx, ky);
  if (len > 1) { kx /= len; ky /= len; }
  const dz = 0.08;
  const sx = Math.abs(kx) < dz ? 0 : Math.sign(kx) * (Math.abs(kx) - dz) / (1 - dz);
  const sy = Math.abs(ky) < dz ? 0 : Math.sign(ky) * (Math.abs(ky) - dz) / (1 - dz);
  const x = Math.sign(sx) * (0.55 * Math.abs(sx) + 0.45 * sx * sx);
  let y = -Math.sign(sy) * (0.55 * Math.abs(sy) + 0.45 * sy * sy);
  if (invert) y = -y;
  return { x, y, knobX: kx, knobY: ky };
}

/** キーボードの押下状態 → 移動・射撃・ロックオン */
export function keysToControls(keys, { invert = false } = {}) {
  const has = (...codes) => codes.some((c) => keys.has(c));
  let x = 0, y = 0;
  if (has('ArrowLeft', 'KeyA')) x -= 1;
  if (has('ArrowRight', 'KeyD')) x += 1;
  if (has('ArrowUp', 'KeyW')) y += 1;
  if (has('ArrowDown', 'KeyS')) y -= 1;
  if (invert) y = -y;
  return {
    x, y,
    fire: has('Space', 'KeyJ', 'KeyZ'),
    lock: has('KeyF', 'KeyK', 'KeyX'),
  };
}

const ROLL_KEYS = { ShiftLeft: 0, ShiftRight: 0, KeyL: 0, KeyC: 0, KeyQ: -1, KeyE: 1 };

export function screenAngle() {
  if (typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.angle === 'number') {
    return screen.orientation.angle;
  }
  if (typeof window !== 'undefined' && typeof window.orientation === 'number') return window.orientation;
  return 0;
}

const SETTINGS_KEY = 'sky-ace-settings';
const QUALITY = ['low', 'auto', 'high'];
const VOLUMES = ['off', 'low', 'normal', 'high'];

export function loadSettings(storage = () => localStorage) {
  const isTouch = typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0);
  const def = { mode: 'stick', invert: false, autoFire: isTouch, quality: 'auto', sound: true, musicVolume: 'normal', isTouch };
  try {
    const s = JSON.parse(storage().getItem(SETTINGS_KEY) || '{}') || {};
    return {
      mode: s.mode === 'tilt' ? 'tilt' : 'stick',
      invert: typeof s.invert === 'boolean' ? s.invert : def.invert,
      autoFire: typeof s.autoFire === 'boolean' ? s.autoFire : def.autoFire,
      quality: QUALITY.includes(s.quality) ? s.quality : def.quality,
      sound: typeof s.sound === 'boolean' ? s.sound : def.sound,
      musicVolume: VOLUMES.includes(s.musicVolume) ? s.musicVolume : def.musicVolume,
      isTouch,
    };
  } catch {
    return def;
  }
}

export function saveSettings(s, storage = () => localStorage) {
  try {
    const { isTouch, ...rest } = s;
    storage().setItem(SETTINGS_KEY, JSON.stringify(rest));
  } catch { /* 保存できない環境では無視 */ }
}

/** DOM の入力をまとめて操作入力にする */
export class InputManager {
  constructor({ root, stickZone, stickBase, stickKnob, buttons, settings }) {
    this.root = root;
    this.settings = settings;
    this.keys = new Set();
    this.stick = { id: null, ox: 0, oy: 0, dx: 0, dy: 0 };
    this.stickZone = stickZone;
    this.stickBase = stickBase;
    this.stickKnob = stickKnob;
    this.hold = { shot: false, lock: false };
    this.oneShot = { roll: false, pause: false };
    this.rollDir = 0;
    this.orient = null; // { beta, gamma }
    this.neutralPitch = 40 * DEG;
    this.tiltEnabled = false;
    this.enabled = false;
    this.buttons = Object.values(buttons || {}).filter(Boolean);
    this._bind(buttons);
  }

  _bind(buttons) {
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      if (!this.enabled) return;
      if (e.code in ROLL_KEYS) {
        this.oneShot.roll = true;
        this.rollDir = ROLL_KEYS[e.code];
      }
      if (e.code === 'Escape' || e.code === 'KeyP') this.oneShot.pause = true;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => { this.keys.clear(); this.releaseAll(); });

    // 仮想スティック（左側の領域を触った位置が中心になるフローティング式）
    const z = this.stickZone;
    if (z) {
      z.addEventListener('pointerdown', (e) => {
        if (this.stick.id !== null || this.settings.mode !== 'stick') return;
        e.preventDefault();
        this.stick.id = e.pointerId;
        this.stick.ox = e.clientX;
        this.stick.oy = e.clientY;
        this.stick.dx = this.stick.dy = 0;
        try { z.setPointerCapture(e.pointerId); } catch { /* 古いブラウザ */ }
        this._drawStick(true);
      });
      const move = (e) => {
        if (e.pointerId !== this.stick.id) return;
        e.preventDefault();
        this.stick.dx = e.clientX - this.stick.ox;
        this.stick.dy = e.clientY - this.stick.oy;
        this._drawStick(true);
      };
      const end = (e) => {
        if (e.pointerId !== this.stick.id) return;
        this.stick.id = null;
        this.stick.dx = this.stick.dy = 0;
        this._drawStick(false);
      };
      z.addEventListener('pointermove', move);
      z.addEventListener('pointerup', end);
      z.addEventListener('pointercancel', end);
    }

    // ボタン（押している間 / 押した瞬間）
    for (const [name, el] of Object.entries(buttons || {})) {
      if (!el) continue;
      const isHold = name in this.hold;
      const down = (e) => {
        e.preventDefault();
        el.classList.add('active');
        if (isHold) this.hold[name] = true;
        else {
          this.oneShot[name] = true;
          if (name === 'roll') this.rollDir = 0;
        }
        try { el.setPointerCapture(e.pointerId); } catch { /* noop */ }
      };
      const up = (e) => {
        e.preventDefault();
        el.classList.remove('active');
        if (isHold) this.hold[name] = false;
      };
      el.addEventListener('pointerdown', down);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
      el.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    window.addEventListener('deviceorientation', (e) => {
      if (e.beta == null || e.gamma == null) return;
      this.orient = { beta: e.beta, gamma: e.gamma };
    });
  }

  releaseAll() {
    this.keys.clear();
    for (const k of Object.keys(this.oneShot)) this.oneShot[k] = false;
    for (const el of this.buttons) el.classList.remove('active');
    for (const k of Object.keys(this.hold)) this.hold[k] = false;
    this.stick.id = null;
    this.stick.dx = this.stick.dy = 0;
    this._drawStick(false);
  }

  _drawStick(active) {
    if (!this.stickBase) return;
    const R = this.stickRadius();
    if (!active) {
      this.stickBase.classList.remove('active');
      this.stickKnob.style.transform = 'translate(-50%, -50%)';
      this.stickBase.style.left = '';
      this.stickBase.style.top = '';
      return;
    }
    const rect = this.stickZone.getBoundingClientRect();
    this.stickBase.classList.add('active');
    this.stickBase.style.left = `${this.stick.ox - rect.left}px`;
    this.stickBase.style.top = `${this.stick.oy - rect.top}px`;
    const len = Math.hypot(this.stick.dx, this.stick.dy);
    const k = len > R ? R / len : 1;
    this.stickKnob.style.transform = `translate(calc(-50% + ${this.stick.dx * k}px), calc(-50% + ${this.stick.dy * k}px))`;
  }

  stickRadius() {
    return Math.max(44, Math.min(76, Math.min(window.innerWidth, window.innerHeight) * 0.15));
  }

  /** iOS 13+ はユーザー操作の中で許可を求める必要がある */
  async requestTilt() {
    const DOE = window.DeviceOrientationEvent;
    if (!DOE) return false;
    if (typeof DOE.requestPermission === 'function') {
      try {
        const r = await DOE.requestPermission();
        if (r !== 'granted') return false;
      } catch {
        return false;
      }
    }
    this.tiltEnabled = true;
    return true;
  }

  hasTiltData() {
    return !!this.orient;
  }

  /** 現在の構え方を基準姿勢にする */
  calibrate() {
    if (!this.orient) return false;
    const t = tiltAngles(this.orient.beta, this.orient.gamma, screenAngle());
    this.neutralPitch = clamp(t.pitch, 0, 80 * DEG);
    return true;
  }

  consume(name) {
    const v = this.oneShot[name];
    this.oneShot[name] = false;
    return v;
  }

  /** 操作入力（Game.step 形式）。ロールの押下はここで消費する */
  read() {
    const opts = { invert: this.settings.invert };
    const kb = keysToControls(this.keys, opts);
    let { x, y } = kb;
    if (this.settings.mode === 'stick' && this.stick.id !== null) {
      const s = stickToControls(this.stick.dx, this.stick.dy, this.stickRadius(), opts);
      x += s.x;
      y += s.y;
    } else if (this.settings.mode === 'tilt' && this.orient) {
      const t = tiltToControls(this.orient.beta, this.orient.gamma, screenAngle(), this.neutralPitch, opts);
      x += t.x;
      y += t.y;
    }
    const roll = this.consume('roll');
    return {
      x: clamp(x, -1, 1),
      y: clamp(y, -1, 1),
      fire: this.hold.shot || kb.fire || this.settings.autoFire,
      lock: this.hold.lock || kb.lock,
      roll,
      rollDir: roll ? this.rollDir : 0,
    };
  }
}
