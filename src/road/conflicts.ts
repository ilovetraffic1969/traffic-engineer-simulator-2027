import type { Connector } from './network';
import { cross, distance, sub, type Vec } from './vec';

/** Two paths closer than this cannot be used side by side. A car is 1.9 m wide. */
export const CLEARANCE = 2.5;
const SPACING = 0.5;

export interface Conflict {
  kind: 'cross' | 'merge' | 'near';
  /** The affected stretch, measured along the connector that holds this record. */
  start: number;
  end: number;
  /** Where the paths meet, or come closest. */
  point: Vec;
}

/** Fills in `conflicts` and `shared` for every pair of connectors at a junction. */
export function findConflicts(connectors: readonly Connector[]): void {
  const samples = connectors.map((c) => c.path.sample(SPACING));
  connectors.forEach((a, i) => {
    for (let j = i + 1; j < connectors.length; j++) {
      const b = connectors[j]!;
      if (a.from === b.from) {
        const shared = sharedStretch(samples[i]!, samples[j]!);
        a.shared.set(b, shared);
        b.shared.set(a, shared);
        // Two turns from one lane into the same lane cannot happen, so there is
        // nothing more to check: one car is always behind the other.
        continue;
      }
      const touch = compare(samples[i]!, samples[j]!);
      if (!touch) continue;
      const merges = a.to === b.to;
      const kind = merges ? 'merge' : touch.crossing ? 'cross' : 'near';
      const point = merges ? a.path.at(a.path.length) : (touch.crossing ?? touch.closest);
      a.conflicts.set(b, { kind, start: touch.a0, end: merges ? a.path.length : touch.a1, point });
      b.conflicts.set(a, { kind, start: touch.b0, end: merges ? b.path.length : touch.b1, point });
    }
  });
}

type Samples = { s: number; p: Vec }[];

function compare(a: Samples, b: Samples) {
  let a0 = Infinity;
  let a1 = -Infinity;
  let b0 = Infinity;
  let b1 = -Infinity;
  let least = Infinity;
  let closest: Vec = a[0]!.p;
  for (const p of a) {
    for (const q of b) {
      const dx = p.p.x - q.p.x;
      const dy = p.p.y - q.p.y;
      if (Math.abs(dx) > CLEARANCE || Math.abs(dy) > CLEARANCE) continue;
      const d = dx * dx + dy * dy;
      if (d > CLEARANCE * CLEARANCE) continue;
      a0 = Math.min(a0, p.s);
      a1 = Math.max(a1, p.s);
      b0 = Math.min(b0, q.s);
      b1 = Math.max(b1, q.s);
      if (d < least) {
        least = d;
        closest = { x: (p.p.x + q.p.x) / 2, y: (p.p.y + q.p.y) / 2 };
      }
    }
  }
  if (least === Infinity) return undefined;
  return { a0, a1, b0, b1, closest, crossing: crossingPoint(a, b) };
}

/** Where two lines actually cross, if they do. */
function crossingPoint(a: Samples, b: Samples): Vec | undefined {
  for (let i = 1; i < a.length; i++) {
    const p = a[i - 1]!.p;
    const r = sub(a[i]!.p, p);
    for (let j = 1; j < b.length; j++) {
      const q = b[j - 1]!.p;
      if (distance(p, q) > 3 * SPACING) continue;
      const s = sub(b[j]!.p, q);
      const den = cross(r, s);
      if (Math.abs(den) < 1e-9) continue;
      const t = cross(sub(q, p), s) / den;
      const u = cross(sub(q, p), r) / den;
      if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return { x: p.x + r.x * t, y: p.y + r.y * t };
    }
  }
  return undefined;
}

/** How far two paths from the same start stay too close to pass each other. */
function sharedStretch(a: Samples, b: Samples): number {
  let end = 0;
  for (const p of a) {
    for (const q of b) if (distance(p.p, q.p) <= CLEARANCE) end = Math.max(end, p.s, q.s);
  }
  return end;
}
