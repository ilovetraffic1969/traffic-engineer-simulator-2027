import { applyDesign, costOf, isUsable, phaseProblems, startingDesign } from '../game/design';
import type { Level } from '../game/level';
import { roadNames } from '../game/names';
import { savedDesign, saveDesign, saveStars } from '../game/save';
import { flowDelay, score, stepsIn, type Result } from '../game/scoring';
import type { Network } from '../road/network';
import { Simulation, STEP_SECONDS } from '../sim/simulation';
import { MapView } from '../view/map-view';
import { BuildPanel, turnsFrom, type BuildState } from './build-panel';
import { openDialog } from './dialog';
import { button, choices, el, money } from './dom';
import { everyFrame, Player } from './player';
import { clock } from './test-track';

const SPEEDS: [string, number][] = [['1×', 1], ['2×', 2], ['4×', 4], ['8×', 8]];

export const stars = (n: number): HTMLElement =>
  el('span', { class: 'stars', role: 'img', 'aria-label': `${n} of 3 stars` }, el('span', {}, '★'.repeat(n)), '☆'.repeat(3 - n));

/** Plays one level: brief, watch, build, run, results. */
export function levelScreen(root: HTMLElement, level: Level, leave: () => void): () => void {
  const start = startingDesign(level.layout);
  const saved = savedDesign(level.id);
  const returning = isUsable(level, saved);
  const state: BuildState = { design: structuredClone(returning ? saved : start), phase: 0 };
  const original = applyDesign(level.layout, start);
  const name = roadNames(original);
  const last = stepsIn(level);
  const player = new Player();
  player.speed = 2;
  let mode: 'watch' | 'build' | 'run' = 'watch';
  let live: (() => void) | undefined;

  const canvas = el('canvas', { 'aria-label': 'Map of the junction, seen from above' });
  const caption = el('p', { class: 'caption' });
  const panel = el('section', { class: 'panel', 'aria-label': 'Controls' });
  root.replaceChildren(
    el('div', { class: 'level' },
      el('header', {}, button('Levels', leave), el('h1', {}, level.title), button('Brief', () => brief())),
      el('div', { class: 'map' }, canvas, caption),
      panel,
    ),
  );
  const view = new MapView(canvas);

  /** The brief, before the first look and whenever the player asks for it. */
  function brief(first = false): void {
    const wasPlaying = player.playing;
    player.playing = false;
    const resume = (): void => void (player.playing = wasPlaying);
    openDialog(
      level.title,
      [
        ...level.story.map((t) => el('p', {}, t)),
        ...(level.rules.length > 0 ? [el('h3', {}, 'Local rules'), el('ul', {}, ...level.rules.map((t) => el('li', {}, t)))] : []),
        el('h3', {}, 'What the council wants'),
        goalList(),
      ],
      first
        ? [...(returning ? [{ label: 'Go to my design', run: build }] : []), { label: 'Watch rush hour', main: true, run: () => (player.playing = true) }]
        : [{ label: 'Back to it', main: true, run: resume }],
      first ? () => (player.playing = true) : resume,
    );
  }

  function goalList(): HTMLElement {
    const { goals, budget } = level;
    const great = [
      ...(goals.great.delay === undefined ? [] : [`cut the average delay to ${goals.great.delay} s`]),
      ...(goals.great.cost === undefined ? [] : [`spend no more than ${money(goals.great.cost)}`]),
    ].join(', or ');
    const row = (n: number, text: string): HTMLElement => el('li', {}, stars(n), el('span', {}, text));
    return el('ul', { class: 'goals' },
      row(1, `An average delay of ${goals.delay} s or less, no road over ${goals.roadDelay} s, and a cost of ${money(budget)} or less`),
      row(2, `Also, no more than ${goals.nearMisses} near misses`),
      row(3, `Also, ${great}`),
    );
  }

  function startSim(network: Network): void {
    player.load(new Simulation(network));
    view.show(network);
    view.onTap = undefined;
  }

  function meters(): { root: HTMLElement; update: () => void } {
    const time = el('strong');
    const delay = el('strong');
    const misses = el('strong');
    const box = (label: string, value: HTMLElement, goal: string): HTMLElement => el('div', { class: 'meter' }, el('span', {}, label), value, el('small', {}, goal));
    return {
      root: el('div', { class: 'meters' },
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

  function playControls(): HTMLElement {
    const pause = button('Pause', () => {
      player.playing = !player.playing;
      pause.textContent = player.playing ? 'Pause' : 'Play';
    });
    return el('div', { class: 'row' }, pause, choices('Speed', SPEEDS, player.speed, (v) => (player.speed = v)));
  }

  function watch(): void {
    mode = 'watch';
    startSim(original);
    const m = meters();
    live = m.update;
    caption.textContent = 'This is the junction today.';
    panel.replaceChildren(
      el('div', { class: 'scroll' }, m.root, playControls(), el('p', { class: 'soft' }, 'Yellow triangles mark near misses. When you have seen enough, fix it.')),
      el('div', { class: 'actions' }, button('Fix this junction', build, { class: 'main' })),
    );
  }

  function build(): void {
    mode = 'build';
    live = undefined;
    player.load(undefined);
    player.playing = true;
    caption.textContent = '';
    const junction = original.junctions[0]!;
    const cost = el('span', { class: 'cost' });
    const problems = el('ul', { class: 'problems', role: 'status' });
    const go = button('Run rush hour', run, { class: 'main' });

    const changed = (): void => {
      const control = state.design[junction.id]!;
      const spent = costOf(level, state.design);
      const over = spent > level.budget;
      cost.replaceChildren(el('strong', { class: over ? 'bad' : '' }, money(spent)), ` of ${money(level.budget)}`);
      const list = control.kind === 'lights' ? phaseProblems(junction, control.phases, name) : [];
      go.disabled = list.length > 0;
      if (over) list.push(`This is ${money(spent - level.budget)} over budget, so it cannot earn a star.`);
      problems.replaceChildren(...list.slice(0, 2).map((t) => el('li', {}, t)));
      draw();
      saveDesign(level.id, state.design);
    };
    /** Draws from the parts of the design that work, even while it is unfinished. */
    const draw = (): void => {
      const control = state.design[junction.id]!;
      if (control.kind === 'stop-signs') return view.show(applyDesign(level.layout, state.design), { closeUp: junction });
      const go = new Set(control.phases[state.phase]?.go);
      const bare = applyDesign(level.layout, { ...state.design, [junction.id]: { kind: 'stop-signs', stops: [] } });
      const open = bare.junctions[0]!;
      const ids = open.legs.flatMap((l) => turnsFrom(l, open)).filter((t) => go.has(t.id)).map((t) => t.id);
      view.show(bare, {
        closeUp: junction,
        go: true,
        paths: open.connectors.filter((c) => ids.includes(`${c.from.road.id}>${c.to.road.id}`)),
        lights: (m) => (go.has(m) ? 'green' : 'red'),
      });
    };
    const controls = new BuildPanel(level, junction, name, state, changed);
    view.onTap = (leg) => leg && controls.tap(leg.road.id);
    panel.replaceChildren(
      el('div', { class: 'scroll' }, controls.root),
      problems,
      el('div', { class: 'actions' },
        cost,
        button('Start over', () =>
          openDialog('Start over?', [el('p', {}, 'This puts back the junction as it was on day one. Your stars are safe.')], [
            { label: 'Keep my design' },
            { label: 'Start over', main: true, run: () => ((state.design = structuredClone(start)), (state.phase = 0), (state.drafts = undefined), build()) },
          ]),
        ),
        go,
      ),
    );
    changed();
  }

  function run(): void {
    mode = 'run';
    startSim(applyDesign(level.layout, state.design));
    player.playing = true;
    const m = meters();
    live = m.update;
    caption.textContent = '';
    panel.replaceChildren(
      el('div', { class: 'scroll' }, m.root, playControls()),
      el('div', { class: 'actions' }, button('Stop and change it', build), button('Skip to the result', () => player.sim!.advance(last - player.sim!.step))),
    );
  }

  function finish(): void {
    const result = score(level, state.design, player.sim!, name);
    saveStars(level.id, result.stars);
    player.playing = false;
    live = undefined;
    panel.replaceChildren(
      el('div', { class: 'scroll' }, resultTable(result), el('p', {}, result.hint)),
      el('div', { class: 'actions' }, button('Run it again', run), button('Change the design', build, { class: 'main' })),
    );
    openDialog(
      ['Back to the drawing board', 'It works, mostly', 'The council is pleased', 'The council is speechless'][result.stars]!,
      [el('p', { class: 'big' }, stars(result.stars)), resultTable(result), el('p', {}, result.hint)],
      [{ label: 'Levels', run: leave }, { label: 'See the map' }, { label: result.stars === 3 ? 'Try another design' : 'Change the design', main: true, run: build }],
    );
  }

  function resultTable({ gridlock, delay, worst, nearMisses, cost, met }: Result): HTMLElement {
    const row = (label: string, value: string, goal: string, ok: boolean): HTMLElement =>
      el('tr', {}, el('th', { scope: 'row' }, label), el('td', {}, value), el('td', { class: 'soft' }, goal), el('td', { class: ok ? 'good' : 'bad' }, ok ? '✓ Met' : '✕ Missed'));
    const { great, roadDelay } = level.goals;
    const target = [...(great.delay === undefined ? [] : [`${great.delay} s delay`]), ...(great.cost === undefined ? [] : [money(great.cost)])].join(' or ');
    return el('table', {},
      el('tbody', {},
        row('Flow', gridlock ? 'Gridlock' : `${delay} s average delay`, `${level.goals.delay} s or less`, met.delay),
        row('Slowest road', `${name(worst.road)}, ${worst.delay} s`, `${roadDelay} s or less`, met.roadDelay),
        row('Safety', `${nearMisses} near miss${nearMisses === 1 ? '' : 'es'}`, `${level.goals.nearMisses} or fewer`, met.nearMisses),
        row('Cost', money(cost), `${money(level.budget)} or less`, met.budget),
        row('Last star', met.great ? 'Beaten' : 'Not yet', target, met.great),
      ),
    );
  }

  watch();
  player.playing = false;
  brief(true);
  let meterAge = 1;
  const stop = everyFrame((elapsed) => {
    player.tick(elapsed, last);
    view.draw(player.sim, player.blend);
    const { sim } = player;
    meterAge += elapsed;
    if (live && meterAge > 0.2) {
      meterAge = 0;
      live();
    }
    if (!sim || !live || (sim.step < last && sim.status === 'running')) return;
    live();
    if (mode === 'run') finish();
    else caption.textContent = sim.status === 'gridlock' ? 'Gridlock. Nobody can move.' : `That was ${Math.round((last * STEP_SECONDS) / 60)} minutes of rush hour.`;
  });
  return () => {
    stop();
    view.close();
  };
}
