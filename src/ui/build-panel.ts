import { costOf, defaultLights, type Control, type Design } from '../game/design';
import type { Level } from '../game/level';
import { MAX_GREEN, MAX_PHASES, MIN_GREEN } from '../road/layout';
import type { Junction, Leg } from '../road/network';
import { CHANGE_SECONDS, movementOf } from '../road/signals';
import { arrow, button, el, money, toggle } from './dom';

const SECONDS_STEP = 5;

type Lights = Extract<Control, { kind: 'lights' }>;
type Stops = Extract<Control, { kind: 'stop-signs' }>;

interface Drafts {
  'stop-signs': Stops;
  lights: Lights;
}

export interface BuildState {
  design: Design;
  /** The phase being edited. */
  phase: number;
  /** Kept so that switching tools and back does not lose any work. */
  drafts?: Drafts | undefined;
}

interface Turn {
  id: string;
  to: string;
  angle: number;
}

/** Each way out from a road, from the far left turn to the far right. */
export function turnsFrom(leg: Leg, junction: Junction): Turn[] {
  const turns = new Map<string, Turn>();
  for (const c of junction.connectors) {
    if (leg.arriving.includes(c.from)) turns.set(c.to.road.id, { id: movementOf(c), to: c.to.road.id, angle: c.turn });
  }
  return [...turns.values()].sort((a, b) => a.angle - b.angle);
}

/** The controls for changing one junction. It edits a design and reports it. */
export class BuildPanel {
  readonly root = el('div', { class: 'build' });
  private readonly drafts: Drafts;

  constructor(
    private readonly level: Level,
    private readonly junction: Junction,
    private readonly name: (roadId: string) => string,
    private readonly state: BuildState,
    private readonly changed: () => void,
  ) {
    const control = this.control;
    this.drafts = state.drafts ??= {
      'stop-signs': control.kind === 'stop-signs' ? control : { kind: 'stop-signs', stops: [...(level.layout.stops.get(junction.id) ?? [])] },
      lights: control.kind === 'lights' ? control : defaultLights(junction),
    };
    this.render();
  }

  private get control(): Control {
    return this.state.design[this.junction.id]!;
  }

  /** A tap on a road does the most useful thing for the tool in hand. */
  tap(roadId: string): void {
    const leg = this.approaches().find((l) => l.road.id === roadId);
    if (!leg) return;
    const control = this.control;
    if (control.kind === 'stop-signs') flip(control.stops, [leg.road.id]);
    else flip(control.phases[this.state.phase]!.go, turnsFrom(leg, this.junction).map((t) => t.id));
    this.update();
  }

  private update(): void {
    this.changed();
    this.render();
  }

  /** Builds the controls again, keeping the player's place in them. */
  private render(): void {
    const focused = this.root.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.key : undefined;
    const control = this.control;
    this.root.replaceChildren(this.tools(control), ...(control.kind === 'stop-signs' ? this.stopSigns(control) : this.lights(control)));
    if (focused) [...this.root.querySelectorAll<HTMLElement>('[data-key]')].find((e) => e.dataset.key === focused)?.focus({ preventScroll: true });
  }

  private tools(control: Control): HTMLElement {
    const { level, junction, state } = this;
    const tool = (kind: Control['kind'], label: string): HTMLElement => {
      const cost = costOf(level, { ...state.design, [junction.id]: this.drafts[kind] });
      const text = el('span', {}, label, el('small', {}, cost === 0 ? 'No change' : money(cost)));
      return toggle(
        text,
        control.kind === kind,
        () => {
          state.design[junction.id] = this.drafts[kind];
          state.phase = 0;
          this.update();
        },
        { 'data-key': kind },
      );
    };
    return el(
      'div',
      { class: 'group wide', role: 'group', 'aria-label': 'What controls the junction' },
      level.tools.includes('stop-signs') && tool('stop-signs', 'Stop signs'),
      level.tools.includes('lights') && tool('lights', 'Traffic lights'),
    );
  }

  private approaches(): Leg[] {
    return this.junction.legs.filter((l) => l.arriving.length > 0);
  }

