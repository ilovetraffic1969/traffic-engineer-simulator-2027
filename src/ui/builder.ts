import { applyLive, costOf, FIRST_GREEN, phaseProblems, startingDesign, type Control, type Design } from '../game/design';
import type { Level } from '../game/level';
import { lightPlans, phaseName, roadsIn, waitingByTurn, type LightPlan } from '../game/plans';
import { MAX_GREEN, MAX_PHASES, MIN_GREEN } from '../road/layout';
import type { Connector, Junction, Leg, Network } from '../road/network';
import { CHANGE_SECONDS, LiveSignals, movementId, movementOf } from '../road/signals';
import { allTurns, wouldHit, type Turn } from '../road/turns';
import { STEP_SECONDS, type Simulation } from '../sim/simulation';
import type { Hit, MapView } from '../view/map-view';
import { openDialog } from './dialog';
import { button, el, money, toggle } from './dom';
import { lightsIcon, phaseIcon, stopSignIcon } from './icons';
import { SECONDS_STEP, Timeline } from './timeline';
import { chipKey, TurnChips } from './turn-chips';

type Lights = Extract<Control, { kind: 'lights' }>;
type Stops = Extract<Control, { kind: 'stop-signs' }>;

export interface BuildState {
  design: Design;
  /** Lights and signs set aside, so that switching and back loses no work. */
  drafts: Partial<Record<string, { 'stop-signs'?: Stops; lights?: Lights }>>;
}

/** Slower than this, in meters per second, a car counts as waiting. */
export const CRAWLING = 1.5;

/** Maps lower than this, in points, have no room for both arrows and a message. */
const SMALL_MAP = 480;

/**
 * Changes a junction while traffic keeps moving through it: tap a road for its
 * menu, or drag tools onto the map. With lights, stop them at one green to say
 * who goes on it, using the arrows on the map.
 */
export class Builder {
  /** The toolbox, and the lights' timing. Goes in the panel. */
  readonly root = el('div', { class: 'build' });
  /** Menus and messages. Goes over the map. */
  readonly over = el('div', { class: 'over' });
  /** What the tips are pointing at. A menu or a drag points elsewhere for a while. */
  private hinted: Hit | undefined;
  private menu: { hit: Hit; box: HTMLElement; at: string } | undefined;
  /** The arrows on the map, while the lights are held. */
  private chips: { junction: Junction; turns: TurnChips } | undefined;
  private cancelDrag: (() => void) | undefined;
  private timeline: Timeline | undefined;
  /** The turn the player is being asked about, because it would crash. */
  private question: string | undefined;
  private message: HTMLElement | undefined;
  private sayTimer = 0;

  constructor(
    private readonly level: Level,
    private readonly network: Network,
    private readonly view: MapView,
    private readonly name: (roadId: string) => string,
    private readonly state: BuildState,
    private readonly sim: () => Simulation,
    private readonly changed: () => void,
  ) {
    view.onTap = (hit) => this.tap(hit);
  }

  /** Puts the player's design on the roads. Call once, when everything is ready. */
  start(): void {
    this.apply();
  }

  set hint(hit: Hit | undefined) {
    this.hinted = hit;
    if (!this.menu) this.view.glow = hit;
  }

  /** Called every frame. */
  tick(): void {
    const { lights } = this.junction;
    if (lights) this.timeline?.tick(lights, this.now);
    if (this.menu && this.menu.at !== this.menuAt) this.place();
    if (this.chips) {
      const { junction, turns } = this.chips;
      turns.place();
      turns.counts(waitingByTurn(junction, this.waitingTurns(junction)));
    }
  }

  problems(): string[] {
    return this.network.junctions.flatMap((j) => {
      const control = this.state.design[j.id]!;
      return control.kind === 'lights' ? phaseProblems(j, control.phases, this.name) : [];
    });
  }

  close(): void {
    this.cancelDrag?.();
    this.view.onTap = undefined;
    this.view.onStroke = undefined;
    this.view.flow = undefined;
    clearTimeout(this.sayTimer);
  }

