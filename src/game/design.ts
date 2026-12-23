import { MAX_GREEN, MAX_PHASES, MIN_GREEN, type Layout } from '../road/layout';
import { buildNetwork, type Junction, type Network } from '../road/network';
import { clashes, defaultPhases, LiveSignals, movementOf, neverGreen, type Phase } from '../road/signals';
import type { Costs, Level } from './level';

/** How each junction is controlled. This is what the player changes. */
export type Design = Record<string, Control>;

export type Control = { kind: 'stop-signs'; stops: string[] } | { kind: 'lights'; phases: Phase[] };

/** The junction as the level gives it to the player. */
export function startingDesign(layout: Layout): Design {
  const design: Design = {};
  const roads = new Map<string, number>();
  for (const r of layout.roads) for (const n of [r.from, r.to]) roads.set(n, (roads.get(n) ?? 0) + 1);
  for (const [node, count] of roads) {
    if (count < 3) continue;
    const phases = layout.lights.get(node);
    design[node] = phases ? { kind: 'lights', phases: structuredClone(phases) } : { kind: 'stop-signs', stops: [...(layout.stops.get(node) ?? [])].sort() };
  }
  return design;
}

/** The level's roads with the player's signs and lights on them. */
export function applyDesign(layout: Layout, design: Design): Network {
  const stops = new Map(layout.stops);
  const lights = new Map(layout.lights);
  for (const [node, control] of Object.entries(design)) {
    stops.delete(node);
    lights.delete(node);
    if (control.kind === 'lights') lights.set(node, control.phases);
    else stops.set(node, new Set(control.stops));
  }
  return buildNetwork({ ...layout, stops, lights });
}

/**
 * Changes the signs and lights of a network that has traffic on it. Unlike
 * `applyDesign`, it accepts lights that are not finished yet.
 */
export function applyLive(network: Network, design: Design, now: number): void {
  for (const junction of network.junctions) {
    const control = design[junction.id];
    if (!control) continue;
    const stops = control.kind === 'stop-signs' ? control.stops : [];
    for (const leg of junction.legs) leg.mustStop = stops.includes(leg.road.id);
    junction.lights = control.kind === 'lights' ? new LiveSignals(control.phases, now, junction.lights) : undefined;
  }
}

/** What it costs to turn the starting junction into this one. */
export function costOf(level: Level, design: Design): number {
  const start = startingDesign(level.layout);
  return Object.entries(design).reduce((sum, [node, control]) => sum + controlCost(level.costs, start[node], control), 0);
}

function controlCost(costs: Costs, before: Control | undefined, after: Control): number {
  const had = before?.kind === 'stop-signs' ? before.stops : [];
  if (after.kind === 'lights') {
    const extra = Math.max(0, after.phases.length - 2) * costs.extraPhase;
    if (before?.kind !== 'lights') return costs.lights + extra;
    return Math.max(0, extra - Math.max(0, before.phases.length - 2) * costs.extraPhase);
  }
  const added = after.stops.filter((s) => !had.includes(s)).length;
  const removed = had.filter((s) => !after.stops.includes(s)).length;
  return added * costs.addStopSign + removed * costs.removeStopSign;
}

/** Why a set of phases cannot be used yet, in plain words. Empty if it can. */
export function phaseProblems(junction: Junction, phases: readonly Phase[], name: (roadId: string) => string): string[] {
  const problems: string[] = [];
  phases.forEach((phase, i) => {
    const clash = clashes(junction, phase.go)[0];
    if (clash) problems.push(`Phase ${i + 1} sends ${name(clash[0].from.road.id)} and ${name(clash[1].from.road.id)} across each other.`);
    if (phase.go.length === 0) problems.push(`Phase ${i + 1} does not let anyone go.`);
  });
  const missing = new Set(neverGreen(junction, phases).map((m) => m.split('>')[0]!));
  for (const road of missing) {
    const all = junction.connectors.filter((c) => c.from.road.id === road).map(movementOf);
    const none = all.every((m) => !phases.some((p) => p.go.includes(m)));
    problems.push(none ? `${name(road)} never gets a green light.` : `Some turns from ${name(road)} never get a green light.`);
  }
  return problems;
}

/** Is a design saved earlier one this level can still open? It may be unfinished. */
export function isUsable(level: Level, design: unknown): design is Design {
  try {
    const start = startingDesign(level.layout);
    const given = design as Design;
    if (Object.keys(given).sort().join() !== Object.keys(start).sort().join()) return false;
    const roads = new Set(level.layout.roads.map((r) => r.id));
    for (const [node, c] of Object.entries(given)) {
      if (!level.tools.includes(c.kind) && c.kind !== start[node]!.kind) return false;
      if (c.kind === 'stop-signs' && !c.stops.every((s) => roads.has(s))) return false;
      if (c.kind === 'lights' && (c.phases.length === 0 || c.phases.length > MAX_PHASES || !c.phases.every(isPhase))) return false;
    }
    const ids = new Set(buildNetwork(level.layout).connectors.map(movementOf));
    if (!Object.values(given).every((c) => c.kind !== 'lights' || c.phases.every((p) => p.go.every((m) => ids.has(m))))) return false;
    return true;
  } catch {
    return false;
  }
}

const isPhase = (p: Phase): boolean => Number.isFinite(p.seconds) && p.seconds >= MIN_GREEN && p.seconds <= MAX_GREEN;

/** Seconds of green for each phase when lights are first put in. */
const FIRST_GREEN = 30;

/** Newly installed lights: every phase gets the same time, however busy it is. */
export const defaultLights = (junction: Junction): Extract<Control, { kind: 'lights' }> => ({ kind: 'lights', phases: defaultPhases(junction, FIRST_GREEN) });
