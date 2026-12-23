/**
 * Plays many designs on one level, without graphics, and lists how they score.
 *
 *   npx vite build --ssr scripts/playtest/sweep.ts --outDir /tmp/playtest
 *   node /tmp/playtest/sweep.js <level number> <part> [options]
 *
 * Parts:
 *   signs    every choice of stop signs
 *   timing   first-installed lights, with every mix of green times
 *   plans    many ways to group the turns, each with several green times
 *   random   random phases the game allows, however silly
 *   play     one design, given as --design='<JSON>'
 *
 * Allow about 0.1 s for each design and seed. Use --share to keep a run under a
 * minute: "plans" needs --share=1/3, 2/3 and 3/3.
 *
 * Options:
 *   --seeds=1-10     traffic seeds to try (default: the level's own)
 *   --greens=10,30   green times to mix (default depends on the part)
 *   --only=<text>    just the designs whose name contains this
 *   --count=200      how many random designs
 *   --share=1/3      run one third of the designs, to split up a long sweep
 *   --all            list designs with no stars too
 *   --json           print each listed design, ready for "play"
 */
import { costOf, phaseProblems, startingDesign, type Control, type Design } from '../../src/game/design';
import { parseLevel, type Level } from '../../src/game/level';
import { playLevel, type Result } from '../../src/game/scoring';
import { levelFiles } from '../../src/levels';
import { MAX_GREEN, MAX_PHASES, MIN_GREEN } from '../../src/road/layout';
import { buildNetwork, type Junction } from '../../src/road/network';
import { defaultPhases, goesStraight, movementOf } from '../../src/road/signals';
import { randomFrom } from '../../src/sim/random';

interface Entry {
  name: string;
  design: Design;
  /** Green times, for comparing a design with its neighbors. */
  greens?: number[];
}

const [number, part, ...rest] = process.argv.slice(2);
const options = new Map(rest.map((a) => a.replace(/^--/, '').split(/=(.*)/s) as [string, string]));
const level = levelFiles.map(parseLevel).find((l) => l.number === Number(number));
if (!level) throw new Error(`There is no level ${number}.`);
const junctions = buildNetwork(level.layout).junctions.filter((j) => j.id in startingDesign(level.layout));

const everyFive = Array.from({ length: (MAX_GREEN - MIN_GREEN) / 5 + 1 }, (_, i) => MIN_GREEN + i * 5);
const greensOr = (usual: number[]): number[] => options.get('greens')?.split(',').map(Number) ?? usual;

/** Every way to pick `length` items, repeats allowed. */
const mixes = <T>(items: T[], length: number): T[][] => (length === 0 ? [[]] : mixes(items, length - 1).flatMap((m) => items.map((i) => [...m, i])));
/** The same kind of change at every junction. */
const everywhere = (make: (j: Junction) => Control): Design => Object.fromEntries(junctions.map((j) => [j.id, make(j)]));

function signs(): Entry[] {
  const roads = junctions.flatMap((j) => j.legs.filter((l) => l.arriving.length > 0).map((l) => [j.id, l.road.id] as const));
  return mixes([false, true], roads.length).map((on) => {
    const stops = roads.filter((_, i) => on[i]);
    return {
      name: `stop: ${stops.map(([, road]) => road).join(', ') || 'nobody'}`,
      design: everywhere((j) => ({ kind: 'stop-signs', stops: stops.filter(([at]) => at === j.id).map(([, road]) => road) })),
    };
  });
}

/** Ways to group the turns at a junction, as lists of movements. */
function plansFor(junction: Junction): Map<string, string[][]> {
  const pairs = defaultPhases(junction, MIN_GREEN).map((p) => p.go);
  const pick = (test: (turn: number) => boolean): Set<string> => new Set(junction.connectors.filter((c) => !goesStraight(c) && test(c.turn)).map(movementOf));
  const left = pick((t) => t < 0);
  const right = pick((t) => t > 0);
  const turns = new Set([...left, ...right]);
  const only = (go: string[], set: Set<string>): string[] => go.filter((m) => set.has(m));
  const not = (go: string[], set: Set<string>): string[] => go.filter((m) => !set.has(m));
  const plans = new Map<string, string[][]>([
    ['pairs', pairs],
    ['pairs, phases swapped', [...pairs].reverse()],
    ['one road at a time', junction.legs.map((l) => [...new Set(l.arriving.flatMap((a) => a.exits.map(movementOf)))]).filter((go) => go.length > 0)],
    ['pairs, turns always green', pairs.map((go) => [...new Set([...go, ...turns])])],
    ['pairs, rights always green', pairs.map((go) => [...new Set([...go, ...right])])],
    ['pairs twice', [...pairs, ...pairs]],
    ['lefts moved to the next phase', pairs.map((go, i) => [...not(go, left), ...only(pairs[(i + 1) % pairs.length]!, left)])],
    ['all lefts in their own phase', [...pairs.map((go) => not(go, left)), [...left]]],
    ['all turns in their own phase', [...pairs.map((go) => not(go, turns)), [...turns]]],
    ['protected lefts everywhere', pairs.flatMap((go) => [only(go, left), not(go, left)])],
    ['protected lefts everywhere, rights always', pairs.flatMap((go) => [[...only(go, left), ...right], [...new Set([...not(go, left), ...right])]])],
  ]);
  pairs.forEach((go, i) => {
    const swap = (...phases: string[][]): string[][] => pairs.flatMap((p, k) => (k === i ? phases : [p]));
    const who = [...new Set(go.map((m) => m.split('>')[0]))].join('+');
    plans.set(`${who} lefts first, then no lefts`, swap(only(go, left), not(go, left)));
    plans.set(`${who} lefts first, then everyone`, swap(only(go, left), go));
    plans.set(`${who} lefts last, after no lefts`, swap(not(go, left), only(go, left)));
    plans.set(`${who} lefts last, after everyone`, swap(go, only(go, left)));
    plans.set(`${who} phase twice in a row`, swap(go, go));
    for (const road of new Set(go.map((m) => m.split('>')[0]!))) {
      const mine = go.filter((m) => m.startsWith(`${road}>`));
      plans.set(`${road} alone first, then ${who}`, swap(mine, go));
      plans.set(`${road} alone last, after ${who}`, swap(go, mine));
    }
  });
  return plans;
}

