import { roundBends } from './path';
import type { Phase } from './signals';
import { along, bearingOf, cross, distance, dot, fromBearing, normalizeDegrees, sub, turnBetween, vec, type Vec } from './vec';

/** What a level file says about its roads and traffic. See docs/road-model.md. */
export interface Layout {
  id: string;
  name: string;
  seed: number;
  nodes: Map<string, Vec>;
  roads: RoadSpec[];
  /** For each junction, the roads that must stop there. */
  stops: Map<string, Set<string>>;
  /** For each junction with traffic lights, their phases in order. */
  lights: Map<string, Phase[]>;
  traffic: Demand[];
}

export interface RoadSpec {
  id: string;
  name: string;
  from: string;
  to: string;
  /** From `from` to `to`, including both ends. */
  line: Vec[];
  /** Meters per second. */
  speed: number;
  /** Lanes from `from` to `to`, listed from the center line outward. */
  forward: LaneSpec[];
  /** Lanes from `to` to `from`, listed from the center line outward. */
  backward: LaneSpec[];
}

export interface LaneSpec {
  /** Roads this lane may continue onto. Undefined means the default for its position. */
  exits?: string[];
}

export interface Demand {
  from: string;
  to: string;
  perHour: number;
}

export const MIN_ANGLE = 20;
export const MIN_GREEN = 10;
export const MAX_GREEN = 90;
export const MAX_PHASES = 6;
const FEET = 0.3048;
const MPH = 0.44704;
const MAX_LANES = 4;
const SHARPEST_BEND = 120;
const BEND_RADIUS = 20;
/** Room needed inside a bend, on top of the width of the lanes. */
const BEND_ROOM = 5;
const WIDEST_LANE = 3.5;

