import { applyDesign, costOf, isUsable, startingDesign } from '../game/design';
import type { Level } from '../game/level';
import { roadNames } from '../game/names';
import { savedDesign, savedStars, saveDesign, saveStars } from '../game/save';
import { flowDelay, playLevel, score, stepsIn, type Result } from '../game/scoring';
import type { Leg, Network } from '../road/network';
import { Simulation, STEP_SECONDS } from '../sim/simulation';
import { MapView, type Hit } from '../view/map-view';
import { Builder, CRAWLING, type BuildState } from './builder';
import { Coach } from './coach';
import { openDialog } from './dialog';
import { button, choices, el, money } from './dom';
import { everyFrame, Player } from './player';
import { clock } from './test-track';
import { zoomButtons } from './zoom';

const SPEEDS: [string, number][] = [['1×', 1], ['2×', 2], ['4×', 4], ['8×', 8]];
/** Seconds of traffic before the player first sees a junction, so it is not empty. */
const WARM_UP = 45;
/** Most cars waiting off the map on each stream while building, so a jam can clear. */
const MOST_WAITING = 4;

export const stars = (n: number): HTMLElement =>
  el('span', { class: 'stars', role: 'img', 'aria-label': `${n} of 3 stars` }, el('span', {}, '★'.repeat(n)), '☆'.repeat(3 - n));