  private stopSigns(control: Stops): Node[] {
    const { costs } = this.level;
    return [
      el('p', { class: 'soft' }, `Tap a road to add or remove its sign. Adding one costs ${money(costs.addStopSign)}, removing one ${money(costs.removeStopSign)}.`),
      ...this.approaches().map((leg) => {
        const stops = control.stops.includes(leg.road.id);
        return el(
          'div',
          { class: 'approach' },
          this.approachName(leg),
          toggle(stops ? 'Stop' : 'No sign', stops, () => this.tap(leg.road.id), { 'data-key': leg.road.id, 'aria-label': `Stop sign on ${this.name(leg.road.id)}` }),
        );
      }),
    ];
  }

  private approachName(leg: Leg): HTMLElement {
    const start = leg.road.from === this.junction.id ? leg.road.to : leg.road.from;
    const cars = this.level.layout.traffic.filter((t) => t.from === start).reduce((n, t) => n + t.perHour, 0);
    return el('span', { class: 'name' }, this.name(leg.road.id), cars > 0 && el('small', {}, `${cars.toLocaleString('en-US')} cars an hour`));
  }

  private lights(control: Lights): Node[] {
    const { state, level } = this;
    const { phases } = control;
    state.phase = Math.min(state.phase, phases.length - 1);
    const phase = phases[state.phase]!;
    const number = state.phase + 1;
    const cycle = phases.reduce((n, p) => n + p.seconds + CHANGE_SECONDS, 0);
    const time = (by: number): HTMLElement => {
      const next = Math.min(MAX_GREEN, Math.max(MIN_GREEN, phase.seconds + by));
      return button(
        by < 0 ? '−' : '+',
        () => {
          phase.seconds = next;
          this.update();
        },
        { class: 'step', 'data-key': `time${by}`, 'aria-label': by < 0 ? 'Less green time' : 'More green time', 'aria-disabled': String(next === phase.seconds) },
      );
    };
    return [
      el(
        'div',
        { class: 'phases', role: 'group', 'aria-label': 'Phases' },
        ...phases.map((p, i) =>
          toggle(
            el('span', {}, `Phase ${i + 1}`, el('small', {}, `${p.seconds} s`)),
            i === state.phase,
            () => {
              state.phase = i;
              this.update();
            },
            { 'data-key': `phase${i}` },
          ),
        ),
        phases.length < MAX_PHASES &&
          button(
            el('span', {}, 'Add', el('small', {}, phases.length < 2 ? 'Free' : money(level.costs.extraPhase))),
            () => {
              phases.push({ seconds: MIN_GREEN, go: [] });
              state.phase = phases.length - 1;
              this.update();
            },
            { 'data-key': 'add', 'aria-label': 'Add a phase' },
          ),
      ),
      el('div', { class: 'approach' }, el('span', { class: 'name' }, 'Green for'), time(-SECONDS_STEP), el('output', { class: 'seconds' }, `${phase.seconds} s`), time(SECONDS_STEP)),
      el('p', { class: 'soft' }, `Who can go in phase ${number}? Tap a road on the map, or an arrow for just one turn.`),
      ...this.approaches().map((leg) =>
        el(
          'div',
          { class: 'approach' },
          this.approachName(leg),
          el(
            'div',
            { class: 'group' },
            ...turnsFrom(leg, this.junction).map((t) =>
              toggle(
                arrow(t.angle),
                phase.go.includes(t.id),
                () => {
                  flip(phase.go, [t.id]);
                  this.update();
                },
                { class: 'turn', 'data-key': t.id, 'aria-label': `${this.name(leg.road.id)} to ${this.name(t.to)}` },
              ),
            ),
          ),
        ),
      ),
      el(
        'div',
        { class: 'approach' },
        el('span', { class: 'soft' }, `The phases run in order. Once around takes ${cycle} s, with ${CHANGE_SECONDS} s to change after each one. Turning cars give way to others at green.`),
        phases.length > 2 &&
          button(
            `Remove phase ${number}`,
            () => {
              phases.splice(state.phase, 1);
              this.update();
            },
            { 'data-key': 'remove' },
          ),
      ),
    ];
  }
}

/** Turns all of these on, or all off if they were already on. */
function flip(list: string[], ids: string[]): void {
  const all = ids.every((id) => list.includes(id));
  for (const id of ids) {
    const at = list.indexOf(id);
    if (all) list.splice(at, 1);
    else if (at < 0) list.push(id);
  }
}