  private get now(): number {
    return this.sim().step * STEP_SECONDS;
  }

  /** The junction whose timing is in the panel: the last one touched. */
  private get junction(): Junction {
    return this.menu?.hit.junction ?? this.lastTouched ?? this.network.junctions[0]!;
  }
  private lastTouched: Junction | undefined;

  private control(j: Junction): Control {
    return this.state.design[j.id]!;
  }

  /** Which green the lights are being held at, if any. */
  private held(j: Junction): number | undefined {
    return j.lights instanceof LiveSignals ? j.lights.held : undefined;
  }

  /** Where each car that is waiting at this junction wants to go. */
  private *waitingTurns(j: Junction): Generator<string> {
    for (const c of this.sim().cars) {
      if (c.v >= CRAWLING) continue;
      const next = c.route.segments[c.part + 1] as Connector | undefined;
      if (next && j.connectors.includes(next)) yield movementOf(next);
    }
  }

  /** Puts the design onto the live roads and shows it everywhere. */
  private apply(): void {
    applyLive(this.network, this.state.design, this.now);
    this.view.refresh();
    this.render();
    this.changed();
  }

  // Tools

  private use(j: Junction, control: Control): void {
    const before = this.control(j);
    const drafts = (this.state.drafts[j.id] ??= {});
    if (before.kind === 'lights') drafts.lights = before;
    else drafts['stop-signs'] = before;
    this.state.design[j.id] = control;
    this.lastTouched = j;
    this.closeMenu();
    this.say('');
    this.apply();
  }

  private useSigns(j: Junction): void {
    if (this.control(j).kind === 'stop-signs') return;
    const start = startingDesign(this.level.layout)[j.id]!;
    this.use(j, this.state.drafts[j.id]?.['stop-signs'] ?? (start.kind === 'stop-signs' ? start : { kind: 'stop-signs', stops: [] }));
  }

  private useLights(j: Junction): void {
    if (this.control(j).kind === 'lights') return this.choosePlan(j);
    const draft = this.state.drafts[j.id]?.lights;
    if (draft) this.use(j, draft);
    else this.choosePlan(j);
  }

  /** Offers ready-made ways to run the lights, each with a reason to pick it. */
  private choosePlan(j: Junction): void {
    this.closeMenu();
    const has = this.control(j).kind === 'lights';
    const pick = (plan: LightPlan): void => {
      this.use(j, { kind: 'lights', phases: plan.phases });
      (j.lights as LiveSignals).hold(undefined, this.now);
      this.render();
    };
    const card = (plan: LightPlan, close: () => void): HTMLElement => {
      const cost = costOf(this.level, { ...this.state.design, [j.id]: { kind: 'lights', phases: plan.phases } });
      const over = cost > this.level.budget;
      return button(
        el(
          'span',
          {},
          el('strong', {}, plan.title),
          el(
            'span',
            { class: 'steps' },
            ...plan.phases.map((p, i) => el('span', {}, phaseIcon(j, p.go), el('small', {}, `${i + 1}. ${phaseName(j, p.go, this.name)}`))),
          ),
          el('span', {}, plan.about),
          el('small', { class: over ? 'bad' : '' }, `Brings your total to ${money(cost)}${over ? ', which is over budget' : ''}`),
        ),
        () => {
          close();
          pick(plan);
        },
        { class: 'plan' },
      );
    };
    openDialog(
      'Who goes when?',
      (close) => [
        el('p', {}, `Lights take turns. Each picture is one green, and the lines show who may go. ${has ? 'Picking one replaces the lights you have now.' : 'Pick a plan to start from. You can change anything later.'}`),
        ...lightPlans(j, FIRST_GREEN).map((p) => card(p, close)),
      ],
      [{ label: has ? 'Keep mine' : 'Not now' }],
    );
  }