/** Lists everything wrong with a level file at once, in plain words. */
export class LayoutError extends Error {
  constructor(
    readonly layoutName: string,
    readonly problems: string[],
  ) {
    super(`"${layoutName}" has ${problems.length} problem${problems.length === 1 ? '' : 's'}:\n- ${problems.join('\n- ')}`);
    this.name = 'LayoutError';
  }
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

export function parseLayout(data: unknown): Layout {
  const problems: string[] = [];
  const fail = (message: string): void => void problems.push(message);
  if (!isObject(data)) throw new LayoutError('Level file', ['The file must contain one { } object.']);

  const label = typeof data.name === 'string' && data.name ? data.name : typeof data.id === 'string' ? data.id : 'Level file';

  const text = (o: Json, key: string, where: string): string => {
    const v = o[key];
    if (typeof v === 'string' && v.trim()) return v;
    fail(`${where} needs "${key}", in quotes.`);
    return '';
  };
  const number = (o: Json, key: string, where: string, min: number, max: number): number => {
    const v = o[key];
    if (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max) return v;
    fail(`${where} needs "${key}" to be a number from ${min} to ${max}.`);
    return min;
  };
  const list = (o: Json, key: string): Json[] => {
    const v = o[key];
    if (!Array.isArray(v)) {
      fail(`The file needs a list called "${key}".`);
      return [];
    }
    return v.filter((item, i): item is Json => {
      if (isObject(item)) return true;
      fail(`Item ${i + 1} in "${key}" must be a { } object.`);
      return false;
    });
  };
  const knownKeys = (o: Json, where: string, keys: string[]): void => {
    for (const k of Object.keys(o)) if (!keys.includes(k)) fail(`${where} has "${k}", which is not a known setting. Check the spelling.`);
  };

  knownKeys(data, 'The file', ['id', 'name', 'seed', 'nodes', 'roads', 'stops', 'lights', 'traffic']);
  const id = text(data, 'id', 'The file');
  const name = text(data, 'name', 'The file');
  const seed = number(data, 'seed', 'The file', 0, 0xffffffff);
  if (!Number.isInteger(seed)) fail('"seed" must be a whole number.');

  // Nodes
  const nodes = new Map<string, Vec>();
  const seen = new Set<string>();
  let waiting = list(data, 'nodes').filter((n, i) => {
    const nodeId = text(n, 'id', `Node ${i + 1}`);
    if (!nodeId) return false;
    if (seen.has(nodeId)) {
      fail(`Two nodes are both called "${nodeId}".`);
      return false;
    }
    seen.add(nodeId);
    knownKeys(n, `Node "${nodeId}"`, ['id', 'xFt', 'yFt', 'from', 'bearing', 'distanceFt']);
    return true;
  });
  while (waiting.length > 0) {
    const later: Json[] = [];
    for (const n of waiting) {
      const where = `Node "${String(n.id)}"`;
      if (n.from !== undefined && (n.xFt !== undefined || n.yFt !== undefined)) {
        fail(`${where} has both "from" and "xFt"/"yFt". Use one way of placing it or the other.`);
      }
      if (n.from === undefined) {
        const x = number(n, 'xFt', where, -20000, 20000);
        const y = number(n, 'yFt', where, -20000, 20000);
        nodes.set(n.id as string, vec(x * FEET, y * FEET));
        continue;
      }
      const base = nodes.get(String(n.from));
      if (!base) {
        later.push(n);
        continue;
      }
      const bearing = number(n, 'bearing', where, 0, 360);
      const reach = number(n, 'distanceFt', where, 1, 20000);
      nodes.set(n.id as string, along(base, fromBearing(bearing), reach * FEET));
    }
    if (later.length === waiting.length) {
      for (const n of later) {
        fail(
          seen.has(String(n.from))
            ? `Node "${String(n.id)}" is placed from "${String(n.from)}", which cannot be placed itself.`
            : `Node "${String(n.id)}" is placed from "${String(n.from)}", which does not exist.`,
        );
      }
      break;
    }
    waiting = later;
  }

  // Roads
  const roads: RoadSpec[] = [];
  const roadIds = new Set<string>();
  const lanes = (road: Json, key: string, where: string): LaneSpec[] => {
    const v = road[key];
    if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MAX_LANES) return Array.from({ length: v }, () => ({}));
    if (Array.isArray(v) && v.length <= MAX_LANES && v.every(isObject)) {
      return v.map((lane, i) => {
        knownKeys(lane, `${where}, "${key}" lane ${i + 1},`, ['exits']);
        if (lane.exits === undefined) return {};
        if (Array.isArray(lane.exits) && lane.exits.length > 0 && lane.exits.every((e) => typeof e === 'string')) {
          return { exits: lane.exits as string[] };
        }
        fail(`${where}, "${key}" lane ${i + 1}: "exits" must be a list of road ids.`);
        return {};
      });
    }
    fail(`${where} needs "${key}" to be a whole number of lanes from 0 to ${MAX_LANES}, or a list of lanes.`);
    return [{}];
  };
  list(data, 'roads').forEach((r, i) => {
    const roadId = text(r, 'id', `Road ${i + 1}`);
    if (!roadId) return;
    const where = `Road "${roadId}"`;
    if (roadIds.has(roadId)) return fail(`Two roads are both called "${roadId}".`);
    roadIds.add(roadId);
    knownKeys(r, where, ['id', 'name', 'from', 'to', 'viaFt', 'speedMph', 'forward', 'backward']);
    const from = text(r, 'from', where);
    const to = text(r, 'to', where);
    const roadName = text(r, 'name', where);
    const speed = number(r, 'speedMph', where, 5, 80) * MPH;
    const forward = lanes(r, 'forward', where);
    const backward = lanes(r, 'backward', where);
    if (forward.length + backward.length === 0) fail(`${where} has no lanes.`);
    for (const end of [from, to]) if (end && !seen.has(end)) fail(`${where} joins "${end}", which is not a node.`);
    if (from && from === to) return fail(`${where} starts and ends at the same node.`);
    const via: Vec[] = [];
    if (r.viaFt !== undefined) {
      const ok = Array.isArray(r.viaFt) && r.viaFt.every((p) => Array.isArray(p) && p.length === 2 && p.every((c) => typeof c === 'number' && Number.isFinite(c)));
      if (ok) for (const [x, y] of r.viaFt as [number, number][]) via.push(vec(x * FEET, y * FEET));
      else fail(`${where}: "viaFt" must be a list of points like [[100, 50], [200, 80]].`);
    }
    const a = nodes.get(from);
    const b = nodes.get(to);
    if (!a || !b) return;
    const line = [a, ...via, b];
    if (line.some((p, k) => k > 0 && distance(p, line[k - 1]!) < 1)) return fail(`${where} has two points in the same place.`);
    for (let k = 1; k < line.length - 1; k++) {
      const turn = Math.abs(turnBetween(bearingOf(sub(line[k]!, line[k - 1]!)), bearingOf(sub(line[k + 1]!, line[k]!))));
      if (turn > SHARPEST_BEND) return fail(`${where} doubles back on itself, turning ${turn.toFixed(0)} degrees at one point. The most allowed is ${SHARPEST_BEND}.`);
    }
    const width = Math.max(forward.length, backward.length) * WIDEST_LANE;
    const rounded = roundBends(line, BEND_RADIUS + width);
    if (rounded.tightest < width + BEND_ROOM) return fail(`${where} has a bend too close to another bend or to its end. Move the points farther apart.`);
    roads.push({ id: roadId, name: roadName, from, to, line: rounded.line, speed, forward, backward });
  });
  roads.forEach((a, i) => {
    for (const b of roads.slice(i + 1)) {
      const shared = [a.from, a.to].filter((n) => n === b.from || n === b.to).map((n) => nodes.get(n)!);
      if (crossAway(a.line, b.line, shared)) fail(`Roads "${a.id}" and "${b.id}" cross where there is no junction. Add a node there, or move one of them.`);
    }
  });

