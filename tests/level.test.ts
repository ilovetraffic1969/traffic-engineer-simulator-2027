import { describe, expect, it } from 'vitest';
import { applyDesign, costOf, FIRST_GREEN, isUsable, phaseProblems, startingDesign, type Design } from '../src/game/design';
import { parseLevel, type Level } from '../src/game/level';
import { roadNames } from '../src/game/names';
import { flowDelay, playLevel } from '../src/game/scoring';
import { levelFiles } from '../src/levels';
import { LayoutError } from '../src/road/layout';
import { buildNetwork } from '../src/road/network';
import { defaultPhases } from '../src/road/signals';

const levels: [string, Level][] = levelFiles.map((data) => {
  const level = parseLevel(data);
  return [level.title, level];
});
const level = levels.find(([, l]) => l.number === 2)![1];
const junction = buildNetwork(level.layout).junctions[0]!;
const signs = (...stops: string[]): Design => ({ center: { kind: 'stop-signs', stops } });
const lights = (...seconds: number[]): Design => {
  const phases = defaultPhases(junction, FIRST_GREEN);
  seconds.forEach((s, i) => (phases[i]!.seconds = s));
  return { center: { kind: 'lights', phases } };
};

const problemsOf = (edit: (data: Record<string, any>) => void): string => {
  const data = structuredClone(levelFiles[1]) as Record<string, any>;
  edit(data);
  try {
    parseLevel(data);
  } catch (e) {
    if (e instanceof LayoutError) return e.message;
    throw e;
  }
  return '';
};

describe('level files', () => {
  it('says what is wrong in plain words', () => {
    expect(problemsOf(() => {})).toBe('');
    expect(problemsOf((d) => delete d.title)).toContain('needs "title"');
    expect(problemsOf((d) => (d.budgt = 5))).toContain('"budgt", which is not a known setting');
    expect(problemsOf((d) => (d.goals.delay = 'fast'))).toContain('"goals" needs "delay" to be a number');
    expect(problemsOf((d) => (d.tools = ['roundabout']))).toContain('"tools" lists "roundabout"');
    expect(problemsOf((d) => (d.coach[0].until = 'dance'))).toContain('Tip 1');
    expect(problemsOf((d) => (d.goals.first = 'speed'))).toContain('"flow" or "safety"');
    expect(problemsOf((d) => (d.goals.great = {}))).toContain('"great" needs "delay", "cost" or both');
    expect(problemsOf((d) => (d.layout.roads[0].to = 'nowhere'))).not.toBe('');
  });

  it('reports every problem at once', () => {
    const text = problemsOf((d) => {
      delete d.title;
      d.runSeconds = -1;
      d.layout.seed = 'x';
    });
    expect(text).toMatch(/title/);
    expect(text).toMatch(/runSeconds/);
    expect(text).toMatch(/seed/);
  });
});

describe.each(levels)('%s', (_, each) => {
  it('starts out failing', () => {
    expect(playLevel(each, startingDesign(each.layout)).stars).toBe(0);
  });
  it('has a usable starting design that costs nothing', () => {
    const start = startingDesign(each.layout);
    expect(isUsable(each, start)).toBe(true);
    expect(costOf(each, start)).toBe(0);
  });
});

describe('the first level', () => {
  const first = levels.find(([, l]) => l.number === 1)![1];
  const sign = (...stops: string[]) => playLevel(first, { center: { kind: 'stop-signs', stops } }).stars;

  it('earns three stars by following the tips', () => {
    const roads = first.coach.flatMap((t) => (t.until?.startsWith('stop:') ? [t.until.slice(5)] : []));
    expect(sign(...roads)).toBe(3);
  });

  it('finds stopping everyone safe but slow', () => {
    expect(sign('mill-north', 'mill-south', 'canal-east', 'canal-west')).toBe(1);
    expect(sign('canal-east', 'canal-west')).toBeLessThan(3);
    expect(sign('mill-north')).toBe(0);
  });
});

