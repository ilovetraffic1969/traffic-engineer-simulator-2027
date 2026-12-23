import type { Lane, Network, Segment } from './network';

/** A whole trip: lane, connector, lane, and so on. */
export interface Route {
  segments: Segment[];
  /** Distance from the start of the trip to the start of each segment. */
  starts: number[];
  length: number;
  /** Seconds the trip takes on empty roads, without stopping. */
  freeTime: number;
}

/** Seconds to drive a segment on an empty road. */
function cost(s: Segment): number {
  let seconds = s.path.length / s.speed;
  if (s.kind === 'lane') for (const b of s.bends) seconds += (b.end - b.start) * (1 / b.speed - 1 / s.speed);
  return seconds;
}

/**
 * The quickest trip from each lane that leaves `from` and can reach `to`.
 * Cars do not change lanes, so the starting lane decides which turns are open.
 */
export function findRoutes(network: Network, from: string, to: string): Route[] {
  // Work backward from the destination, so one search serves every lane.
  const best = new Map<Lane, number>();
  const next = new Map<Lane, Segment[]>();
  const open = new Set<Lane>();
  for (const lane of network.lanes) {
    if (lane.toNode === to) {
      best.set(lane, cost(lane));
      next.set(lane, [lane]);
      open.add(lane);
    }
  }
  const into = new Map<Lane, { lane: Lane; via: Segment }[]>();
  for (const c of network.connectors) into.set(c.to, [...(into.get(c.to) ?? []), { lane: c.from, via: c }]);
  while (open.size > 0) {
    let current: Lane | undefined;
    for (const lane of open) if (!current || best.get(lane)! < best.get(current)!) current = lane;
    open.delete(current!);
    for (const { lane, via } of into.get(current!) ?? []) {
      const total = best.get(current!)! + cost(via) + cost(lane);
      if (total < (best.get(lane) ?? Infinity) - 1e-9) {
        best.set(lane, total);
        next.set(lane, [lane, via, ...next.get(current!)!]);
        open.add(lane);
      }
    }
  }
  return network.lanes
    .filter((lane) => lane.fromNode === from && next.has(lane))
    .map((lane) => {
      const segments = next.get(lane)!;
      const starts: number[] = [];
      let length = 0;
      for (const s of segments) {
        starts.push(length);
        length += s.path.length;
      }
      return { segments, starts, length, freeTime: best.get(lane)! };
    });
}
