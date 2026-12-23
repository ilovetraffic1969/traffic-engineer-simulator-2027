import { findConflicts, type Conflict } from './conflicts';
import { clashes, movementOf, neverGreen, SignalPlan, STRAIGHT_ON } from './signals';
import { LayoutError, legBearing, type LaneSpec, type Layout, type RoadSpec } from './layout';
import { cornerArc, offsetLine, Path, trimLine, turnPath } from './path';
import { add, along, cross, distance, dot, fromBearing, normalizeDegrees, rightOf, scale, snap, turnBetween, type Vec } from './vec';

export const LANE_WIDTH = 3.5;
const CORNER_RADIUS = 3;
const MIN_SETBACK = 3;
/** Sideways grip: how hard cars are willing to corner, in m/s². */
const CORNERING = 2.5;
const MIN_ROAD_LENGTH = 12;

/** One direction of travel along a road. */
export interface Lane {
  kind: 'lane';
  id: string;
  index: number;
  road: RoadSpec;
  fromNode: string;
  toNode: string;
  path: Path;
  speed: number;
  /** Ways out of this lane, across the junction at its end. */
  exits: Connector[];
  /** Stretches where the road curves and cars slow down. */
  bends: Bend[];
}

export interface Bend {
  start: number;
  end: number;
  speed: number;
}

/** A path across a junction, from one lane to another. */
export interface Connector {
  kind: 'connector';
  id: string;
  index: number;
  junction: Junction;
  from: Lane;
  to: Lane;
  path: Path;
  speed: number;
  /** Degrees turned. Positive is clockwise, to the driver's right. */
  turn: number;
  conflicts: Map<Connector, Conflict>;
  /** For connectors that leave the same lane: how far they stay together. */
  shared: Map<Connector, number>;
}

export type Segment = Lane | Connector;

/** One road's end at a junction. */
export interface Leg {
  road: RoadSpec;
  /** Direction from the junction out along the road. */
  bearing: number;
  /** Distance from the junction's middle to the stop line. */
  setback: number;
  /** Lanes arriving at the junction, from the center line outward. */
  arriving: Lane[];
  /** Lanes leaving the junction, from the center line outward. */
  leaving: Lane[];
  mustStop: boolean;
}

export interface Junction {
  id: string;
  center: Vec;
  /** In clockwise order. */
  legs: Leg[];
  connectors: Connector[];
  /**
   * The curb line. Where a wide road meets a narrow one, the outer turning paths
   * can run a little outside it, so drawing also paves every connector.
   */
  outline: Vec[];
  lights: SignalPlan | undefined;
}

export interface Network {
  layout: Layout;
  lanes: Lane[];
  connectors: Connector[];
  junctions: Junction[];
}

interface Corner {
  /** How far out along each leg the rounded corner reaches. */
  first: number;
  second: number;
  points: Vec[];
}

