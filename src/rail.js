// レール（自機が進む道筋）。シミュレーションはレール座標 (s: 進んだ距離, x: 左右, y: 高度) で行い、
// 描画のときだけワールド座標へ曲げる。レールは水平面内でゆるやかに蛇行する。
import { Vector3 } from 'three';

const TAU = Math.PI * 2;

export function createRail({ curves = [] } = {}) {
  const X = (s) => {
    let v = 0;
    for (const c of curves) v += c.amp * Math.sin((TAU * s) / c.wave + (c.phase || 0));
    return v;
  };
  const dX = (s) => {
    let v = 0;
    for (const c of curves) v += c.amp * (TAU / c.wave) * Math.cos((TAU * s) / c.wave + (c.phase || 0));
    return v;
  };

  /** s 地点のレール中心と向き（fwd: 進行方向, right: 右, up: 上） */
  function frame(s, out = { pos: new Vector3(), fwd: new Vector3(), right: new Vector3(), up: new Vector3() }) {
    const d = dX(s);
    const n = Math.hypot(d, 1);
    out.pos.set(X(s), 0, -s);
    out.fwd.set(d / n, 0, -1 / n);
    out.right.set(1 / n, 0, d / n);
    out.up.set(0, 1, 0);
    return out;
  }

  const _f = { pos: new Vector3(), fwd: new Vector3(), right: new Vector3(), up: new Vector3() };
  /** レール座標 → ワールド座標 */
  function toWorld(s, x, y, out = new Vector3()) {
    frame(s, _f);
    return out.copy(_f.pos).addScaledVector(_f.right, x).setY(y);
  }

  /** レール座標の方向 (ds, dx, dy) をワールド方向へ */
  function dirToWorld(s, ds, dx, dy, out = new Vector3()) {
    frame(s, _f);
    return out.copy(_f.fwd).multiplyScalar(ds).addScaledVector(_f.right, dx).setY(dy).normalize();
  }

  return { frame, toWorld, dirToWorld, centerX: X, slope: dX };
}