  // Angles between roads at each node
  const degree = new Map<string, RoadSpec[]>();
  for (const r of roads) for (const end of [r.from, r.to]) degree.set(end, [...(degree.get(end) ?? []), r]);
  for (const nodeId of nodes.keys()) if (!degree.has(nodeId) && problems.length === 0) fail(`Node "${nodeId}" has no roads.`);
  for (const [nodeId, touching] of degree) {
    const legs = touching.map((r) => ({ road: r, bearing: legBearing(r, nodeId) })).sort((p, q) => p.bearing - q.bearing);
    if (legs.length < 2) continue;
    legs.forEach((leg, i) => {
      const next = legs[(i + 1) % legs.length]!;
      const angle = normalizeDegrees(next.bearing - leg.bearing);
      if (angle < MIN_ANGLE - 0.01) {
        const shown = (Math.floor(angle * 10) / 10).toFixed(1);
        fail(`At "${nodeId}", roads "${leg.road.id}" and "${next.road.id}" meet at ${shown} degrees. The least allowed is ${MIN_ANGLE}.`);
      }
    });
  }
  for (const r of roads) {
    for (const [end, laneList] of [[r.to, r.forward], [r.from, r.backward]] as const) {
      for (const exit of laneList.flatMap((l) => l.exits ?? [])) {
        if (exit === r.id || !degree.get(end)?.some((o) => o.id === exit)) {
          fail(`Road "${r.id}" has a lane that exits to "${exit}", but no other road by that name meets it at "${end}".`);
        }
      }
    }
  }

  // Stops
  const stops = new Map<string, Set<string>>();
  if (data.stops !== undefined) {
    list(data, 'stops').forEach((s, i) => {
      const at = text(s, 'at', `Stop entry ${i + 1}`);
      if (!at) return;
      const where = `The stop entry for "${at}"`;
      knownKeys(s, where, ['at', 'roads']);
      const here = degree.get(at) ?? [];
      if (here.length < 2) return fail(`${where} is not at a junction.`);
      if (stops.has(at)) return fail(`"${at}" has two stop entries.`);
      if (s.roads === 'all') return void stops.set(at, new Set(here.map((r) => r.id)));
      if (!Array.isArray(s.roads)) return fail(`${where} needs "roads" to be "all" or a list of road ids.`);
      for (const r of s.roads) if (!here.some((h) => h.id === r)) fail(`${where} lists road "${String(r)}", which does not reach it.`);
      stops.set(at, new Set(s.roads.map(String)));
    });
  }

