import type { Connector, Junction, Leg } from './network';
import { canShare, goesStraight, movementOf } from './signals';

/** One way out from a road: everyone going from there to one other road. */
export interface Turn {
  /** As in `movementId`. */
  id: string;
  from: Leg;
  to: string;
  /** Degrees turned. Negative is to the left. */
  angle: number;
}

export const isLeft = (c: { turn: number }): boolean => c.turn < 0 && !goesStraight(c as Connector);

/** Every way out from a road, from the far left turn to the far right. */
export function turnsFrom(leg: Leg, junction: Junction): Turn[] {
  const turns = new Map<string, Turn>();
  for (const c of junction.connectors) {
    if (leg.arriving.includes(c.from)) turns.set(c.to.road.id, { id: movementOf(c), from: leg, to: c.to.road.id, angle: c.turn });
  }
  return [...turns.values()].sort((a, b) => a.angle - b.angle);
}

export const allTurns = (junction: Junction): Turn[] => junction.legs.flatMap((leg) => turnsFrom(leg, junction));

/** Straight on goes before a right turn, and a right turn before a left. */
const rank = (c: Connector): number => (goesStraight(c) ? 0 : c.turn > 0 ? 1 : 2);

const pathsOf = (junction: Junction, ids: readonly string[]): Connector[] => junction.connectors.filter((c) => ids.includes(movementOf(c)));

/** The movements in `go` that this one cannot share a green with. */
export function wouldHit(junction: Junction, id: string, go: readonly string[]): string[] {
  const mine = pathsOf(junction, [id]);
  const others = pathsOf(junction, go.filter((m) => m !== id));
  return [...new Set(others.filter((o) => mine.some((c) => !canShare(junction, c, o))).map(movementOf))];
}

/** The movements in `go` that have to wait for a gap in others that are also going. */
export function givingWay(junction: Junction, go: readonly string[]): Set<string> {
  const going = pathsOf(junction, go);
  return new Set(going.filter((c) => going.some((o) => o.from.road !== c.from.road && c.conflicts.has(o) && rank(o) < rank(c))).map(movementOf));
}
