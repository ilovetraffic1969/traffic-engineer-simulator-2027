import type { Connector, Junction } from './network';

/** Turns gentler than this, in degrees, count as going straight on. */
export const STRAIGHT_ON = 35;
export const YELLOW_SECONDS = 3;
export const ALL_RED_SECONDS = 1;
/** Seconds between one phase's green and the next. */
export const CHANGE_SECONDS = YELLOW_SECONDS + ALL_RED_SECONDS;

/** One turn at green: who may go, and for how long. */
export interface Phase {
  seconds: number;
  /** Movements that have a green light, written as in `movementId`. */
  go: string[];
}

export type Light = 'green' | 'yellow' | 'red';

/** A movement is everyone going from one road to another, in whatever lane. */
export const movementId = (fromRoad: string, toRoad: string): string => `${fromRoad}>${toRoad}`;
export const movementOf = (c: Connector): string => movementId(c.from.road.id, c.to.road.id);

export const goesStraight = (c: Connector): boolean => Math.abs(c.turn) <= STRAIGHT_ON;

/** Do these two roads face each other across the junction? */
function face(junction: Junction, roadA: string, roadB: string): boolean {
  const bearing = (id: string): number => junction.legs.find((l) => l.road.id === id)!.bearing;
  const between = Math.abs(bearing(roadA) - bearing(roadB)) % 360;
  return Math.abs(between - 180) <= STRAIGHT_ON;
}

/**
 * Can these two share a green? Paths that do not conflict always can. Otherwise
 * one has to give way, which works in two cases: a car turning across traffic
 * from the facing road, and a right turn joining the lane behind other cars.
 */
export function canShare(junction: Junction, a: Connector, b: Connector): boolean {
  const conflict = a.conflicts.get(b);
  if (!conflict || a.from.road === b.from.road) return true;
  if (goesStraight(a) && goesStraight(b)) return false;
  if (face(junction, a.from.road.id, b.from.road.id)) return true;
  return conflict.kind === 'merge' && (a.turn > STRAIGHT_ON || b.turn > STRAIGHT_ON);
}

export class SignalPlan {
  readonly cycle: number;
  private readonly greens: Set<string>[];

  constructor(readonly phases: readonly Phase[]) {
    this.cycle = phases.reduce((n, p) => n + p.seconds + CHANGE_SECONDS, 0);
    this.greens = phases.map((p) => new Set(p.go));
  }

  /** Which phase it is, and how long since it began. */
  at(seconds: number): { phase: number; since: number } {
    let t = seconds % this.cycle;
    for (let i = 0; i < this.phases.length; i++) {
      const span = this.phases[i]!.seconds + CHANGE_SECONDS;
      if (t < span) return { phase: i, since: t };
      t -= span;
    }
    return { phase: 0, since: 0 };
  }

  light(movement: string, seconds: number): Light {
    const { phase, since } = this.at(seconds);
    if (!this.greens[phase]!.has(movement)) return 'red';
    const over = since - this.phases[phase]!.seconds;
    // Stay green through the change if the next phase lets this movement go too.
    if (over < 0 || this.greens[(phase + 1) % this.phases.length]!.has(movement)) return 'green';
    return over < YELLOW_SECONDS ? 'yellow' : 'red';
  }

  /** Is this the short all-red that follows this movement's own yellow? */
  justEnded(movement: string, seconds: number): boolean {
    const { phase, since } = this.at(seconds);
    return this.greens[phase]!.has(movement) && since >= this.phases[phase]!.seconds + YELLOW_SECONDS;
  }
}

/** Movements in this set that cannot safely be green together. */
export function clashes(junction: Junction, go: readonly string[]): [Connector, Connector][] {
  const on = new Set(go);
  const connectors = junction.connectors.filter((c) => on.has(movementOf(c)));
  const found: [Connector, Connector][] = [];
  connectors.forEach((a, i) => {
    for (const b of connectors.slice(i + 1)) if (!canShare(junction, a, b)) found.push([a, b]);
  });
  return found;
}

/** Every movement that never gets a green. */
export function neverGreen(junction: Junction, phases: readonly Phase[]): string[] {
  const served = new Set(phases.flatMap((p) => p.go));
  return [...new Set(junction.connectors.map(movementOf))].filter((m) => !served.has(m));
}

/**
 * A simple starting plan: roads that face each other go together, every other
 * road goes alone, and every phase gets the same time.
 */
export function defaultPhases(junction: Junction, seconds: number): Phase[] {
  const groups: { roads: string[]; go: string[] }[] = [];
  for (const leg of junction.legs) {
    const go = [...new Set(leg.arriving.flatMap((lane) => lane.exits.map(movementOf)))];
    if (go.length === 0) continue;
    const { id } = leg.road;
    const partner = groups.find((g) => g.roads.every((r) => face(junction, r, id)) && clashes(junction, [...g.go, ...go]).length === 0);
    if (partner) {
      partner.roads.push(id);
      partner.go.push(...go);
    } else groups.push({ roads: [id], go });
  }
  return groups.map(({ go }) => ({ seconds, go }));
}
