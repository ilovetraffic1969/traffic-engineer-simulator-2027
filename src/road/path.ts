import { along, cross, distance, dot, lerp, snap, sub, unit, vec, type Vec } from './vec';

/** Curves are measured from points this far apart, in meters. */
const REACH = 1.5;

/** A line a car can follow, measured by distance from its start. */
export class Path {
  readonly points: readonly Vec[];
  readonly length: number;
  private readonly starts: number[] = [];

  constructor(points: readonly Vec[]) {
    const kept: Vec[] = [];
    for (const p of points) {
      const q = vec(snap(p.x), snap(p.y));
      const last = kept[kept.length - 1];
      if (!last || distance(last, q) > 0.002) kept.push(q);
    }
    if (kept.length < 2) throw new Error('A path needs at least two different points.');
    this.points = kept;
    let total = 0;
    kept.forEach((p, i) => {
      if (i > 0) total += distance(kept[i - 1]!, p);
      this.starts.push(total);
    });
    this.length = total;
  }

  /** The point at distance `s`. Runs on in a straight line past either end. */
  at(s: number): Vec {
    const i = this.segmentAt(s);
    const a = this.points[i]!;
    return along(a, unit(sub(this.points[i + 1]!, a)), s - this.starts[i]!);
  }

  directionAt(s: number): Vec {
    const i = this.segmentAt(s);
    return unit(sub(this.points[i + 1]!, this.points[i]!));
  }

  /** Evenly spaced points, always including both ends. */
  sample(spacing: number): { s: number; p: Vec }[] {
    const n = Math.max(1, Math.ceil(this.length / spacing));
    return Array.from({ length: n + 1 }, (_, i) => {
      const s = (this.length * i) / n;
      return { s, p: this.at(s) };
    });
  }

  /** The tightest radius along the path. Infinity if it is straight. */
  minRadius(): number {
    let min = Infinity;
    for (let s = REACH; s <= this.length - REACH; s += 0.5) min = Math.min(min, this.radiusAt(s));
    return min;
  }

  /** How tightly the path curves around `s`. Infinity if it is straight. */
  radiusAt(s: number): number {
    const a = this.at(s - REACH);
    const b = this.at(s);
    const c = this.at(s + REACH);
    const area2 = Math.abs(cross(sub(b, a), sub(c, a)));
    return area2 > 1e-3 ? (distance(a, b) * distance(b, c) * distance(a, c)) / (2 * area2) : Infinity;
  }

  private segmentAt(s: number): number {
    let lo = 0;
    let hi = this.points.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.starts[mid]! <= s) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }
}

/** Moves a line sideways. Positive `offset` is to the right of travel. */
export function offsetLine(points: readonly Vec[], offset: number): Vec[] {
  return points.map((p, i) => {
    const before = i > 0 ? unit(sub(p, points[i - 1]!)) : undefined;
    const after = i < points.length - 1 ? unit(sub(points[i + 1]!, p)) : undefined;
    const a = before ?? after!;
    const b = after ?? before!;
    const mid = unit(vec(a.x + b.x, a.y + b.y));
    // At a bend, reach a little farther so the lane keeps its width.
    const stretch = offset / Math.max(0.5, dot(mid, a));
    return vec(p.x - mid.y * stretch, p.y + mid.x * stretch);
  });
}

/** Cuts `start` off the beginning of a line and `end` off its end. */
export function trimLine(points: readonly Vec[], start: number, end: number): Vec[] {
  const cut = (line: readonly Vec[], amount: number): Vec[] => {
    let left = amount;
    for (let i = 0; i < line.length - 1; i++) {
      const d = distance(line[i]!, line[i + 1]!);
      if (left < d) return [lerp(line[i]!, line[i + 1]!, left / d), ...line.slice(i + 1)];
      left -= d;
    }
    throw new Error('Cannot trim more than the whole line.');
  };
  return cut(cut(points, start).reverse(), end).reverse();
}

/** No turn should be tighter than this, in meters, if there is any choice. */
const TIGHTEST = 4.5;

/**
 * The path of a turn, touching both given directions. Prefers the widest
 * circular arc that `fits`, and uses a smooth S-curve where no arc will do.
 */
