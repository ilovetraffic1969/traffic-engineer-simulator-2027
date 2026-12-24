import { MAX_PHASES } from '../road/layout';
import type { Junction } from '../road/network';
import { clashes, defaultPhases, goesStraight, movementOf, type Phase } from '../road/signals';
import { allTurns, isLeft, turnsFrom, type Turn } from '../road/turns';

/** A ready-made way to share out the greens, for the player to start from. */
export interface LightPlan {
  title: string;
  /** How it works, and when it is a good idea. */
  about: string;
  phases: Phase[];
}

const LEFTS_SECONDS = 10;
const ALONE_SECONDS = 20;

/** The plans that make sense at this junction. The simplest comes first. */
export function lightPlans(junction: Junction, seconds: number): LightPlan[] {
  const together = defaultPhases(junction, seconds);
  const alone = junction.legs.map((leg) => ({ seconds: ALONE_SECONDS, go: turnsFrom(leg, junction).map((t) => t.id) })).filter((p) => p.go.length > 0);
  const oneAtATime = { title: 'One road at a time', about: 'Nobody ever crosses anybody. Very safe, but everyone waits for everyone else, so it only suits quiet junctions.', phases: alone };
  // Where no roads face each other, taking turns is the only simple plan.
  if (together.length === alone.length) return [{ ...oneAtATime, phases: together }];

  const plans: LightPlan[] = [
    { title: 'Facing roads together', about: 'The simple one. Left turns wait for a gap in the traffic coming at them.', phases: together },
  ];

  // Give the left turns from facing roads a head start, where there are any.
  const lefts = new Set(junction.connectors.filter(isLeft).map(movementOf));
  const roadCount = (p: Phase): number => new Set(p.go.map((m) => m.split('>')[0])).size;
  const main = together.filter((p) => roadCount(p) > 1).sort((a, b) => lanesIn(junction, b) - lanesIn(junction, a))[0];
  const first = main?.go.filter((m) => lefts.has(m)) ?? [];
  if (main && first.length > 0 && clashes(junction, first).length === 0) {
    plans.push({
      title: 'Left turns first',
      about: 'The bigger road gets a short green just for its left turns. Good when cars waiting to turn left hold up everyone behind them. It takes time away from the others.',
      phases: together.flatMap((p) => (p === main ? [{ seconds: LEFTS_SECONDS, go: [...first] }, p] : [p])),
    });
  }

  plans.push(oneAtATime);
  return plans.filter((p) => p.phases.length <= MAX_PHASES).map((p) => ({ ...p, phases: structuredClone(p.phases) }));
}

const lanesIn = (junction: Junction, phase: Phase): number =>
  new Set(junction.connectors.filter((c) => phase.go.includes(movementOf(c))).map((c) => c.from)).size;

/** Names some roads. Both halves of one share its name, but one half alone needs its side added. */
export function roadsIn(junction: Junction, ids: readonly string[], name: (roadId: string) => string): string[] {
  const whole = (n: string): boolean => junction.legs.every((l) => l.road.name !== n || ids.includes(l.road.id));
  return [...new Set(junction.legs.filter((l) => ids.includes(l.road.id)).map((l) => (whole(l.road.name) ? l.road.name : name(l.road.id))))];
}

/**
 * What to call a green: the roads it is for, and what is special about it.
 * `name` tells apart two roads that share a name.
 */
export function phaseName(junction: Junction, go: readonly string[], name: (roadId: string) => string): string {
  if (go.length === 0) return 'Nobody yet';
  const byRoad = junction.legs
    .map((leg) => ({ turns: turnsFrom(leg, junction), leg }))
    .map((r) => ({ ...r, on: r.turns.filter((t) => go.includes(t.id)) }))
    .filter((r) => r.on.length > 0);
  // Roads that only have a stray turn or two are not what this green is for.
  const most = Math.max(...byRoad.map((r) => r.on.length / r.turns.length));
  const main = byRoad.filter((r) => r.on.length / r.turns.length >= most * 0.6);
  const names = roadsIn(junction, main.map((r) => r.leg.road.id), name);
  const lefts = new Set(junction.connectors.filter(isLeft).map(movementOf));
  const on = main.flatMap((r) => r.on);
  const all = main.flatMap((r) => r.turns);
  const left = (t: Turn): boolean => lefts.has(t.id);
  const right = (t: Turn): boolean => t.angle > 0 && !goesStraight({ turn: t.angle });
  const only = on.every(left) ? ', left turns' : on.every(right) && !all.every(right) ? ', right turns' : !on.some(left) && all.some(left) ? ', no left turns' : '';
  return names.slice(0, 2).join(' and ') + (names.length > 2 ? ' and more' : '') + only;
}

/** How many cars are waiting to make each turn. */
export function waitingByTurn(junction: Junction, waiting: Iterable<string>): Map<string, number> {
  const counts = new Map(allTurns(junction).map((t) => [t.id, 0]));
  for (const id of waiting) if (counts.has(id)) counts.set(id, counts.get(id)! + 1);
  return counts;
}