function lights(names: (name: string) => boolean, greens: number[]): Entry[] {
  const plans = junctions.map(plansFor);
  return [...plans[0]!.keys()].filter(names).flatMap((name) => {
    const longest = Math.max(...plans.map((p) => p.get(name)?.length ?? 0));
    return mixes(greens, longest).map((mix) => ({
      name: `${name}: ${mix.join('/')}`,
      greens: mix,
      design: everywhere((j) => ({ kind: 'lights', phases: (plans[junctions.indexOf(j)]!.get(name) ?? plansFor(j).get('pairs')!).map((go, i) => ({ seconds: mix[i]!, go })) })),
    }));
  });
}

function random(count: number): Entry[] {
  const next = randomFrom(1);
  const some = <T>(items: T[]): T => items[Math.floor(next() * items.length)]!;
  const found: Entry[] = [];
  for (let id = 1; found.length < count; id++) {
    const design = everywhere((j) => {
      const all = [...new Set(j.connectors.map(movementOf))];
      const chance = 0.3 + next() * 0.6;
      const phases = Array.from({ length: 2 + Math.floor(next() * 3) }, () => {
        const go: string[] = [];
        for (const m of all.map((m) => [next(), m] as const).sort((a, b) => a[0] - b[0]).map(([, m]) => m)) {
          if (next() < chance && phaseProblems(j, [{ seconds: MIN_GREEN, go: [...go, m] }], (r) => r).every((p) => !p.includes('straight across'))) go.push(m);
        }
        return { seconds: some(everyFive.slice(0, 11)), go };
      });
      return { kind: 'lights', phases };
    });
    const entry = { name: `random ${id}`, design };
    if (allowed(entry)) found.push(entry);
  }
  return found;
}

/** Only designs the game would let the player run. */
const allowed = ({ design }: Entry): boolean =>
  junctions.every((j) => {
    const c = design[j.id]!;
    return level.tools.includes(c.kind) && (c.kind === 'stop-signs' || (c.phases.length <= MAX_PHASES && phaseProblems(j, c.phases, (r) => r).length === 0));
  });

function entries(): Entry[] {
  const only = options.get('only') ?? '';
  const matches = (name: string): boolean => name.includes(only);
  if (part === 'signs') return signs().filter((e) => matches(e.name));
  if (part === 'timing') return lights((name) => name === 'pairs', greensOr(everyFive));
  if (part === 'plans') return lights(matches, greensOr([10, 20, 40]));
  if (part === 'random') return random(Number(options.get('count') ?? 200));
  if (part === 'play') return [{ name: 'given design', design: JSON.parse(options.get('design')!) as Design }];
  throw new Error('Choose signs, timing, plans, random or play.');
}

const [from, to] = (options.get('seeds') ?? `${level.layout.seed}`).split('-').map(Number) as [number, number?];
const seeds = Array.from({ length: (to ?? from) - from + 1 }, (_, i) => from + i);
const seeded = seeds.map((seed): Level => ({ ...level, layout: { ...level.layout, seed } }));
const [share, shares] = (options.get('share') ?? '1/1').split('/').map(Number) as [number, number];

const played = entries()
  .filter(allowed)
  .filter((_, i) => i % shares === share - 1)
  .map((e) => ({ ...e, results: seeded.map((l) => playLevel(l, e.design)) }));

const show = (r: Result): string => `${r.stars}* ${r.gridlock ? 'locked' : `${r.delay}s`} ${r.nearMisses}nm`.padEnd(12);
const total = (results: Result[]): number => results.reduce((n, r) => n + r.stars * 1000 - r.delay, 0);
console.log(`Level ${level.number}, ${part}, seeds ${seeds.join(' ')}. Stars, delay and near misses (nm) for each seed.`);
for (const { name, design, results } of [...played].sort((a, b) => total(b.results) - total(a.results))) {
  if (!options.has('all') && results.every((r) => r.stars === 0)) continue;
  console.log(`${results.map(show).join(' ')} $${costOf(level, design)}  ${name}`);
  if (options.has('json')) console.log(`    ${JSON.stringify(design)}`);
}
const tally = [0, 1, 2, 3].map((stars) => `${played.reduce((n, p) => n + p.results.filter((r) => r.stars === stars).length, 0)} with ${stars}`);
console.log(`${played.length} designs, ${played.length * seeds.length} runs: ${tally.join(', ')} stars.`);

// How often does one tap on a green time change the stars?
const plan = (name: string): string => name.split(':')[0]!;
const steps = [0, 0, 0, 0];
for (const a of played) {
  for (const b of played) {
    if (!a.greens || !b.greens || plan(a.name) !== plan(b.name)) continue;
    const change = a.greens.map((g, i) => b.greens![i]! - g).filter((d) => d !== 0);
    if (change.length !== 1 || change[0] !== 5) continue;
    a.results.forEach((r, i) => steps[Math.abs(r.stars - b.results[i]!.stars)]!++);
  }
}
if (steps.some((n) => n > 0)) console.log(`Stars changed by one 5-second step: ${steps.map((n, i) => `${n} times by ${i}`).join(', ')}.`);