export function buildNetwork(layout: Layout): Network {
  const problems: string[] = [];
  const touching = new Map<string, RoadSpec[]>();
  for (const r of layout.roads) for (const n of [r.from, r.to]) touching.set(n, [...(touching.get(n) ?? []), r]);

  // Junction shapes come first, because they decide where the lanes end.
  const junctions: Junction[] = [];
  const setbacks = new Map<string, number>();
  const key = (road: RoadSpec, node: string): string => JSON.stringify([road.id, node]);
  for (const [id, roads] of touching) {
    if (roads.length < 2) continue;
    const center = layout.nodes.get(id)!;
    const legs: Leg[] = roads
      .map((road) => ({
        road,
        bearing: legBearing(road, id),
        setback: MIN_SETBACK,
        arriving: [],
        leaving: [],
        mustStop: layout.stops.get(id)?.has(road.id) ?? false,
      }))
      .sort((a, b) => a.bearing - b.bearing);
    const corners = legs.map((leg, i) => {
      const next = legs[(i + 1) % legs.length]!;
      const corner = roundCorner(center, leg, next, id);
      leg.setback = Math.max(leg.setback, corner.first);
      next.setback = Math.max(next.setback, corner.second);
      return corner;
    });
    const outline = legs.flatMap((leg, i) => {
      const out = fromBearing(leg.bearing);
      const end = along(center, out, leg.setback);
      const right = rightOf(out);
      return [
        along(end, right, -LANE_WIDTH * lanesToward(leg.road, id).length),
        along(end, right, LANE_WIDTH * lanesAway(leg.road, id).length),
        ...corners[i]!.points,
      ];
    });
    for (const leg of legs) {
      setbacks.set(key(leg.road, id), leg.setback);
      const line = leg.road.from === id ? leg.road.line : [...leg.road.line].reverse();
      if (line.length > 2 && distance(line[0]!, line[1]!) < leg.setback) {
        problems.push(`Road "${leg.road.id}" bends too close to "${id}". The first bend must be at least ${feet(leg.setback)} feet away.`);
      }
    }
    junctions.push({ id, center, legs, connectors: [], outline, lights: undefined });
  }

  for (const road of layout.roads) {
    const needed = (setbacks.get(key(road, road.from)) ?? 0) + (setbacks.get(key(road, road.to)) ?? 0) + MIN_ROAD_LENGTH;
    const total = road.line.reduce((sum, p, i) => (i === 0 ? 0 : sum + distance(road.line[i - 1]!, p)), 0);
    if (total < needed) problems.push(`Road "${road.id}" is ${feet(total)} feet long, but its junctions need it to be at least ${feet(needed)}.`);
  }
  if (problems.length > 0) throw new LayoutError(layout.name, problems);

  const lanes: Lane[] = [];
  for (const road of layout.roads) {
    const line = trimLine(road.line, setbacks.get(key(road, road.from)) ?? 0, setbacks.get(key(road, road.to)) ?? 0);
    const make = (specs: LaneSpec[], points: Vec[], fromNode: string, toNode: string, tag: string): void => {
      specs.forEach((_, i) => {
        const path = new Path(offsetLine(points, LANE_WIDTH * (i + 0.5)));
        const lane: Lane = {
          kind: 'lane',
          id: `${road.id}/${tag}${i}`,
          index: lanes.length,
          road,
          fromNode,
          toNode,
          path,
          speed: road.speed,
          exits: [],
          bends: findBends(path, road.speed),
        };
        lanes.push(lane);
        legAt(junctions, fromNode, road)?.leaving.push(lane);
        legAt(junctions, toNode, road)?.arriving.push(lane);
      });
    };
    make(road.forward, line, road.from, road.to, 'f');
    make(road.backward, [...line].reverse(), road.to, road.from, 'b');
  }

  const connectors: Connector[] = [];
  for (const junction of junctions) {
    connectLanes(junction, connectors);
    findConflicts(junction.connectors);
    const phases = layout.lights.get(junction.id);
    if (!phases) continue;
    phases.forEach((phase, i) => {
      const clash = clashes(junction, phase.go)[0];
      if (clash) problems.push(`At "${junction.id}", light phase ${i + 1} sends "${movementOf(clash[0])}" straight across "${movementOf(clash[1])}".`);
    });
    for (const m of neverGreen(junction, phases)) problems.push(`At "${junction.id}", "${m}" never gets a green light.`);
    junction.lights = new SignalPlan(phases);
  }
  if (problems.length > 0) throw new LayoutError(layout.name, problems);
  return { layout, lanes, connectors, junctions };
}

function findBends(path: Path, limit: number): Bend[] {
  const bends: Bend[] = [];
  for (let s = 0; s <= path.length; s++) {
    const speed = snap(Math.sqrt(CORNERING * path.radiusAt(s)));
    if (speed >= limit) continue;
    const last = bends[bends.length - 1];
    if (last && s - last.end <= 1) {
      last.end = s;
      last.speed = Math.min(last.speed, speed);
    } else bends.push({ start: s, end: s, speed });
  }
  return bends;
}

const feet = (meters: number): number => Math.ceil(meters / 0.3048);
const lanesToward = (road: RoadSpec, node: string): LaneSpec[] => (road.to === node ? road.forward : road.backward);
const lanesAway = (road: RoadSpec, node: string): LaneSpec[] => (road.to === node ? road.backward : road.forward);
const legAt = (junctions: Junction[], node: string, road: RoadSpec): Leg | undefined =>
  junctions.find((j) => j.id === node)?.legs.find((l) => l.road === road);

/** The curb between a leg and the next one clockwise. */
function roundCorner(center: Vec, leg: Leg, next: Leg, node: string): Corner {
  const degrees = normalizeDegrees(next.bearing - leg.bearing);
  const t = (degrees * Math.PI) / 180;
  const widthA = LANE_WIDTH * lanesAway(leg.road, node).length;
  const widthB = LANE_WIDTH * lanesToward(next.road, node).length;
  const outA = fromBearing(leg.bearing);
  const outB = fromBearing(next.bearing);
  // How far out along each leg the two curbs meet. Negative is past the middle.
  const meetA = (widthB + widthA * Math.cos(t)) / Math.sin(t);
  const meetB = (widthA + widthB * Math.cos(t)) / Math.sin(t);
  if (degrees >= 165) {
    // Nearly straight, or the open side of a bend: follow both curbs to the middle.
    const besideA = along(center, rightOf(outA), widthA);
    const besideB = along(center, rightOf(outB), -widthB);
    const close = Math.abs(meetA) < 2 * Math.max(widthA, widthB) && degrees > 185;
    return { first: 0, second: 0, points: close ? [besideA, along(besideA, outA, meetA), besideB] : [besideA, besideB] };
  }
  const tangent = CORNER_RADIUS / Math.tan(t / 2);
  const start = add(along(center, outA, meetA + tangent), scale(rightOf(outA), widthA));
  const end = add(along(center, outB, meetB + tangent), scale(rightOf(outB), -widthB));
  const arc = cornerArc(start, scale(outA, -1), end, outB);
  return { first: meetA + tangent, second: meetB + tangent, points: [...arc] };
}

