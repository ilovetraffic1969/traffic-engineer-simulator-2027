import { LayoutError, parseLayout, type Layout } from '../road/layout';

export type Tool = 'stop-signs' | 'lights';
const TOOLS: Tool[] = ['stop-signs', 'lights'];

/** Everything about one level. All of it comes from the level's data file. */
export interface Level {
  id: string;
  number: number;
  title: string;
  story: string[];
  /** Local rules, shown in the brief. */
  rules: string[];
  tools: Tool[];
  layout: Layout;
  /** How long a run lasts, in simulated seconds. */
  runSeconds: number;
  budget: number;
  costs: Costs;
  goals: Goals;
  hints: Hints;
}

export interface Costs {
  addStopSign: number;
  removeStopSign: number;
  /** Putting in lights, with two phases. */
  lights: number;
  extraPhase: number;
}

export interface Goals {
  /** Average seconds lost per car, for the first star. */
  delay: number;
  /** Average seconds lost per car on the worst road, also for the first star. */
  roadDelay: number;
  /** Most near misses allowed, for the second star. */
  nearMisses: number;
  /** For the third star, beat either of these. */
  great: { delay?: number; cost?: number };
}

/** One plain sentence for each way a run can go. "{road}" becomes the road losing the most time. */
export interface Hints {
  gridlock: string;
  budget: string;
  delay: string;
  roadDelay: string;
  nearMisses: string;
  great: string;
  done: string;
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

export function parseLevel(data: unknown): Level {
  if (!isObject(data)) throw new LayoutError('Level file', ['The file must contain one { } object.']);
  const problems: string[] = [];
  const known = (o: Json, where: string, keys: string[]): void => {
    for (const k of Object.keys(o)) if (!keys.includes(k)) problems.push(`${where} has "${k}", which is not a known setting. Check the spelling.`);
  };
  const text = (o: Json, key: string, where: string): string => {
    const v = o[key];
    if (typeof v === 'string' && v.trim()) return v;
    problems.push(`${where} needs "${key}", in quotes.`);
    return '';
  };
  const number = (o: Json, key: string, where: string, min: number, max: number): number => {
    const v = o[key];
    if (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max) return v;
    problems.push(`${where} needs "${key}" to be a number from ${min} to ${max}.`);
    return min;
  };
  const texts = (key: string): string[] => {
    const v = data[key];
    if (Array.isArray(v) && v.every((t) => typeof t === 'string')) return v;
    problems.push(`The file needs "${key}" to be a list of sentences in quotes.`);
    return [];
  };
  const part = (o: Json, key: string, where: string): Json => {
    const v = o[key];
    if (isObject(v)) return v;
    problems.push(`${where} needs "${key}" to be a { } object.`);
    return {};
  };

  known(data, 'The file', ['id', 'number', 'title', 'story', 'rules', 'tools', 'runSeconds', 'budget', 'costs', 'goals', 'hints', 'layout']);
  const id = text(data, 'id', 'The file');
  const title = text(data, 'title', 'The file');
  const money = 100_000_000;

  const costs = part(data, 'costs', 'The file');
  known(costs, '"costs"', ['addStopSign', 'removeStopSign', 'lights', 'extraPhase']);
  const goals = part(data, 'goals', 'The file');
  known(goals, '"goals"', ['delay', 'roadDelay', 'nearMisses', 'great']);
  const great = part(goals, 'great', '"goals"');
  known(great, '"great"', ['delay', 'cost']);
  if (great.delay === undefined && great.cost === undefined) problems.push('"great" needs "delay", "cost" or both.');
  const hints = part(data, 'hints', 'The file');
  const hintKeys = ['gridlock', 'budget', 'delay', 'roadDelay', 'nearMisses', 'great', 'done'] as const;
  known(hints, '"hints"', [...hintKeys]);

  const tools = texts('tools');
  for (const t of tools) if (!TOOLS.includes(t as Tool)) problems.push(`"tools" lists "${t}". The tools are ${TOOLS.map((k) => `"${k}"`).join(' and ')}.`);

  const level = {
    id,
    number: number(data, 'number', 'The file', 1, 99),
    title,
    story: texts('story'),
    rules: texts('rules'),
    tools: tools as Tool[],
    runSeconds: number(data, 'runSeconds', 'The file', 30, 1800),
    budget: number(data, 'budget', 'The file', 0, money),
    costs: {
      addStopSign: number(costs, 'addStopSign', '"costs"', 0, money),
      removeStopSign: number(costs, 'removeStopSign', '"costs"', 0, money),
      lights: number(costs, 'lights', '"costs"', 0, money),
      extraPhase: number(costs, 'extraPhase', '"costs"', 0, money),
    },
    goals: {
      delay: number(goals, 'delay', '"goals"', 0, 3600),
      roadDelay: number(goals, 'roadDelay', '"goals"', 0, 3600),
      nearMisses: number(goals, 'nearMisses', '"goals"', 0, 10000),
      great: {
        ...(great.delay === undefined ? {} : { delay: number(great, 'delay', '"great"', 0, 3600) }),
        ...(great.cost === undefined ? {} : { cost: number(great, 'cost', '"great"', 0, money) }),
      },
    },
    hints: Object.fromEntries(hintKeys.map((k) => [k, text(hints, k, '"hints"')])) as unknown as Hints,
  };

  let layout: Layout | undefined;
  try {
    layout = parseLayout(data.layout);
  } catch (e) {
    if (!(e instanceof LayoutError)) throw e;
    problems.push(...e.problems);
  }
  if (problems.length > 0 || !layout) throw new LayoutError(title || id || 'Level file', problems);
  return { ...level, layout };
}
