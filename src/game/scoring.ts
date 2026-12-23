import { Simulation, STEP_SECONDS, type Stats } from '../sim/simulation';
import { applyDesign, costOf, type Design } from './design';
import type { Level } from './level';

/** Extra seconds counted for each car that never got onto the map. */
const SHUT_OUT_PENALTY = 60;

export interface Result {
  gridlock: boolean;
  /** Average seconds lost per car, with the penalty for cars shut out. */
  delay: number;
  /** The road with the longest average delay. */
  worst: { road: string; delay: number };
  nearMisses: number;
  cost: number;
  met: { delay: boolean; roadDelay: boolean; budget: boolean; nearMisses: boolean; great: boolean };
  stars: 0 | 1 | 2 | 3;
  hint: string;
}

/** The flow score. Lower is better. */
export function flowDelay(stats: Stats): number {
  const cars = stats.finished + stats.driving + stats.waitingToEnter;
  return cars === 0 ? 0 : stats.averageDelay + (stats.waitingToEnter * SHUT_OUT_PENALTY) / cars;
}

export function score(level: Level, design: Design, sim: Simulation, roadName: (id: string) => string): Result {
  const { goals, budget, hints } = level;
  const stats = sim.stats;
  // Judge the same rounded numbers the player sees, so results never look wrong.
  const delay = Math.round(flowDelay(stats));
  const each = [...stats.roads].map(([road, t]) => ({ road, lost: t.delay, delay: Math.round(t.delay / t.cars) }));
  const worst = each.reduce((a, b) => (b.delay > a.delay ? b : a), { road: '', lost: 0, delay: 0 });
  const busiest = each.reduce((a, b) => (b.lost > a.lost ? b : a), worst);
  const cost = costOf(level, design);
  const gridlock = sim.status === 'gridlock';
  const met = {
    delay: !gridlock && delay <= goals.delay,
    roadDelay: !gridlock && worst.delay <= goals.roadDelay,
    budget: cost <= budget,
    nearMisses: stats.nearMisses <= goals.nearMisses,
    great: (goals.great.delay !== undefined && delay <= goals.great.delay) || (goals.great.cost !== undefined && cost <= goals.great.cost),
  };
  const stars = !met.delay || !met.roadDelay || !met.budget ? 0 : !met.nearMisses ? 1 : !met.great ? 2 : 3;
  const hint = gridlock
    ? hints.gridlock
    : !met.budget
      ? hints.budget
      : !met.delay
        ? hints.delay
        : !met.roadDelay
          ? hints.roadDelay
          : !met.nearMisses
            ? hints.nearMisses
            : !met.great
              ? hints.great
              : hints.done;
  const about = met.delay ? worst.road : busiest.road;
  return {
    gridlock,
    delay,
    worst: { road: worst.road, delay: worst.delay },
    nearMisses: stats.nearMisses,
    cost,
    met,
    stars,
    hint: hint.replaceAll('{road}', about ? roadName(about) : 'One road'),
  };
}

export const stepsIn = (level: Level): number => Math.round(level.runSeconds / STEP_SECONDS);

/** Runs a whole level at once, with no screen. For tests and playtesting. */
export function playLevel(level: Level, design: Design): Result {
  const sim = new Simulation(applyDesign(level.layout, design));
  sim.advance(stepsIn(level));
  return score(level, design, sim, (id) => id);
}
