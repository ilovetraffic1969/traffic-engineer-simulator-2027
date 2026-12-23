import { describe, expect, test } from 'vitest';
import { layoutFiles } from '../src/layouts';
import { parseLayout } from '../src/road/layout';
import { buildNetwork } from '../src/road/network';
import { segmentOf } from '../src/sim/car';
import { Simulation } from '../src/sim/simulation';
import { findOverlap, networks, star } from './helpers';

const MINUTE = 60 * 30;
const starSim = (bearings: number[], options: Parameters<typeof star>[1] = {}): Simulation =>
  new Simulation(buildNetwork(parseLayout(star(bearings, options))));

/** Runs the traffic, failing if any two cars ever touch. */
function runSafely(sim: Simulation, minutes: number): void {
  for (let i = 0; i < minutes * MINUTE; i++) {
    sim.advance();
    if (i % 5 > 0) continue;
    const hit = findOverlap(sim.cars);
    if (hit) throw new Error(`Cars touch at ${sim.stats.seconds.toFixed(1)} s on ${hit.map((c) => segmentOf(c).id).join(' and ')}`);
  }
}

describe.each(networks)('$name', ({ build }) => {
  test.each([1, 4])('runs without cars touching or locking up, at %s times the traffic', (volume) => {
    const sim = new Simulation(build(), { volume });
    runSafely(sim, 6);
    expect(sim.status).toBe('running');
    expect(sim.stats.finished).toBeGreaterThan(25);
  });
});

describe('unusual junctions run safely when busy', () => {
  test.each<[string, number[], Parameters<typeof star>[1]]>([
    ['six roads squeezed into 100 degrees', [0, 20, 40, 60, 80, 100], { perHour: 60 }],
    ['three roads, two almost together', [0, 180, 200], { perHour: 200 }],
    ['five roads, two with priority', [0, 72, 144, 216, 288], { perHour: 60, stops: ['leg0-road', 'leg2-road', 'leg3-road'] }],
    ['six roads with mixed lanes and priority', [0, 90, 124, 180, 270, 305], { perHour: 90, lanes: [2, 1, 2, 2, 1, 2], stops: ['leg0-road', 'leg1-road', 'leg3-road', 'leg4-road'] }],
    ['four roads with no signs at all', [0, 90, 180, 270], { perHour: 120, stops: [] }],
    ['six roads with no signs at all', [0, 90, 124, 180, 270, 305], { perHour: 60, stops: [] }],
  ])('%s', (_, bearings, options) => {
    const sim = starSim(bearings, options);
    runSafely(sim, 6);
    expect(sim.status).toBe('running');
    expect(sim.stats.finished).toBeGreaterThan(60);
  });
});

test('on the six-way, every one of the 30 trips gets through', () => {
  const file = layoutFiles[0]!;
  const sim = new Simulation(buildNetwork(parseLayout(file.data)));
  const trips = new Set<string>();
  for (let i = 0; i < 20 * MINUTE; i++) {
    sim.advance();
    for (const c of sim.cars) {
      if (c.part === c.route.segments.length - 1) trips.add(c.route.segments.map((s) => s.id).join(' '));
    }
  }
  expect(trips.size).toBe(30);
});

test('cars with a stop sign come to a full stop before entering', () => {
  const sim = starSim([0, 72, 144, 216, 288], { perHour: 60, stops: ['leg0-road', 'leg1-road'] });
  const slowest = new Map<number, number>();
  const entered = new Set<number>();
  let checked = 0;
  for (let i = 0; i < 10 * MINUTE; i++) {
    sim.advance();
    for (const c of sim.cars) {
      const s = segmentOf(c);
      if (s.kind === 'lane' && c.part === 0) {
        const left = s.path.length - c.d;
        if (left < 3) slowest.set(c.id, Math.min(slowest.get(c.id) ?? Infinity, c.v));
      } else if (s.kind === 'connector' && !entered.has(c.id)) {
        entered.add(c.id);
        if (['leg0-road', 'leg1-road'].includes(s.from.road.id)) {
          expect(slowest.get(c.id)).toBeLessThan(0.25);
          checked++;
        }
      }
    }
  }
  expect(checked).toBeGreaterThan(30);
});