/** Plays one level: the brief, building in live traffic, the rush hour run and the results. */
export function levelScreen(root: HTMLElement, level: Level, leave: () => void, next?: () => void): () => void {
  const start = startingDesign(level.layout);
  const saved = savedDesign(level.id);
  const state: BuildState = { design: structuredClone(isUsable(level, saved) ? saved : start), drafts: {} };
  const name = roadNames(applyDesign(level.layout, start));
  const last = stepsIn(level);
  const player = new Player();
  let mode: 'build' | 'run' | 'done' = 'build';
  let builder: Builder | undefined;
  let coach: Coach | undefined;
  let live: (() => void) | undefined;
  /** How the junction does if nothing is changed. Worked out once, when needed. */
  let before: Result | undefined;

  const canvas = el('canvas', { 'aria-label': 'Map of the junction, seen from above' });
  const map = el('div', { class: 'map' }, canvas);
  const tips = el('div', { class: 'tips' });
  const panel = el('section', { class: 'panel', 'aria-label': 'Controls' });
  root.replaceChildren(
    el('div', { class: 'level' }, el('header', {}, button('Levels', leave), el('h1', {}, level.title), button('Brief', () => brief())), el('div', { class: 'stage' }, tips, map), panel),
  );
  const view = new MapView(canvas);

  function brief(first = false): void {
    const wasPlaying = player.playing;
    player.playing = false;
    const resume = (): void => void (player.playing = first || wasPlaying);
    openDialog(
      level.title,
      [
        ...level.story.map((t) => el('p', {}, t)),
        ...(level.rules.length > 0 ? [el('h3', {}, 'Local rules'), el('ul', {}, ...level.rules.map((t) => el('li', {}, t)))] : []),
        el('h3', {}, 'What the council wants'),
        goalList(),
      ],
      [{ label: first ? 'Take a look' : 'Back to it', main: true, run: resume }],
      resume,
    );
  }

  function goalList(): HTMLElement {
    const { goals, budget } = level;
    const great = [
      ...(goals.great.delay === undefined ? [] : [`cut the average delay to ${goals.great.delay} s`]),
      ...(goals.great.cost === undefined ? [] : [`spend no more than ${money(goals.great.cost)}`]),
    ].join(', or ');
    const flow = `an average delay of ${goals.delay} s or less, with no road over ${goals.roadDelay} s`;
    const safety = `no more than ${goals.nearMisses} near misses`;
    const [one, two] = goals.first === 'safety' ? [safety, flow] : [flow, safety];
    const row = (n: number, text: string): HTMLElement => el('li', {}, stars(n), el('span', {}, text));
    return el('ul', { class: 'goals' }, row(1, `${one[0]!.toUpperCase()}${one.slice(1)}, for ${money(budget)} or less`), row(2, `Also, ${two}`), row(3, `Also, ${great}`));
  }

  function playControls(speeds: [string, number][], ...more: Node[]): HTMLElement {
    const pause = button('Pause', () => {
      player.playing = !player.playing;
      pause.textContent = player.playing ? 'Pause' : 'Play';
    });
    return el('div', { class: 'row' }, pause, choices('Speed', speeds, player.speed, (v) => (player.speed = v)), ...more);
  }

  /** Building happens in live traffic. Nothing is scored until rush hour. */
  function build(): void {
    mode = 'build';
    builder?.close();
    player.speed = 2;
    player.playing = true;
    // Its own copy of the roads, since the signs and lights on it will change.
    const network: Network = applyDesign(level.layout, start);
    const restart = (): void => player.load(new Simulation(network, { maxWaiting: MOST_WAITING }));
    restart();
    player.sim!.advance(WARM_UP / STEP_SECONDS);
    const look = view.lookingAt;
    view.show(network, { building: true, ...(network.junctions.length === 1 ? { closeUp: network.junctions[0]! } : {}) });
    view.lookAt(look);

    const cost = el('span', { class: 'cost' });
    const problems = el('ul', { class: 'problems', role: 'status' });
    const waiting = el('span', { class: 'waiting' });
    const open = button('Open for rush hour', run, { class: 'main' });
    const changed = (): void => {
      const spent = costOf(level, state.design);
      const over = spent > level.budget;
      cost.replaceChildren(el('strong', { class: over ? 'bad' : '' }, money(spent)), ` of ${money(level.budget)}`);
      const list = builder?.problems() ?? [];
      open.disabled = list.length > 0;
      if (over) list.unshift(`This is ${money(spent - level.budget)} over budget, so it cannot earn a star.`);
      problems.replaceChildren(...[...new Set(list)].slice(0, 2).map((t) => el('li', {}, t)));
      saveDesign(level.id, state.design);
      coach?.update();
    };
    builder = new Builder(level, network, view, name, state, () => player.sim!, changed);
    map.replaceChildren(canvas, waiting, builder.over, zoomButtons(view));
    builder.start();
    panel.replaceChildren(
      el('div', { class: 'scroll' }, builder.root, playControls(SPEEDS.slice(0, 3), button('Clear traffic', restart))),
      problems,
      el(
        'div',
        { class: 'actions' },
        cost,
        button('Start over', () =>
          openDialog('Start over?', [el('p', {}, 'This puts back the junction as it was on day one. Your stars are safe.')], [
            { label: 'Keep my design' },
            { label: 'Start over', main: true, run: () => ((state.design = structuredClone(start)), (state.drafts = {}), build()) },
          ]),
        ),
        open,
      ),
    );
    live = () => {
      const sim = player.sim!;
      const longest = Math.max(0, ...sim.cars.map((c) => (sim.step - c.movedAt) * STEP_SECONDS));
      const count = sim.cars.filter((c) => c.v < CRAWLING).length + sim.stats.waitingToEnter;
      waiting.textContent = `${count} waiting${longest > 5 ? `, longest ${clock(longest)}` : ''}`;
      if (sim.status === 'gridlock') {
        restart();
        builder?.say('Gridlock. Nobody could move, so the police have cleared the road. Try something else.');
      }
    };

    // The tips are for the first visit. They stay away once a star is earned.
    if (savedStars(level.id) > 0) coach = undefined;
    else if (!coach && level.coach.length > 0) {
      coach = new Coach(
        level.coach,
        () => state.design,
        (show) => {
          open.classList.toggle('glow', show === 'open');
          panel.classList.toggle('show-timing', show === 'timing');
          builder!.hint = place(network, show);
        },
      );
    }
    tips.replaceChildren(...(coach ? [coach.root] : []));
    coach?.update();
  }

  function place(network: Network, show: string | undefined): Hit | undefined {
    for (const junction of network.junctions) {
      if (show === 'junction') return { junction };
      const leg: Leg | undefined = junction.legs.find((l) => l.road.id === show);
      if (leg) return { junction, leg };
    }
    return undefined;
  }

  function run(): void {
    mode = 'run';
    builder?.close();
    builder = undefined;
    view.glow = undefined;
    tips.replaceChildren();
    const network = applyDesign(level.layout, state.design);
    player.load(new Simulation(network));
    player.speed = 4;
    player.playing = true;
    const look = view.lookingAt;
    view.show(network);
    view.lookAt(look);
    map.replaceChildren(canvas, zoomButtons(view));
    const m = meters();
    live = m.update;
    panel.replaceChildren(
      el('div', { class: 'scroll' }, m.root, playControls(SPEEDS)),
      el('div', { class: 'actions' }, button('Stop and change it', build), button('Skip to the result', () => player.sim!.advance(last - player.sim!.step))),
    );
  }

  function meters(): { root: HTMLElement; update: () => void } {
    const time = el('strong');
    const delay = el('strong');
    const misses = el('strong');
    const box = (label: string, value: HTMLElement, goal: string): HTMLElement => el('div', { class: 'meter' }, el('span', {}, label), value, el('small', {}, goal));
    return {
      root: el(
        'div',
        { class: 'meters' },
        box('Time left', time, `of ${clock(level.runSeconds)}`),
        box('Average delay', delay, `goal ${level.goals.delay} s`),
        box('Near misses', misses, `goal ${level.goals.nearMisses} or fewer`),
      ),
      update: () => {
        const s = player.sim!.stats;
        const mark = (e: HTMLElement, value: number, goal: number, unit: string): void => {
          e.textContent = `${value}${unit}${value > goal ? ' ✕' : ''}`;
          e.classList.toggle('bad', value > goal);
        };
        time.textContent = clock(Math.max(0, level.runSeconds - s.seconds));
        mark(delay, Math.round(flowDelay(s)), level.goals.delay, ' s');
        mark(misses, s.nearMisses, level.goals.nearMisses, '');
      },
    };
  }

  function finish(): void {
    mode = 'done';
    const result = score(level, state.design, player.sim!, name);
    before ??= playLevel(level, start);
    saveStars(level.id, result.stars);
    player.playing = false;
    live = undefined;
    const again = result.stars === 3 ? 'Try another design' : 'Keep improving it';
    const onward = next && result.stars > 0 ? next : undefined;
    panel.replaceChildren(
      el('div', { class: 'scroll' }, resultTable(result, before), el('p', {}, result.hint)),
      el('div', { class: 'actions' }, button('Watch again', run), button(again, build, { class: 'main' })),
    );
    openDialog(
      headline(result, before),
      [el('p', { class: 'big' }, stars(result.stars)), resultTable(result, before), el('p', {}, result.hint)],
      [
        ...(onward ? [] : [{ label: 'Levels', run: leave }]),
        { label: 'See the map' },
        { label: again, main: !onward || result.stars < 3, run: build },
        ...(onward ? [{ label: 'Next level', main: result.stars === 3, run: onward }] : []),
      ],
    );
  }

  function headline(result: Result, was: Result): string {
    if (result.stars > 0) return ['', 'It works, mostly', 'The council is pleased', 'The council is speechless'][result.stars]!;
    const better = !result.gridlock && (level.goals.first === 'safety' ? result.nearMisses < was.nearMisses : result.delay < was.delay);
    return better ? 'Better, but not there yet' : 'Back to the drawing board';
  }

  function resultTable({ gridlock, delay, worst, nearMisses, cost, met }: Result, was: Result): HTMLElement {
    const row = (label: string, value: string, old: string, goal: string, ok: boolean): HTMLElement =>
      el(
        'tr',
        {},
        el('th', { scope: 'row' }, label),
        el('td', {}, value, old !== '' && el('small', {}, `was ${old}`)),
        el('td', { class: 'soft' }, goal),
        el('td', { class: ok ? 'good' : 'bad' }, ok ? '✓ Met' : '✕ Missed'),
      );
    const { great, roadDelay } = level.goals;
    const target = [...(great.delay === undefined ? [] : [`${great.delay} s delay`]), ...(great.cost === undefined ? [] : [money(great.cost)])].join(' or ');
    return el(
      'table',
      {},
      el(
        'tbody',
        {},
        row('Flow', gridlock ? 'Gridlock' : `${delay} s average delay`, `${was.delay} s`, `${level.goals.delay} s or less`, met.delay),
        row('Slowest road', `${name(worst.road)}, ${worst.delay} s`, `${was.worst.delay} s`, `${roadDelay} s or less`, met.roadDelay),
        row('Safety', `${nearMisses} near miss${nearMisses === 1 ? '' : 'es'}`, String(was.nearMisses), `${level.goals.nearMisses} or fewer`, met.nearMisses),
        row('Cost', money(cost), '', `${money(level.budget)} or less`, met.budget),
        row('Last star', met.great ? 'Beaten' : 'Not yet', '', target, met.great),
      ),
    );
  }

  build();
  brief(true);
  let age = 1;
  const stop = everyFrame((elapsed) => {
    player.tick(elapsed, mode === 'run' ? last : undefined);
    builder?.tick();
    view.draw(player.sim, player.blend);
    age += elapsed;
    if (live && age > 0.25) {
      age = 0;
      live();
    }
    const { sim } = player;
    if (mode === 'run' && sim && (sim.step >= last || sim.status !== 'running')) {
      live?.();
      finish();
    }
  });
  return () => {
    stop();
    builder?.close();
    view.close();
  };
}