export function turnPath(p0: Vec, d0: Vec, p1: Vec, d1: Vec, fits: (path: Path) => boolean): Path {
  const options: Path[] = [];
  const consider = (path: Path): boolean => {
    options.push(path);
    return path.minRadius() >= TIGHTEST && fits(path);
  };
  const widest = arcTurn(p0, d0, p1, d1);
  if (widest) {
    if (consider(widest.path)) return widest.path;
    for (let r = widest.radius * 0.9; r > TIGHTEST; r *= 0.9) {
      const { path } = arcTurn(p0, d0, p1, d1, r)!;
      if (consider(path)) return path;
    }
  }
  const curve = smoothCurve(p0, d0, p1, d1);
  if (consider(curve)) return curve;
  // Nothing is ideal, so staying on the pavement matters most, then gentleness.
  const score = (path: Path): number => (fits(path) ? 1000 : 0) + Math.min(999, path.minRadius());
  return options.reduce((best, path) => (score(path) > score(best) ? path : best));
}

function arcTurn(p0: Vec, d0: Vec, p1: Vec, d1: Vec, maxRadius = Infinity): { path: Path; radius: number } | undefined {
  const turn = cross(d0, d1);
  if (Math.abs(turn) < 0.05) return undefined;
  // The two lines meet `a` ahead of the start and `b` before the end.
  const gap = sub(p1, p0);
  const a = cross(gap, d1) / turn;
  const b = cross(d0, gap) / turn;
  if (Math.min(a, b) < 0.5) return undefined;
  const angle = Math.atan2(Math.abs(turn), dot(d0, d1));
  const slope = Math.tan(angle / 2);
  const t = Math.min(a, b, maxRadius * slope);
  const from = along(p0, d0, a - t);
  const radius = t / slope;
  const side = Math.sign(turn);
  const center = along(from, vec(-d0.y * side, d0.x * side), radius);
  const spoke = sub(from, center);
  const steps = Math.max(4, Math.ceil(angle / 0.08));
  const arc = Array.from({ length: steps + 1 }, (_, i) => {
    const r = (side * angle * i) / steps;
    const c = Math.cos(r);
    const s = Math.sin(r);
    return vec(center.x + spoke.x * c - spoke.y * s, center.y + spoke.x * s + spoke.y * c);
  });
  return { path: new Path([p0, ...arc, p1]), radius };
}

/** A cubic curve, shaped to match a circular arc when the turn is symmetrical. */
function smoothCurve(p0: Vec, d0: Vec, p1: Vec, d1: Vec): Path {
  const angle = Math.atan2(Math.abs(cross(d0, d1)), dot(d0, d1));
  const quarter = Math.cos(angle / 4);
  const reach = distance(p0, p1) / (3 * quarter * quarter);
  const c0 = along(p0, d0, reach);
  const c1 = along(p1, d1, -reach);
  const steps = 32;
  return new Path(
    Array.from({ length: steps + 1 }, (_, i) => {
      const t = i / steps;
      const u = 1 - t;
      const w0 = u * u * u;
      const w1 = 3 * u * u * t;
      const w2 = 3 * u * t * t;
      const w3 = t * t * t;
      return vec(
        w0 * p0.x + w1 * c0.x + w2 * c1.x + w3 * p1.x,
        w0 * p0.y + w1 * c0.y + w2 * c1.y + w3 * p1.y,
      );
    }),
  );
}

/** Points around a curb's rounded corner. */
export function cornerArc(p0: Vec, d0: Vec, p1: Vec, d1: Vec): readonly Vec[] {
  return distance(p0, p1) < 0.05 ? [p0] : (arcTurn(p0, d0, p1, d1)?.path ?? smoothCurve(p0, d0, p1, d1)).points;
}

/** Rounds each bend in a line. `radius` is what to aim for where there is room. */
export function roundBends(points: readonly Vec[], radius: number): { line: Vec[]; tightest: number } {
  const line: Vec[] = [points[0]!];
  let tightest = Infinity;
  for (let i = 1; i < points.length - 1; i++) {
    const [a, b, c] = [points[i - 1]!, points[i]!, points[i + 1]!];
    const into = unit(sub(b, a));
    const out = unit(sub(c, b));
    const angle = Math.atan2(Math.abs(cross(into, out)), dot(into, out));
    if (angle < 0.05) {
      line.push(b);
      continue;
    }
    const slope = Math.tan(angle / 2);
    const t = Math.min(radius * slope, distance(a, b) * 0.45, distance(b, c) * 0.45);
    tightest = Math.min(tightest, t / slope);
    line.push(...cornerArc(along(b, into, -t), into, along(b, out, t), out));
  }
  line.push(points[points.length - 1]!);
  return { line, tightest };
}