test('cars on a road without a stop sign do not stop when the way is clear', () => {
  const layout: any = star([0, 90, 180, 270], { stops: ['leg1-road', 'leg3-road'] });
  layout.traffic = [{ from: 'leg0', to: 'leg2', perHour: 200 }];
  const sim = new Simulation(buildNetwork(parseLayout(layout)));
  sim.advance(10 * MINUTE);
  expect(sim.stats.finished).toBeGreaterThan(20);
  expect(sim.stats.averageDelay).toBeLessThan(1);
});

test('at an all-way stop, conflicting cars go in the order they stopped', () => {
  const sim = starSim([0, 90, 180, 270], { perHour: 80 });
  const stopped = new Map<number, number>();
  const log: { id: number; at: number; stoppedAt: number }[] = [];
  let compared = 0;
  for (let i = 0; i < 10 * MINUTE; i++) {
    for (const c of sim.cars) if (c.stoppedAt !== undefined) stopped.set(c.id, c.stoppedAt);
    sim.advance();
    for (const crossing of sim.rules[0]!.crossings) {
      if (log.some((l) => l.id === crossing.car.id)) continue;
      // Anyone still waiting who stopped earlier must not be in conflict.
      for (const w of sim.cars) {
        const next = w.route.segments[w.part + 1];
        if (w.crossing || w.stoppedAt === undefined || next?.kind !== 'connector') continue;
        if (w.stoppedAt < stopped.get(crossing.car.id)! && next.conflicts.has(crossing.connector)) {
          throw new Error(`Car ${crossing.car.id} jumped ahead of car ${w.id}`);
        }
        compared++;
      }
      log.push({ id: crossing.car.id, at: sim.step, stoppedAt: stopped.get(crossing.car.id)! });
    }
  }
  expect(compared).toBeGreaterThan(20);
});

describe('nobody waits forever', () => {
  test.each(networks)('on $name, everyone at the front of a jam gets a turn', ({ build }) => {
    const sim = new Simulation(build(), { volume: 5 });
    let longest = 0;
    for (let i = 0; i < 15 * MINUTE; i++) {
      sim.advance();
      for (const c of sim.cars) if (c.askedAt !== undefined && !c.crossing) longest = Math.max(longest, (sim.step - c.askedAt) / 30);
    }
    expect(sim.status).toBe('running');
    expect(longest).toBeLessThan(100);
  });
});

test.each(networks)('on $name, cars rarely brake hard', ({ build }) => {
  const sim = new Simulation(build(), { volume: 2.5 });
  const hard = new Set<number>();
  for (let i = 0; i < 10 * MINUTE; i++) {
    sim.advance();
    for (const c of sim.cars) if (c.acceleration < -4.5 && c.v > 1) hard.add(c.id);
  }
  expect(sim.stats.finished).toBeGreaterThan(100);
  expect(hard.size / sim.stats.finished).toBeLessThan(0.03);
});

test.each([60, 90, 120])('cars slow down for a %s degree bend and stay in their lanes', (angle) => {
  const layout: any = star([0, 120, 240], { perHour: 150 });
  // Bend the first road partway along, and put its end where the bend leads.
  const r = ((angle - 0) * Math.PI) / 180;
  layout.nodes[1] = { id: 'leg0', xFt: Math.sin(r) * 300, yFt: -300 - Math.cos(r) * 300 };
  layout.roads[0].viaFt = [[0, -300]];
  const network = buildNetwork(parseLayout(layout));
  const sim = new Simulation(network);
  let quickest = 0;
  for (let i = 0; i < 6 * MINUTE; i++) {
    sim.advance();
    if (i % 5 === 0 && findOverlap(sim.cars)) throw new Error('Cars touch');
    for (const c of sim.cars) {
      const s = segmentOf(c);
      if (s.kind !== 'lane') continue;
      const at = c.d - c.route.starts[c.part]!;
      for (const b of s.bends) if (at > b.start && at < b.end) quickest = Math.max(quickest, c.v / b.speed);
    }
  }
  expect(quickest).toBeGreaterThan(0.5);
  expect(quickest).toBeLessThan(1.1);
});