  private setSign(j: Junction, leg: Leg, on: boolean): void {
    this.useSigns(j);
    const control = this.control(j) as Stops;
    const { id } = leg.road;
    if (control.stops.includes(id) === on) return;
    control.stops = on ? [...control.stops, id].sort() : control.stops.filter((s) => s !== id);
    this.apply();
  }

  // Who goes on each green

  private tap(hit: Hit | undefined): void {
    if (!hit) return this.closeMenu();
    const { junction: j, leg } = hit;
    if (this.control(j).kind === 'lights') {
      if (this.held(j) === undefined) this.hold(j, j.lights!.at(this.now).phase);
      else if (!this.question) this.say('Tap an arrow to let those cars go, or to stop them.');
    } else if (this.menu && this.menu.hit.leg === leg) this.closeMenu();
    else this.openMenu(hit);
  }

  /** Stops the lights at one green, or lets them run on. */
  private hold(j: Junction, phase: number | undefined): void {
    this.closeMenu();
    this.say('');
    this.lastTouched = j;
    (j.lights as LiveSignals).hold(phase, this.now);
    this.render();
  }

  private toggleTurn(j: Junction, id: string): void {
    const phase = (this.control(j) as Lights).phases[this.held(j)!]!;
    this.say('');
    if (phase.go.includes(id)) return this.setGo(phase, phase.go.filter((m) => m !== id));
    if (wouldHit(j, id, phase.go).length > 0) this.ask(j, id);
    else this.setGo(phase, [...phase.go, id]);
  }

  /** Shows the crash, and offers both ways out of it. */
  private ask(j: Junction, id: string): void {
    const { phases } = this.control(j) as Lights;
    const phase = phases[this.held(j)!]!;
    const blocking = wouldHit(j, id, phase.go);
    const paths = (ids: string[]): Connector[] => j.connectors.filter((c) => ids.includes(movementOf(c)));
    const roads = roadsIn(j, blocking.map((m) => m.split('>')[0]!), this.name);
    this.say(
      `Those cars would crash into ${roads.join(' and ')}.`,
      button('Stop the others', () => (this.say(''), this.setGo(phase, [...phase.go.filter((m) => !blocking.includes(m)), id]))),
      phases.length < MAX_PHASES && button(`Give them their own green, ${this.phasePrice(phases.length)}`, () => this.addPhase(j, [id])),
      button('Never mind', () => (this.say(''), this.render()), { class: 'plain' }),
    );
    this.question = id;
    this.showGreen(j, blocking);
    this.view.flow = { go: paths(phase.go.filter((m) => !blocking.includes(m))), clash: paths([id, ...blocking]) };
  }

  private setGo(phase: Lights['phases'][number], go: string[]): void {
    phase.go = go;
    this.apply();
  }

  private phasePrice(have: number): string {
    return have < 2 ? 'free' : `+${money(this.level.costs.extraPhase)}`;
  }

  private addPhase(j: Junction, go: string[]): void {
    const { phases } = this.control(j) as Lights;
    phases.push({ seconds: MIN_GREEN, go });
    this.apply();
    this.hold(j, phases.length - 1);
    this.say(go.length > 0 ? 'This is their new green. Tap any other arrows that can go with them.' : 'A new green, with nobody on it yet. Tap the arrows that should go.');
  }

  private drawTurn(from: Leg, to: Leg, j: Junction): void {
    if (this.held(j) === undefined) return;
    const id = movementId(from.road.id, to.road.id);
    if (!allTurns(j).some((t) => t.id === id)) return this.say('Cars cannot make that turn here.');
    const { go } = (this.control(j) as Lights).phases[this.held(j)!]!;
    if (go.includes(id)) this.say('Those cars already go. Tap their arrow to stop them.');
    else this.toggleTurn(j, id);
  }

