// 入力: 傾き（DeviceOrientation）・仮想スティック・タッチボタン・キーボード
import { clamp } from './util.js';

const DEG = Math.PI / 180;

export const TILT = {
  rollFull: 35 * DEG, // この傾きでロール最大
  pitchFull: 25 * DEG, // 基準姿勢からこの角度でピッチ最大
  deadzone: 3 * DEG,
};

/** 不感帯を除いて -1..1 に正規化 */
export function shapeAxis(angle, full, deadzone) {
  const a = Math.abs(angle);
  if (a <= deadzone) return 0;
  const v = clamp((a - deadzone) / (full - deadzone), 0, 1);
  // 中央付近を少し穏やかにして細かい照準をしやすくする
  return Math.sign(angle) * (0.35 * v + 0.65 * v * v);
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

/** 画面の傾きをロール角・ピッチ角(rad)に変換 */
export function tiltAngles(beta, gamma, screenAngle) {
  const d = gravityInScreen(beta, gamma, screenAngle);
  const roll = Math.asin(clamp(d.x, -1, 1));
  const pitch = Math.atan2(-d.z, -d.y); // 画面を立てると0、仰向けで+90°
  return { roll, pitch };
}

/**
 * 傾き → 操縦入力。neutralPitch は構えたときの基準角(rad)。
 * 画面の上側を奥へ倒す（pitch 増加）と機首下げ。invert で反転。
 */
export function tiltToControls(beta, gamma, screenAngle, neutralPitch, { invert = false } = {}) {
  const t = tiltAngles(beta, gamma, screenAngle);
  const roll = shapeAxis(t.roll, TILT.rollFull, TILT.deadzone);
  let pitch = shapeAxis(neutralPitch - t.pitch, TILT.pitchFull, TILT.deadzone);
  if (invert) pitch = -pitch;
  return { roll, pitch, rawPitch: t.pitch };
}

/**
 * 仮想スティック: dx,dy は画面ピクセル（右・下が正）。
 * 既定はフライト標準（上に倒すと機首下げ）。invert で上=機首上げ。
 */
export function stickToControls(dx, dy, radius, { invert = false } = {}) {
  let x = dx / radius, y = dy / radius;
  const len = Math.hypot(x, y);
  if (len > 1) { x /= len; y /= len; }
  const dz = 0.08;
  const sx = Math.abs(x) < dz ? 0 : Math.sign(x) * (Math.abs(x) - dz) / (1 - dz);
  const sy = Math.abs(y) < dz ? 0 : Math.sign(y) * (Math.abs(y) - dz) / (1 - dz);
  const roll = Math.sign(sx) * (0.4 * Math.abs(sx) + 0.6 * sx * sx);
  let pitch = Math.sign(sy) * (0.4 * Math.abs(sy) + 0.6 * sy * sy);
  if (invert) pitch = -pitch;
  return { roll, pitch, knobX: x, knobY: y };
}

export function screenAngle() {
  if (typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.angle === 'number') {
    return screen.orientation.angle;
  }
  if (typeof window !== 'undefined' && typeof window.orientation === 'number') return window.orientation;
  return 0;
}

const SETTINGS_KEY = 'sky-ace-settings';

export function loadSettings() {
  const isTouch = typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0);
  const def = { mode: 'stick', invert: false, quality: 'auto', sound: true, musicVolume: 'normal', assist: true, isTouch };
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    const musicVolume = ['off', 'low', 'normal', 'high'].includes(s?.musicVolume) ? s.musicVolume : def.musicVolume;
    return { ...def, ...s, musicVolume, isTouch };
  } catch {
    return def;
  }
}

export function saveSettings(s) {
  try {
    const { isTouch, ...rest } = s;
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(rest));
  } catch { /* 保存できない環境では無視 */ }
}

/** DOM の入力をまとめて操縦入力にする */
export class InputManager {
  constructor({ root, stickZone, stickBase, stickKnob, buttons, settings }) {
    this.root = root;
    this.settings = settings;
    this.keys = new Set();
    this.stick = { id: null, ox: 0, oy: 0, dx: 0, dy: 0 };
    this.stickZone = stickZone;
    this.stickBase = stickBase;
    this.stickKnob = stickKnob;
    this.hold = { gun: false, boost: false, brake: false };
    this.oneShot = { missile: false, target: false, camera: false, pause: false };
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
      if (e.code === 'KeyF' || e.code === 'Enter') this.oneShot.missile = true;
      if (e.code === 'KeyR') this.oneShot.target = true;
      if (e.code === 'KeyC') this.oneShot.camera = true;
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
        else this.oneShot[name] = true;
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
    return Math.max(46, Math.min(80, Math.min(window.innerWidth, window.innerHeight) * 0.16));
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

  /** 操縦入力（stepFlight 形式） */
  read() {
    const k = this.keys;
    let pitch = 0, roll = 0, yaw = 0;
    const inv = this.settings.invert ? -1 : 1;
    // キーボード: ↑/W で機首下げ（スティックを前に倒す）
    if (k.has('ArrowUp') || k.has('KeyW')) pitch -= inv;
    if (k.has('ArrowDown') || k.has('KeyS')) pitch += inv;
    if (k.has('ArrowLeft') || k.has('KeyA')) roll -= 1;
    if (k.has('ArrowRight') || k.has('KeyD')) roll += 1;
    if (k.has('KeyQ')) yaw -= 1;
    if (k.has('KeyE')) yaw += 1;

    if (this.settings.mode === 'stick' && this.stick.id !== null) {
      const s = stickToControls(this.stick.dx, this.stick.dy, this.stickRadius(), { invert: this.settings.invert });
      // 画面下（dy>0）に引くと機首上げ
      pitch += s.pitch;
      roll += s.roll;
    } else if (this.settings.mode === 'tilt' && this.orient) {
      const t = tiltToControls(this.orient.beta, this.orient.gamma, screenAngle(), this.neutralPitch, { invert: this.settings.invert });
      pitch += t.pitch;
      roll += t.roll;
    }
    const kbRoll = k.has('ArrowLeft') || k.has('KeyA') || k.has('ArrowRight') || k.has('KeyD');
    return {
      pitch: clamp(pitch, -1, 1),
      roll: clamp(roll, -1, 1),
      yaw: clamp(yaw, -1, 1),
      gun: this.hold.gun || k.has('Space'),
      boost: this.hold.boost || k.has('ShiftLeft') || k.has('ShiftRight'),
      brake: this.hold.brake || k.has('ControlLeft') || k.has('ControlRight') || k.has('KeyX'),
      assist: this.settings.assist && !kbRoll,
    };
  }
}