test('average delay counts cars stuck in a backup', () => {
  const sim = starSim([0, 90, 180, 270], { perHour: 400 });
  sim.advance(10 * MINUTE);
  expect(sim.stats.waitingToEnter).toBeGreaterThan(100);
  expect(sim.stats.averageDelay).toBeGreaterThan(150);
});

describe('results are repeatable', () => {
  const snapshot = (sim: Simulation): string =>
    JSON.stringify([sim.stats, sim.cars.map((c) => [c.id, c.part, c.d, c.v])]);

  test.each(networks)('$name gives the same result at any playback speed', ({ build }) => {
    const slow = new Simulation(build(), { volume: 2 });
    const fast = new Simulation(build(), { volume: 2 });
    for (let i = 0; i < 3 * MINUTE; i++) slow.advance(1);
    for (let i = 0; i < (3 * MINUTE) / 9; i++) fast.advance(9);
    expect(snapshot(fast)).toBe(snapshot(slow));
  });

  test('a different seed gives different traffic', () => {
    const a = starSim([0, 120, 240], { seed: 1 });
    const b = starSim([0, 120, 240], { seed: 2 });
    a.advance(3 * MINUTE);
    b.advance(3 * MINUTE);
    expect(snapshot(a)).not.toBe(snapshot(b));
  });

  test('changing the signs does not change when cars turn up', () => {
    const due = (stops: 'all' | string[]): number[] => {
      const sim = starSim([0, 90, 180, 270], { stops, perHour: 30 });
      const seen = new Map<number, number>();
      for (let i = 0; i < 5 * MINUTE; i++) {
        sim.advance();
        for (const c of sim.cars) seen.set(c.id, c.dueAt);
      }
      return [...seen].sort((x, y) => x[0] - y[0]).map(([, at]) => at);
    };
    expect(due('all')).toEqual(due(['leg0-road', 'leg2-road']));
  });
});

test('gridlock is noticed and ends the run', () => {
  // A one-way ring where cars already on it must stop for cars coming in. It
  // fills up until everyone is waiting for the car ahead.
  const ids = ['a', 'b', 'c', 'd'];
  const corner = (i: number): { xFt: number; yFt: number } => ({ xFt: [0, 70, 0, -70][i]!, yFt: [-70, 0, 70, 0][i]! });
  const layout = {
    id: 'ring',
    name: 'Tiny ring',
    seed: 1,
    nodes: [
      ...ids.map((id, i) => ({ id, ...corner(i) })),
      ...ids.map((id, i) => ({ id: `${id}-edge`, from: id, bearing: i * 90, distanceFt: 300 })),
    ],
    roads: [
      ...ids.map((id, i) => ({ id: `ring-${id}`, name: 'Ring', from: id, to: ids[(i + 1) % 4], speedMph: 20, forward: 1, backward: 0 })),
      ...ids.map((id) => ({ id: `${id}-road`, name: id, from: id, to: `${id}-edge`, speedMph: 30, forward: 1, backward: 1 })),
    ],
    stops: ids.map((at, i) => ({ at, roads: [`ring-${ids[(i + 3) % 4]}`] })),
    traffic: ids.map((id, i) => ({ from: `${id}-edge`, to: `${ids[(i + 3) % 4]}-edge`, perHour: 1200 })),
  };
  const sim = new Simulation(buildNetwork(parseLayout(layout)));
  sim.advance(20 * MINUTE);
  expect(sim.status).toBe('gridlock');
  const { seconds } = sim.stats;
  sim.advance(MINUTE);
  expect(sim.stats.seconds).toBe(seconds);
});