  /** Puts the arrows on the map and shows the paths, while the lights are held. */
  private showGreen(j: Junction, blocking: readonly string[] = []): void {
    const control = this.control(j);
    const held = this.held(j);
    if (this.chips && (held === undefined || this.chips.junction !== j)) {
      this.chips.turns.root.remove();
      this.chips = undefined;
    }
    // One finger draws only while there is something to draw. Otherwise it moves the map.
    this.view.onStroke = held === undefined ? undefined : (from, to, junction) => this.drawTurn(from, to, junction);
    this.view.flow = undefined;
    if (held === undefined || control.kind !== 'lights') return;
    if (!this.chips) {
      const turns = new TurnChips(j, this.view, this.name, (turn: Turn) => {
        if (!this.view.justDragged) this.toggleTurn(j, turn.id);
      });
      this.view.shareFingers(turns.root, (e) => turns.hitOf(e));
      this.chips = { junction: j, turns };
      this.over.prepend(turns.root);
    }
    const { go } = control.phases[held]!;
    this.chips.turns.update(go, blocking);
    this.chips.turns.place();
    this.view.flow = { go: j.connectors.filter((c) => go.includes(movementOf(c))), clash: [] };
  }

  // The panel

  /** Builds the controls again, keeping the keyboard's place in them. */
  private render(): void {
    this.cancelDrag?.();
    const keep = [this.root, this.over].find((r) => r.contains(document.activeElement));
    const key = keep && (document.activeElement as HTMLElement).dataset.key;
    const j = this.junction;
    const control = this.control(j);
    this.root.classList.toggle('holding', this.held(j) !== undefined);
    const { tools, costs } = this.level;
    this.timeline = undefined;
    this.root.replaceChildren(
      el(
        'div',
        { class: control.kind === 'lights' ? 'toolbox small' : 'toolbox' },
        control.kind !== 'lights' && el('span', { class: 'soft' }, 'Drag onto the map:'),
        tools.includes('stop-signs') && this.tool('Stop sign', money(costs.addStopSign), stopSignIcon, (hit) => (hit.leg ? this.setSign(hit.junction, hit.leg, true) : this.say('Drop it on the road that should stop.'))),
        tools.includes('lights') && this.tool('Traffic lights', money(costs.lights), lightsIcon, (hit) => this.useLights(hit.junction)),
      ),
      ...(control.kind === 'lights' ? this.timing(j, control) : []),
    );
    if (this.menu) this.fillMenu();
    this.showGreen(j);
    if (this.question) this.ask(j, this.question);
    if (keep && key) [...keep.querySelectorAll<HTMLElement>('[data-key]')].find((e) => e.dataset.key === key)?.focus({ preventScroll: true });
  }

