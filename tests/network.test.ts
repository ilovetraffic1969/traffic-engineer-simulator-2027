import { describe, expect, test } from 'vitest';
import { layoutFiles } from '../src/layouts';
import { parseLayout } from '../src/road/layout';
import { buildNetwork, insideOutline, shareExits, type Connector, type Network } from '../src/road/network';
import { Path } from '../src/road/path';
import { distance } from '../src/road/vec';
import { CAR_LENGTH, type Car } from '../src/sim/car';
import { randomFrom } from '../src/sim/random';
import { cornersOf, networks, overlaps, star } from './helpers';

const starNetwork = (...args: Parameters<typeof star>): Network => buildNetwork(parseLayout(star(...args)));

/** Junctions with random roads at random angles, the same ones every run. */
const randomStars = Array.from({ length: 40 }, (_, i) => {
  const random = randomFrom(1000 + i);
  const legs = 3 + (i % 4);
  const spare = 360 - legs * 21;
  const cuts = Array.from({ length: legs }, () => random());
  const total = cuts.reduce((a, b) => a + b, 0);
  let bearing = random() * 360;
  const bearings = cuts.map((c) => (bearing = (bearing + 21 + (c / total) * spare) % 360));
  const lanes = bearings.map(() => 1 + Math.floor(random() * 2));
  return { name: `${legs} roads at ${bearings.map((b) => b.toFixed(0)).join(', ')}`, bearings, lanes };
});

const connector = (n: Network, from: string, to: string): Connector =>
  n.connectors.find((c) => c.from.road.id === `${from}-road` && c.to.road.id === `${to}-road`)!;

const all = [
  ...networks,
  ...randomStars.map((s) => ({ name: s.name, build: () => starNetwork(s.bearings, { lanes: s.lanes }) })),
];

describe.each(all)('$name', ({ build }) => {
  const network = build();

  test('every road can reach every other road at each junction', () => {
    for (const j of network.junctions) {
      for (const a of j.legs) {
        for (const b of j.legs) {
          if (a !== b) expect(j.connectors.some((c) => c.from.road === a.road && c.to.road === b.road)).toBe(true);
        }
      }
    }
  });

  test('turning paths join their lanes smoothly and are gentle enough to drive', () => {
    for (const c of network.connectors) {
      const end = c.path.length;
      expect(distance(c.path.at(0), c.from.path.at(c.from.path.length))).toBeLessThan(0.01);
      expect(distance(c.path.at(end), c.to.path.at(0))).toBeLessThan(0.01);
      expect(c.path.minRadius(), `${c.id} is too tight`).toBeGreaterThan(4);
    }
  });

  test('conflicts are recorded on both paths and lie within them', () => {
    for (const a of network.connectors) {
      for (const [b, conflict] of a.conflicts) {
        expect(b.conflicts.get(a)?.kind).toBe(conflict.kind);
        expect(conflict.start).toBeGreaterThanOrEqual(0);
        expect(conflict.end).toBeLessThanOrEqual(a.path.length + 1e-9);
        expect(conflict.end).toBeGreaterThanOrEqual(conflict.start);
        if (a.to === b.to) expect(conflict.kind).toBe('merge');
      }
    }
  });
});

test.each(networks)('on $name, turning paths stay between the curbs', ({ build }) => {
  for (const c of build().connectors) {
    for (const { p } of c.path.sample(1)) expect(insideOutline(c.junction.outline, p, 0.05), c.id).toBe(true);
  }
});

test('paths with no conflict really can be used at the same time', () => {
  // Slides a real car shape along both paths and checks that they never touch.
  const place = (c: Connector, s: number) => {
    const route = { segments: [c.from, c, c.to], starts: [0, c.from.path.length, c.from.path.length + c.path.length], length: 0, freeTime: 0 };
    const d = c.from.path.length + s;
    return cornersOf({ route, d, previousD: d } as unknown as Car);
  };
  for (const { build } of [networks[0]!, networks[2]!, networks[3]!]) {
    for (const j of build().junctions) {
      j.connectors.forEach((a, i) => {
        for (const b of j.connectors.slice(i + 1)) {
          if (a.from === b.from || a.conflicts.has(b)) continue;
          for (let s = 0; s <= a.path.length + CAR_LENGTH; s += 1.5) {
            const shape = place(a, s);
            for (let t = 0; t <= b.path.length + CAR_LENGTH; t += 1.5) {
              if (overlaps(shape, place(b, t))) throw new Error(`${a.id} and ${b.id} touch`);
            }
          }
        }
      });
    }
  }
});