describe('designs', () => {
  const all = ['elm-north', 'elm-south', 'grand-east', 'grand-west'];
  const { costs } = level;

  it('costs what was changed, and nothing for changing it back', () => {
    expect(costOf(level, signs(...all))).toBe(0);
    expect(costOf(level, signs('elm-north', 'elm-south'))).toBe(2 * costs.removeStopSign);
    expect(costOf(level, lights())).toBe(costs.lights);
    const three = lights() as any;
    three.center.phases.push({ seconds: 10, go: [] });
    expect(costOf(level, three)).toBe(costs.lights + costs.extraPhase);
  });

  it('explains lights that cannot be used', () => {
    const name = roadNames(buildNetwork(level.layout));
    const phases = defaultPhases(junction, FIRST_GREEN);
    expect(phaseProblems(junction, phases, name)).toEqual([]);
    const [a, b] = phases as [(typeof phases)[0], (typeof phases)[0]];
    expect(phaseProblems(junction, [a, { ...b, go: [] }], name).join()).toMatch(/One green does not let anyone go.*Elm St \(\w+\) never gets a green/);
    expect(phaseProblems(junction, [{ ...a, go: [...a.go, ...b.go] }, b], name).join()).toMatch(/across each other/);
  });

  it('rejects a damaged save', () => {
    const wrong: unknown[] = [undefined, null, 5, {}, { center: null }, { other: signs().center }, signs('nowhere'), { center: { kind: 'lights', phases: [] } }, lights(1), lights(9999), lights(NaN)];
    for (const w of wrong) expect(isUsable(level, w)).toBe(false);
    expect(isUsable(level, lights(40, 10))).toBe(true);
    // Unfinished work is worth keeping.
    const unfinished = lights();
    if (unfinished.center!.kind === 'lights') unfinished.center!.phases[0]!.go.pop();
    expect(isUsable(level, unfinished)).toBe(true);
  });

  it('does not change the level when the player changes a design', () => {
    const design = startingDesign(level.layout) as any;
    design.center.stops.pop();
    expect(startingDesign(level.layout)).toEqual(signs(...all));
    expect(applyDesign(level.layout, design).junctions[0]!.legs.filter((l) => l.mustStop)).toHaveLength(3);
  });
});

describe('scoring', () => {
  it('gives the same result every time', () => {
    expect(playLevel(level, lights(30, 10))).toEqual(playLevel(level, lights(30, 10)));
  });

  it('rewards green time that matches the traffic, not equal shares', () => {
    expect(playLevel(level, lights()).stars).toBe(0);
    expect(playLevel(level, lights(30, 10)).stars).toBe(3);
  });

  it('counts cars that could not get in', () => {
    const base = { seconds: 60, driving: 0, nearMisses: 0, roads: new Map(), averageDelay: 10 };
    expect(flowDelay({ ...base, finished: 10, waitingToEnter: 0 })).toBe(10);
    expect(flowDelay({ ...base, finished: 5, waitingToEnter: 5 })).toBe(40);
    expect(flowDelay({ ...base, finished: 0, waitingToEnter: 0, averageDelay: 0 })).toBe(0);
  });

  it('does not let a busy road starve a quiet one', () => {
    const r = playLevel(level, lights(90, 10));
    expect(r.met.roadDelay).toBe(false);
    expect(r.stars).toBe(0);
  });

  it('gives something for every sensible move of the divider', () => {
    for (const [g, e] of [[35, 25], [40, 20], [45, 15], [50, 10]] as const) expect(playLevel(level, lights(g, e)).stars).toBeGreaterThanOrEqual(2);
  });

  it('changes smoothly around a good design', () => {
    for (const [g, e] of [[20, 10], [25, 10], [30, 10], [35, 10], [30, 15], [35, 15]] as const) expect(playLevel(level, lights(g, e)).stars).toBe(3);
  });

  it('gives no stars over budget, however good the design', () => {
    const poor = { ...level, budget: 1000 };
    const r = playLevel(poor, lights(30, 10));
    expect(r.stars).toBe(0);
    expect(r.hint).toBe(level.hints.budget);
  });

  it('names a real road in the hint', () => {
    expect(playLevel(level, lights()).hint).not.toContain('{road}');
  });
});
