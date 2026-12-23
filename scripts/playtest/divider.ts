/**
 * Level 2's divider: every split of the starting 60 s of green, and the road that waits longest.
 *
 *   npx vite build --ssr scripts/playtest/divider.ts --outDir /tmp/playtest
 *   node /tmp/playtest/divider.js [first seed] [last seed] [step in seconds] [total]
 */
import { parseLevel } from '../../src/game/level';
import { playLevel } from '../../src/game/scoring';
import { levelFiles } from '../../src/levels';
import { buildNetwork } from '../../src/road/network';
import { defaultPhases } from '../../src/road/signals';

const [first = 4, last = first, step = 1, total = 60] = process.argv.slice(2).map(Number);
const level = levelFiles.map(parseLevel).find((l) => l.number === 2)!;
const junction = buildNetwork(level.layout).junctions.find((j) => j.id === 'center')!;
const pairs = defaultPhases(junction, 30);
console.log(`Phases: ${pairs.map((p) => `${p.seconds}s ${p.go.join(' ')}`).join(' | ')}`);
const grandFirst = pairs[0]!.go[0]!.startsWith('grand');
for (let grand = 10; grand <= total - 10; grand += step) {
  const seconds = grandFirst ? [grand, total - grand] : [total - grand, grand];
  const design = { center: { kind: 'lights' as const, phases: pairs.map((p, i) => ({ ...p, seconds: seconds[i]! })) } };
  const cells: string[] = [];
  for (let seed = first; seed <= last; seed++) {
    const run = () => playLevel({ ...level, layout: { ...level.layout, seed } }, design);
    const r = run();
    if (JSON.stringify(r) !== JSON.stringify(run())) throw new Error(`Not repeatable: ${grand}, seed ${seed}`);
    cells.push(`${r.stars}* ${r.gridlock ? 'locked' : r.delay + 's'} ${r.worst.road.replace('elm-', 'e-').replace('grand-', 'g-')}=${r.worst.delay} ${r.nearMisses}nm`.padEnd(26));
  }
  console.log(`${grand}/${total - grand}  ${cells.join('')}`);
}
