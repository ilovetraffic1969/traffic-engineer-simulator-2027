export interface Vec {
  readonly x: number;
  readonly y: number;
}

/**
 * Rounds to about a millimeter. Browsers may differ in the last digit of sin
 * and cos, so geometry is rounded to keep results the same on every device.
 */
export const snap = (n: number): number => Math.round(n * 1024) / 1024;

export const vec = (x: number, y: number): Vec => ({ x, y });
export const add = (a: Vec, b: Vec): Vec => vec(a.x + b.x, a.y + b.y);
export const sub = (a: Vec, b: Vec): Vec => vec(a.x - b.x, a.y - b.y);
export const scale = (a: Vec, k: number): Vec => vec(a.x * k, a.y * k);
export const along = (a: Vec, dir: Vec, k: number): Vec => vec(a.x + dir.x * k, a.y + dir.y * k);
export const dot = (a: Vec, b: Vec): number => a.x * b.x + a.y * b.y;
export const cross = (a: Vec, b: Vec): number => a.x * b.y - a.y * b.x;
export const length = (a: Vec): number => Math.sqrt(a.x * a.x + a.y * a.y);
export const distance = (a: Vec, b: Vec): number => length(sub(a, b));
export const lerp = (a: Vec, b: Vec, t: number): Vec =>
  vec(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
export const unit = (a: Vec): Vec => {
  const l = length(a);
  return l === 0 ? vec(1, 0) : vec(a.x / l, a.y / l);
};

/** The direction to the right of `d`. The y axis points down, as on a screen. */
export const rightOf = (d: Vec): Vec => vec(-d.y, d.x);

/** Compass bearing in degrees, clockwise from north, in [0, 360). */
export const bearingOf = (d: Vec): number => normalizeDegrees((Math.atan2(d.x, -d.y) * 180) / Math.PI);

export const fromBearing = (degrees: number): Vec => {
  const r = (degrees * Math.PI) / 180;
  return vec(Math.sin(r), -Math.cos(r));
};

export const normalizeDegrees = (d: number): number => ((d % 360) + 360) % 360;

/** Signed turn from one bearing to another, in (-180, 180]. Positive is clockwise. */
export const turnBetween = (from: number, to: number): number => {
  const d = normalizeDegrees(to - from);
  return d > 180 ? d - 360 : d;
};
