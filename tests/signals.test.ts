import { describe, expect, it } from 'vitest';
import { LayoutError, parseLayout, type Layout } from '../src/road/layout';
import { buildNetwork } from '../src/road/network';
import { ALL_RED_SECONDS, CHANGE_SECONDS, clashes, defaultPhases, goesStraight, movementOf, neverGreen, SignalPlan, YELLOW_SECONDS } from '../src/road/signals';
import { applyDesign, startingDesign } from '../src/game/design';
import { layoutFiles } from '../src/layouts';
import { segmentOf } from '../src/sim/car';
import { Simulation, STEP_SECONDS } from '../src/sim/simulation';

const layouts: [string, Layout][] = layoutFiles.map(({ name, data }) => [name, parseLayout(data)]);
const lit = (layout: Layout, seconds = 20) => {
  const start = startingDesign(layout);
  const { junctions } = buildNetwork(layout);
  for (const j of junctions) start[j.id] = { kind: 'lights', phases: defaultPhases(j, seconds) };
  return applyDesign(layout, start);
};

describe('signal timing', () => {
  const plan = new SignalPlan([
    { seconds: 20, go: ['a>b', 'c>d'] },
    { seconds: 10, go: ['c>d', 'e>f'] },
  ]);

  it('goes green, yellow, then red', () => {
    expect(plan.cycle).toBe(30 + 2 * CHANGE_SECONDS);
    expect(plan.light('a>b', 0)).toBe('green');
    expect(plan.light('a>b', 19.9)).toBe('green');
    expect(plan.light('a>b', 20)).toBe('yellow');
    expect(plan.light('a>b', 20 + YELLOW_SECONDS)).toBe('red');
    expect(plan.light('e>f', 20 + YELLOW_SECONDS + ALL_RED_SECONDS)).toBe('green');
    expect(plan.light('a>b', plan.cycle)).toBe('green');
  });

  it('stays green for a movement that the next phase also lets go', () => {
    expect(plan.light('c>d', 21)).toBe('green');
    expect(plan.light('c>d', 20 + YELLOW_SECONDS + 0.5)).toBe('green');
  });
});

describe('phases', () => {
  it.each(layouts)('%s gets safe starting phases that serve everyone', (_, layout) => {
    for (const j of buildNetwork(layout).junctions) {
      const phases = defaultPhases(j, 20);
      expect(phases.length).toBeGreaterThanOrEqual(2);
      expect(neverGreen(j, phases)).toEqual([]);
      for (const p of phases) expect(clashes(j, p.go)).toEqual([]);
    }
  });

  it('will not let two roads cross each other at once', () => {
    const layout = layouts.find(([n]) => /four/i.test(n))![1];
    const j = buildNetwork(layout).junctions[0]!;
    const everyone = [...new Set(j.connectors.map(movementOf))];
    expect(clashes(j, everyone).length).toBeGreaterThan(0);
    const phases = [{ seconds: 20, go: everyone }, { seconds: 20, go: everyone }];
    expect(() => applyDesign(layout, { [j.id]: { kind: 'lights', phases } })).toThrow(LayoutError);
  });

  it('will not let a left turn go against cross traffic, but allows it against facing traffic', () => {
    const layout = layouts.find(([n]) => /four/i.test(n))![1];
    const j = buildNetwork(layout).junctions[0]!;
    const facing = defaultPhases(j, 20)[0]!.go;
    const left = j.connectors.find((c) => c.turn < -50 && !facing.includes(movementOf(c)))!;
    expect(clashes(j, facing)).toEqual([]);
    expect(clashes(j, [...facing, movementOf(left)]).length).toBeGreaterThan(0);
  });

  it('will not leave a movement on red forever', () => {
    const layout = layouts.find(([n]) => /four/i.test(n))![1];
    const j = buildNetwork(layout).junctions[0]!;
    const [first] = defaultPhases(j, 20);
    expect(() => applyDesign(layout, { [j.id]: { kind: 'lights', phases: [first!, first!] } })).toThrow(LayoutError);
  });
});

describe('cars at lights', () => {
    it.each(layouts)('%s: nobody enters on red', (_, layout) => {
    const sim = new Simulation(lit(layout), { volume: 2 });
    const was = new Map<number, unknown>();
    let entered = 0;
    for (let i = 0; i < 300 / STEP_SECONDS; i++) {
      sim.advance();
      const now = sim.step * STEP_SECONDS;
      for (const car of sim.cars) {
        const segment = segmentOf(car);
        const old = was.get(car.id);
        was.set(car.id, segment);
        if (old === segment || old === undefined || segment.kind !== 'connector') continue;
        entered++;
        const plan = segment.junction.lights!;
        const movement = movementOf(segment);
        // A car waiting to turn may finish just after its yellow, and no later.
        const slack = goesStraight(segment) ? 0.2 : ALL_RED_SECONDS;
        const seen = [now, now - slack].map((t) => plan.light(movement, Math.max(0, t)));
        expect(seen.some((light) => light !== 'red')).toBe(true);
      }
    }
    expect(entered).toBeGreaterThan(20);
    expect(sim.status).toBe('running');
  });
});

describe('near misses', () => {
  it('are counted once per car, and never on an empty road', () => {
    const sim = new Simulation(buildNetwork(layouts[0]![1]), { volume: 3 });
    sim.advance(200 / STEP_SECONDS);
    const cars = sim.rules.flatMap((r) => r.nearMisses.map((n) => n.car));
    expect(new Set(cars).size).toBe(cars.length);
    expect(sim.stats.nearMisses).toBe(cars.length);
    const quiet = new Simulation(buildNetwork(layouts[0]![1]), { volume: 0 });
    quiet.advance(100);
    expect(quiet.stats.nearMisses).toBe(0);
  });

  it('happen when a busy junction has no controls at all', () => {
    const layout = layouts.find(([n]) => /four/i.test(n))![1];
    const j = buildNetwork(layout).junctions[0]!;
    const sim = new Simulation(applyDesign(layout, { [j.id]: { kind: 'stop-signs', stops: [] } }), { volume: 3 });
    sim.advance(300 / STEP_SECONDS);
    expect(sim.stats.nearMisses).toBeGreaterThan(0);
  });
});