function connectLanes(junction: Junction, all: Connector[]): void {
  const n = junction.legs.length;
  junction.legs.forEach((leg, i) => {
    // From the driver's far left around to the far right.
    const ways = Array.from({ length: n - 1 }, (_, k) => junction.legs[(i + 1 + k) % n]!)
      .filter((way) => way.leaving.length > 0)
      .map((way) => ({ way, turn: turnBetween(normalizeDegrees(leg.bearing + 180), way.bearing) }));
    const specs = lanesToward(leg.road, junction.id);
    const allowed = shareExits(ways.map((w) => w.turn), leg.arriving.length);
    leg.arriving.forEach((from, k) => {
      const chosen = specs[k]?.exits;
      ways.forEach(({ way, turn }, w) => {
        if (chosen ? !chosen.includes(way.road.id) : !allowed[k]!.has(w)) return;
        const last = way.leaving.length - 1;
        const fromRight = leg.arriving.length - 1 - k;
        const target = turn > STRAIGHT_ON ? last - fromRight : k;
        const to = way.leaving[Math.min(last, Math.max(0, target))]!;
        const start = from.path;
        const path = turnPath(start.at(start.length), start.directionAt(start.length), to.path.at(0), to.path.directionAt(0), (p) =>
          onPavement(junction.outline, p),
        );
        const connector: Connector = {
          kind: 'connector',
          id: `${from.id}>${to.id}`,
          index: all.length,
          junction,
          from,
          to,
          path,
          speed: snap(Math.min(from.speed, to.speed, Math.sqrt(CORNERING * path.minRadius()))),
          turn,
          conflicts: new Map(),
          shared: new Map(),
        };
        all.push(connector);
        junction.connectors.push(connector);
        from.exits.push(connector);
      });
    });
  });
}

/** Does a car following this path keep both its sides on the pavement? */
function onPavement(outline: readonly Vec[], path: Path): boolean {
  return path.sample(1).every(({ s, p }) => {
    const right = rightOf(path.directionAt(s));
    return [-HALF_CAR, HALF_CAR].every((side) => insideOutline(outline, along(p, right, side), 0.05));
  });
}

const HALF_CAR = 1;

/**
 * Which ways out each lane may use when the level does not say. Ways are listed
 * from far left to far right. The straightest is open to every lane, the ones
 * to its left to the left lane, and the ones to its right to the right lane.
 */
export function shareExits(turns: number[], lanes: number): Set<number>[] {
  const result = Array.from({ length: lanes }, () => new Set<number>());
  if (lanes === 0 || turns.length === 0) return result;
  let straight = -1;
  turns.forEach((t, i) => {
    if (Math.abs(t) <= STRAIGHT_ON && (straight < 0 || Math.abs(t) < Math.abs(turns[straight]!))) straight = i;
  });
  turns.forEach((t, i) => {
    if (i === straight) result.forEach((lane) => lane.add(i));
    else if (straight >= 0 ? i < straight : t < 0) result[0]!.add(i);
    else result[lanes - 1]!.add(i);
  });
  result.forEach((lane, k) => {
    if (lane.size === 0) lane.add(k === 0 ? 0 : turns.length - 1);
  });
  return result;
}

/** True if `p` is inside the shape, or within `slack` of its border. */
export function insideOutline(outline: readonly Vec[], p: Vec, slack = 0): boolean {
  let inside = false;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i]!;
    const b = outline[(i + 1) % outline.length]!;
    const ab = { x: b.x - a.x, y: b.y - a.y };
    const ap = { x: p.x - a.x, y: p.y - a.y };
    const size = dot(ab, ab);
    if (size > 0) {
      const t = Math.min(1, Math.max(0, dot(ap, ab) / size));
      if (distance(p, along(a, ab, t)) <= slack) return true;
    }
    if (a.y > p.y !== b.y > p.y && cross(ab, ap) * Math.sign(ab.y) < 0) inside = !inside;
  }
  return inside;
}