describe('a plain right-angle crossing', () => {
  const n = starNetwork([0, 90, 180, 270]);
  const [north, east, south, west] = ['leg0', 'leg1', 'leg2', 'leg3'] as const;

  test('crossing paths conflict, and facing paths do not', () => {
    expect(connector(n, north, south).conflicts.get(connector(n, east, west))?.kind).toBe('cross');
    expect(connector(n, north, south).conflicts.has(connector(n, south, north))).toBe(false);
  });

  test('a left turn conflicts with oncoming traffic, and a right turn does not', () => {
    expect(connector(n, south, west).conflicts.get(connector(n, north, south))?.kind).toBe('cross');
    expect(connector(n, south, east).conflicts.has(connector(n, north, south))).toBe(false);
  });

  test('turn angles are positive to the right', () => {
    expect(connector(n, south, east).turn).toBeCloseTo(90);
    expect(connector(n, south, west).turn).toBeCloseTo(-90);
    expect(connector(n, south, north).turn).toBeCloseTo(0);
  });

  test('two streams meet in the same lane', () => {
    expect(connector(n, south, east).conflicts.get(connector(n, west, east))?.kind).toBe('merge');
  });
});

describe('the level 5 six-way', () => {
  const file = layoutFiles[0]!;
  const junction = buildNetwork(parseLayout(file.data)).junctions[0]!;

  test('has the six legs from the plan', () => {
    expect(junction.legs.map((l) => [l.road.name, Math.round(l.bearing)])).toEqual([
      ['N 60th St', 0],
      ['W Center St', 90],
      ['W Lisbon Ave', 124],
      ['N 60th St', 180],
      ['W Center St', 270],
      ['W Lisbon Ave', 305],
    ]);
  });

  test('has a path from every leg to every other', () => {
    expect(junction.connectors).toHaveLength(30);
  });

  test('pushes the stop lines back beside the two narrow wedges', () => {
    const setback = (bearing: number): number => junction.legs.find((l) => Math.round(l.bearing) === bearing)!.setback;
    for (const wedge of [90, 124, 270, 305]) {
      expect(setback(wedge)).toBeGreaterThan(setback(0) * 1.4);
      expect(setback(wedge)).toBeGreaterThan(setback(180) * 1.4);
    }
  });
});

test('a turned junction behaves the same as the original', () => {
  const a = starNetwork([0, 90, 124, 180, 270, 305]);
  const b = starNetwork([37, 127, 161, 217, 307, 342]);
  a.connectors.forEach((c, i) => {
    const d = b.connectors.find((x) => x.id === c.id)!;
    expect(d, `connector ${i}`).toBeDefined();
    expect(d.path.length).toBeCloseTo(c.path.length, 1);
    expect(d.conflicts.size).toBe(c.conflicts.size);
  });
});

describe('sharing exits between lanes', () => {
  test('one lane takes every exit', () => {
    expect(shareExits([-90, 0, 90], 1).map((s) => [...s])).toEqual([[0, 1, 2]]);
  });
  test('two lanes both go straight, and split the turns', () => {
    expect(shareExits([-90, 0, 90], 2).map((s) => [...s])).toEqual([[0, 1], [1, 2]]);
  });
  test('no lane is left without an exit', () => {
    for (const turns of [[-90], [60, 120], [-120, -60, 60], [-150, 150]]) {
      for (const lanes of [1, 2, 3, 4]) for (const s of shareExits(turns, lanes)) expect(s.size).toBeGreaterThan(0);
    }
  });
});

test('a path runs on straight past its ends', () => {
  const p = new Path([{ x: 0, y: 0 }, { x: 10, y: 0 }]);
  expect(p.at(-5)).toEqual({ x: -5, y: 0 });
  expect(p.at(15)).toEqual({ x: 15, y: 0 });
});
