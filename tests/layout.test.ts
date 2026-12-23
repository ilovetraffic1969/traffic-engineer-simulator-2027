import { describe, expect, test } from 'vitest';
import config from '../vite.config';
import { layoutFiles } from '../src/layouts';
import { LayoutError, parseLayout } from '../src/road/layout';
import { buildNetwork } from '../src/road/network';
import { Simulation } from '../src/sim/simulation';
import { star } from './helpers';

/** The problems reported for a layout after `change` has spoiled it. */
function problemsAfter(change: (layout: any) => void, bearings = [0, 90, 180, 270]): string {
  const layout: any = star(bearings);
  change(layout);
  try {
    new Simulation(buildNetwork(parseLayout(layout)));
  } catch (e) {
    if (e instanceof LayoutError) return e.problems.join('\n');
    throw e;
  }
  return '';
}

test('the base path matches the repository name, or the live page loads blank', () => {
  expect(config.base).toBe('/traffic-engineer-simulator-2027/');
});

test.each(layoutFiles)('$name loads without problems', ({ data }) => {
  expect(() => new Simulation(buildNetwork(parseLayout(data)))).not.toThrow();
});

describe('mistakes in a level file are explained', () => {
  test.each<[string, (l: any) => void, string]>([
    ['a missing seed', (l) => delete l.seed, '"seed"'],
    ['a misspelled setting', (l) => (l.roads[0].speedMPH = 30), '"speedMPH", which is not a known setting'],
    ['a road to nowhere', (l) => (l.roads[0].to = 'mars'), 'joins "mars", which is not a node'],
    ['two roads with one id', (l) => (l.roads[1].id = 'leg0-road'), 'Two roads are both called "leg0-road"'],
    ['two nodes with one id', (l) => (l.nodes[2].id = 'leg0'), 'Two nodes are both called "leg0"'],
    ['a node placed from nothing', (l) => (l.nodes[1].from = 'mars'), 'placed from "mars", which does not exist'],
    ['a road with no lanes', (l) => Object.assign(l.roads[0], { forward: 0, backward: 0 }), 'has no lanes'],
    ['half a lane', (l) => (l.roads[0].forward = 1.5), 'whole number of lanes'],
    ['traffic starting at a junction', (l) => (l.traffic[0].from = 'center'), '"center" is a junction'],
    ['negative traffic', (l) => (l.traffic[0].perHour = -5), '"perHour" to be a number from 0'],
    ['traffic listed twice', (l) => l.traffic.push(l.traffic[0]), 'is listed twice'],
    ['a stop sign for a road that is not there', (l) => (l.stops[0].roads = ['mars']), 'lists road "mars"'],
    ['a lane that exits to a missing road', (l) => (l.roads[0].backward = [{ exits: ['mars'] }]), 'exits to "mars"'],
    ['a road too short for its junction', (l) => (l.nodes[1].distanceFt = 25), 'its junctions need it to be at least'],
    ['traffic that cannot get there', (l) => (l.roads[1].forward = 0), 'cannot reach "leg1"'],
    ['a road that doubles back', (l) => (l.roads[0].viaFt = [[0, -300], [0, -200]]), 'doubles back on itself'],
    ['a bend with no room', (l) => (l.roads[0].viaFt = [[0, -300], [15, -300], [15, -330]]), 'bend too close'],
    ['roads that cross without a junction', (l) => ((l.nodes[1] = { id: 'leg0', xFt: 300, yFt: 200 }), (l.roads[0].viaFt = [[0, -200], [250, -200]])), 'cross where there is no junction'],
    ['a node placed two ways', (l) => (l.nodes[1].xFt = 5), 'Use one way of placing it or the other'],
  ])('%s', (_, change, expected) => {
    expect(problemsAfter(change)).toContain(expected);
  });

  test('roads that meet at too narrow an angle', () => {
    expect(problemsAfter(() => {}, [0, 12, 180])).toContain('meet at 12.0 degrees');
    expect(problemsAfter(() => {}, [5, 180, 350])).toContain('meet at 15.0 degrees');
  });

  test('a bend inside the junction', () => {
    const bend = (l: any): void => {
      l.nodes[1].bearing = 10;
      l.roads[0].viaFt = [[0, -55]];
    };
    expect(problemsAfter(bend, [0, 40, 180])).toContain('bends too close to "center"');
  });

  test('roads exactly at the limit are allowed', () => {
    expect(() => parseLayout(star(Array.from({ length: 18 }, (_, i) => i * 20)))).not.toThrow();
  });

  test('a file that is not an object', () => {
    expect(() => parseLayout(null)).toThrow(LayoutError);
    expect(() => parseLayout([])).toThrow(LayoutError);
    expect(() => parseLayout({})).toThrow(LayoutError);
  });

  test('every problem is listed at once', () => {
    const problems = problemsAfter((l) => {
      l.roads[0].to = 'mars';
      l.traffic[0].perHour = -1;
      l.stops[0].roads = ['venus'];
    });
    expect(problems.split('\n').length).toBeGreaterThanOrEqual(3);
  });
});