  // Lights
  const lights = new Map<string, Phase[]>();
  if (data.lights !== undefined) {
    list(data, 'lights').forEach((l, i) => {
      const at = text(l, 'at', `Lights entry ${i + 1}`);
      if (!at) return;
      const where = `The lights at "${at}"`;
      knownKeys(l, where, ['at', 'phases']);
      const here = degree.get(at) ?? [];
      if (here.length < 3) return fail(`${where} are not at a junction of three or more roads.`);
      if (lights.has(at)) return fail(`"${at}" has two lights entries.`);
      if ((stops.get(at)?.size ?? 0) > 0) return fail(`"${at}" has both lights and stop signs. Use one or the other.`);
      if (!Array.isArray(l.phases) || l.phases.length < 2 || l.phases.length > MAX_PHASES || !l.phases.every(isObject)) {
        return fail(`${where} need a list of 2 to ${MAX_PHASES} "phases".`);
      }
      const phases = l.phases.map((p, k): Phase => {
        const phase = `${where}, phase ${k + 1},`;
        knownKeys(p, phase, ['seconds', 'go']);
        const seconds = number(p, 'seconds', phase, MIN_GREEN, MAX_GREEN);
        if (!Array.isArray(p.go)) {
          fail(`${phase} needs "go" to be a list like ["road-a>road-b"].`);
          return { seconds, go: [] };
        }
        for (const m of p.go) {
          const [from, to, ...rest] = String(m).split('>');
          const known = (id: string | undefined): boolean => here.some((r) => r.id === id);
          if (rest.length > 0 || from === to || !known(from) || !known(to)) fail(`${phase} lists "${String(m)}", which is not a way across this junction.`);
        }
        return { seconds, go: p.go.map(String) };
      });
      lights.set(at, phases);
    });
  }

  // Traffic
  const traffic: Demand[] = [];
  const pairs = new Set<string>();
  list(data, 'traffic').forEach((t, i) => {
    const from = text(t, 'from', `Traffic entry ${i + 1}`);
    const to = text(t, 'to', `Traffic entry ${i + 1}`);
    if (!from || !to) return;
    const where = `Traffic from "${from}" to "${to}"`;
    knownKeys(t, where, ['from', 'to', 'perHour']);
    for (const end of [from, to]) {
      if (!seen.has(end)) fail(`${where}: "${end}" is not a node.`);
      else if ((degree.get(end)?.length ?? 0) > 1) fail(`${where}: "${end}" is a junction. Traffic must start and finish at the edge of the map.`);
    }
    if (from === to) return fail(`${where} goes nowhere.`);
    const pair = JSON.stringify([from, to]);
    if (pairs.has(pair)) return fail(`${where} is listed twice.`);
    pairs.add(pair);
    traffic.push({ from, to, perHour: number(t, 'perHour', where, 0, 3000) });
  });

  if (problems.length > 0) throw new LayoutError(label, problems);
  return { id, name, seed, nodes, roads, stops, lights, traffic };
}

/** The direction a road leaves a node in. */
export function legBearing(road: RoadSpec, node: string): number {
  const line = road.from === node ? road.line : [...road.line].reverse();
  return bearingOf(sub(line[1]!, line[0]!));
}

/** Do two lines cross anywhere other than at the nodes they share? */
function crossAway(a: readonly Vec[], b: readonly Vec[], shared: readonly Vec[]): boolean {
  for (let i = 1; i < a.length; i++) {
    const p = a[i - 1]!;
    const r = sub(a[i]!, p);
    for (let j = 1; j < b.length; j++) {
      const q = b[j - 1]!;
      const s = sub(b[j]!, q);
      const den = cross(r, s);
      const gap = sub(q, p);
      if (Math.abs(den) < 1e-6 * Math.sqrt(dot(r, r) * dot(s, s))) continue;
      const t = cross(gap, s) / den;
      const u = cross(gap, r) / den;
      if (t < 0 || t > 1 || u < 0 || u > 1) continue;
      const at = along(p, r, t);
      if (shared.every((n) => distance(n, at) > 1)) return true;
    }
  }
  return false;
}