  /** Something to pick up and drop on the map. */
  private tool(label: string, price: string, icon: () => SVGSVGElement, drop: (hit: Hit) => void): HTMLElement {
    let ghost: HTMLElement | undefined;
    let finger = 0;
    const put = (e: PointerEvent): void => void (ghost!.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`);
    const end = (): void => {
      ghost?.remove();
      ghost = undefined;
      this.cancelDrag = undefined;
      this.view.glow = this.hinted;
    };
    const chip = el(
      'button',
      {
        type: 'button',
        class: 'tool',
        'data-key': label,
        onpointerdown: (e) => {
          const p = e as PointerEvent;
          if (this.cancelDrag) return;
          finger = p.pointerId;
          this.cancelDrag = end;
          chip.setPointerCapture(finger);
          ghost = el('div', { class: 'ghost' }, icon());
          document.body.append(ghost);
          put(p);
        },
        onpointermove: (e) => {
          const p = e as PointerEvent;
          if (!ghost || p.pointerId !== finger) return;
          put(p);
          this.view.glow = this.view.hitAt(p.clientX, p.clientY);
        },
        onpointerup: (e) => {
          const p = e as PointerEvent;
          if (!ghost || p.pointerId !== finger) return;
          const hit = this.view.hitAt(p.clientX, p.clientY);
          end();
          this.closeMenu();
          if (hit) drop(hit);
          else this.say(`Drag the ${label.toLowerCase()} onto the map, or tap a road for its menu.`);
        },
        onpointercancel: end,
      },
      icon(),
      el('span', {}, label, el('small', {}, price)),
    );
    return chip;
  }

  private timing(j: Junction, control: Lights): Node[] {
    const { phases } = control;
    // Asked for each time, because every change makes new lights.
    const lights = (): LiveSignals => j.lights as LiveSignals;
    const { held } = lights();
    this.timeline = new Timeline(
      j,
      phases,
      (i) => phaseName(j, phases[i]!.go, this.name),
      held,
      (i) => {
        this.hold(j, held === i ? undefined : i);
      },
      () => {
        // The bar is being dragged, so change the lights but leave the bar alone.
        applyLive(this.network, this.state.design, this.now);
        this.changed();
        const total = this.root.querySelector('.total');
        if (total) total.textContent = this.total(phases);
        const seconds = this.root.querySelector('.seconds');
        if (seconds && held !== undefined) seconds.textContent = `${phases[held]!.seconds} s`;
      },
    );
    if (held === undefined) {
      return [
        this.timeline.root,
        el('p', { class: 'soft' }, 'Tap a part of the bar to choose who goes then. ', el('span', { class: 'total' }, this.total(phases))),
        el('div', { class: 'row' }, button('Pick another plan', () => this.choosePlan(j), { 'data-key': 'plan' }), this.level.tools.includes('stop-signs') && button('Back to stop signs', () => this.useSigns(j), { 'data-key': 'signs' })),
      ];
    }
    const phase = phases[held]!;
    const time = (by: number): HTMLElement =>
      button(
        by < 0 ? '−' : '+',
        () => {
          phase.seconds = Math.min(MAX_GREEN, Math.max(MIN_GREEN, phase.seconds + by));
          this.apply();
        },
        { class: 'step', 'data-key': `time${by}`, 'aria-label': by < 0 ? 'Less green time' : 'More green time', 'aria-disabled': String(phase.seconds === (by < 0 ? MIN_GREEN : MAX_GREEN)) },
      );
    return [
      this.timeline.root,
      el('p', {}, 'Who goes on this green? ', el('strong', {}, phaseName(j, phase.go, this.name))),
      el('div', { class: 'answers' }, chipKey()),
      el(
        'div',
        { class: 'held' },
        time(-SECONDS_STEP),
        el('output', { class: 'seconds' }, `${phase.seconds} s`),
        time(SECONDS_STEP),
        button('Done', () => this.hold(j, undefined), { class: 'main', 'data-key': 'release' }),
      ),
      el(
        'div',
        { class: 'row' },
        phases.length < MAX_PHASES && button(`Add a green, ${this.phasePrice(phases.length)}`, () => this.addPhase(j, []), { 'data-key': 'add' }),
        phases.length > 2 &&
          button(
            'Remove this green',
            () => {
              this.hold(j, undefined);
              phases.splice(held, 1);
              this.apply();
            },
            { 'data-key': 'remove' },
          ),
      ),
    ];
  }

  private total(phases: Lights['phases']): string {
    return `One full turn takes ${phases.reduce((n, p) => n + p.seconds + CHANGE_SECONDS, 0)} s.`;
  }

  // Menus and messages over the map

  private openMenu(hit: Hit): void {
    this.closeMenu();
    if (hit.leg && hit.leg.arriving.length === 0) return this.say('No cars come in on this road.');
    this.lastTouched = hit.junction;
    this.say('');
    this.menu = { hit, at: '', box: el('div', { class: 'menu', role: 'dialog', 'aria-label': 'Change this road' }) };
    this.over.append(this.menu.box);
    this.view.glow = hit;
    this.render();
  }

  closeMenu(): void {
    const { menu } = this;
    this.menu = undefined;
    this.view.glow = this.hinted;
    menu?.box.remove();
  }

  private fillMenu(): void {
    const { hit, box } = this.menu!;
    const { junction: j, leg } = hit;
    const control = this.control(j);
    const { tools, costs } = this.level;
    if (control.kind === 'lights') return this.closeMenu();
    const swap =
      tools.includes('lights') &&
      button(
        el('span', { class: 'choice' }, lightsIcon(), el('span', {}, 'Put in traffic lights', el('small', {}, `For the whole junction, ${money(costs.lights)}`))),
        () => this.useLights(j),
        { 'data-key': 'swap' },
      );
    box.replaceChildren(
      el('div', { class: 'menu-title' }, leg ? this.roadTitle(j, leg) : el('strong', {}, 'The whole junction'), button('✕', () => this.closeMenu(), { class: 'plain', 'aria-label': 'Close' })),
      ...(leg ? this.signChoices(j, leg, control) : [el('p', { class: 'soft' }, 'Tap a road to change its sign.')]),
      ...(swap ? [swap] : []),
    );
    this.place();
  }

  private roadTitle(j: Junction, leg: Leg): HTMLElement {
    const start = leg.road.from === j.id ? leg.road.to : leg.road.from;
    const cars = this.level.layout.traffic.filter((t) => t.from === start).reduce((n, t) => n + t.perHour, 0);
    const sim = this.sim();
    const waiting = sim.cars.filter((c) => leg.arriving.includes(c.route.segments[c.part] as never) && c.v < CRAWLING).length;
    return el('strong', {}, this.name(leg.road.id), el('small', {}, [cars > 0 ? `${cars.toLocaleString('en-US')} cars an hour` : '', `${waiting} waiting`].filter(Boolean).join(', ')));
  }

  private signChoices(j: Junction, leg: Leg, control: Stops): Node[] {
    const stops = control.stops.includes(leg.road.id);
    const pick = (on: boolean): void => {
      this.closeMenu();
      this.setSign(j, leg, on);
    };
    return [
      el(
        'div',
        { class: 'group wide' },
        toggle(el('span', { class: 'choice' }, stopSignIcon(), 'Stop'), stops, () => pick(true), { 'data-key': 'stop' }),
        toggle('Keep going', !stops, () => pick(false), { 'data-key': 'go' }),
      ),
    ];
  }

  /** Beside the road it is about, but always fully on the map. */
  private place(): void {
    const { hit, box } = this.menu!;
    this.menu!.at = this.menuAt;
    const at = this.view.placeOf(hit);
    const middle = this.view.placeOf({ junction: hit.junction });
    const { clientWidth: width, clientHeight: height } = this.over;
    const gap = 30;
    const right = at.x >= middle.x;
    const x = right ? at.x + gap : at.x - gap - box.offsetWidth;
    const below = at.y > middle.y + 10;
    // On a narrow map there is no room beside it, so go above or below.
    const fits = x >= 8 && x + box.offsetWidth <= width - 8;
    const left = fits ? x : Math.max(8, Math.min(width - box.offsetWidth - 8, at.x - box.offsetWidth / 2));
    const y = fits ? at.y - box.offsetHeight / 2 : below ? at.y - gap - box.offsetHeight : at.y + gap;
    box.style.left = `${left}px`;
    box.style.top = `${Math.max(8, Math.min(height - box.offsetHeight - 8, y))}px`;
  }

  /** Changes whenever the map moves or its size does. */
  private get menuAt(): string {
    const { x, y } = this.view.placeOf(this.menu!.hit);
    return `${this.over.clientWidth}x${this.over.clientHeight} ${x} ${y}`;
  }

  /** A short message over the map. It goes away by itself, unless it offers something to press. */
  say(text: string, ...actions: (HTMLElement | false)[]): void {
    this.question = undefined;
    this.message?.remove();
    clearTimeout(this.sayTimer);
    if (!text) return;
    const box = el('div', { class: 'say', role: 'status' }, el('span', {}, text), ...actions);
    this.message = box;
    // A small map has no room beside the arrows, so it goes in the panel.
    const answers = this.root.querySelector('.answers');
    if (answers && this.over.clientHeight < SMALL_MAP) answers.append(box);
    else this.over.append(box);
    if (actions.length === 0) this.sayTimer = window.setTimeout(() => box.remove(), 6000);
  }
}
