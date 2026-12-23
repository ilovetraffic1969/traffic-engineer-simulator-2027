import { applyLive, defaultLights, phaseProblems, startingDesign, type Control, type Design } from '../game/design';
import type { Level, Tool } from '../game/level';
import { MAX_GREEN, MAX_PHASES, MIN_GREEN } from '../road/layout';
import type { Junction, Leg, Network } from '../road/network';
import { clashes, LiveSignals, movementId, movementOf, CHANGE_SECONDS } from '../road/signals';
import { STEP_SECONDS, type Simulation } from '../sim/simulation';
import type { Hit, MapView } from '../view/map-view';
import { arrow, button, el, money, toggle } from './dom';
import { lightsIcon, stopSignIcon } from './icons';
import { SECONDS_STEP, Timeline } from './timeline';

type Lights = Extract<Control, { kind: 'lights' }>;
type Stops = Extract<Control, { kind: 'stop-signs' }>;

export interface BuildState {
  design: Design;
  /** Lights and signs set aside, so that switching and back loses no work. */
  drafts: Partial<Record<string, { 'stop-signs'?: Stops; lights?: Lights }>>;
}

interface Turn {
  id: string;
  to: string;
  angle: number;
}

/** Each way out from a road, from the far left turn to the far right. */
function turnsFrom(leg: Leg, junction: Junction): Turn[] {
  const turns = new Map<string, Turn>();
  for (const c of junction.connectors) {
    if (leg.arriving.includes(c.from)) turns.set(c.to.road.id, { id: movementOf(c), to: c.to.road.id, angle: c.turn });
  }
  return [...turns.values()].sort((a, b) => a.angle - b.angle);
}

/** Slower than this, in meters per second, a car counts as waiting. */
export const CRAWLING = 1.5;

/**
 * Changes a junction while traffic keeps moving through it: tap a road for its
 * menu, drag tools onto the map, draw turns, and drag the lights' timing.
 */
export class Builder {
  /** The toolbox, and the lights' timing. Goes in the panel. */
  readonly root = el('div', { class: 'build' });
  /** Menus and messages. Goes over the map. */
  readonly over = el('div', { class: 'over' });
  /** What the tips are pointing at. A menu or a drag points elsewhere for a while. */
  private hinted: Hit | undefined;
  /** `holds` means the lights stopped only for this menu, and run on when it closes. */
  private menu: { hit: Hit; box: HTMLElement; holds: boolean; size: string } | undefined;
  private cancelDrag: (() => void) | undefined;
  private timeline: Timeline | undefined;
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
    view.onTap = (hit) => (hit && hit.leg !== this.menu?.hit.leg ? this.openMenu(hit) : hit && !this.menu ? this.openMenu(hit) : this.closeMenu());
    view.onStroke = (from, to, junction) => this.drawTurn(from, to, junction);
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
    if (this.menu && this.menu.size !== this.size) this.place();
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

  private heldPhase(j: Junction): number | undefined {
    return j.lights instanceof LiveSignals ? j.lights.held : undefined;
  }

  /** Puts the design onto the live roads and shows it everywhere. */
  private apply(): void {
    applyLive(this.network, this.state.design, this.now);
    this.view.refresh();
    this.render();
    this.changed();
  }

  // Tools

  private use(j: Junction, kind: Tool): void {
    const before = this.control(j);
    if (before.kind === kind) return;
    const drafts = (this.state.drafts[j.id] ??= {});
    if (before.kind === 'lights') drafts.lights = before;
    else drafts['stop-signs'] = before;
    const start = startingDesign(this.level.layout)[j.id]!;
    this.state.design[j.id] = kind === 'lights' ? (drafts.lights ?? defaultLights(j)) : (drafts['stop-signs'] ?? (start.kind === 'stop-signs' ? start : { kind: 'stop-signs', stops: [] }));
    this.lastTouched = j;
    this.apply();
  }

  private setSign(j: Junction, leg: Leg, on: boolean): void {
    this.use(j, 'stop-signs');
    const control = this.control(j) as Stops;
    const { id } = leg.road;
    if (control.stops.includes(id) === on) return;
    control.stops = on ? [...control.stops, id].sort() : control.stops.filter((s) => s !== id);
    this.apply();
  }

  /** Lets these turns go in the phase being held, or stops them. */
  private setTurns(j: Junction, ids: string[], on: boolean): void {
    const control = this.control(j) as Lights;
    const index = this.holdHere(j);
    this.say('');
    const phase = control.phases[index]!;
    const rest = phase.go.filter((m) => !ids.includes(m));
    const clash = on ? clashes(j, [...rest, ...ids])[0] : undefined;
    if (clash) {
      const [a, b] = clash.map((c) => c.from.road.id) as [string, string];
      const other = ids.includes(movementOf(clash[0])) ? b : a;
      const room = control.phases.length < MAX_PHASES;
      const price = control.phases.length < 2 ? 'free' : money(this.level.costs.extraPhase);
      return this.say(
        `That would send them into traffic from ${this.name(other)}.`,
        room ? button(`Give it its own phase, ${price}`, () => this.addPhase(j, ids), { class: 'main' }) : undefined,
      );
    }
    phase.go = on ? [...rest, ...ids] : rest;
    this.apply();
  }

  /** Holds the lights at the phase they are in, if they are running. */
  private holdHere(j: Junction): number {
    const lights = j.lights as LiveSignals;
    if (lights.held === undefined) lights.hold(lights.at(this.now).phase, this.now);
    return lights.held!;
  }

  private addPhase(j: Junction, go: string[]): void {
    this.say('');
    const control = this.control(j) as Lights;
    control.phases.push({ seconds: MIN_GREEN, go });
    this.apply();
    (j.lights as LiveSignals).hold(control.phases.length - 1, this.now);
    this.render();
  }

  private drawTurn(from: Leg, to: Leg, j: Junction): void {
    this.closeMenu();
    this.lastTouched = j;
    if (this.control(j).kind !== 'lights') {
      this.say(this.level.tools.includes('lights') ? 'Drawing turns works with traffic lights. Drag some onto the junction first.' : 'Tap a road to change its sign.');
      return;
    }
    const id = movementId(from.road.id, to.road.id);
    if (!turnsFrom(from, j).some((t) => t.id === id)) return this.say('Cars cannot make that turn here.');
    const phase = (this.control(j) as Lights).phases[this.holdHere(j)]!;
    this.setTurns(j, [id], !phase.go.includes(id));
  }

  // The panel

  /** Builds the controls again, keeping the keyboard's place in them. */
  private render(): void {
    this.cancelDrag?.();
    const keep = [this.root, this.over].find((r) => r.contains(document.activeElement));
    const key = keep && (document.activeElement as HTMLElement).dataset.key;
    const j = this.junction;
    const control = this.control(j);
    const { tools, costs } = this.level;
    this.timeline = undefined;
    this.root.replaceChildren(
      el(
        'div',
        { class: control.kind === 'lights' ? 'toolbox small' : 'toolbox' },
        control.kind !== 'lights' && el('span', { class: 'soft' }, 'Drag onto the map:'),
        tools.includes('stop-signs') && this.tool('Stop sign', money(costs.addStopSign), stopSignIcon, (hit) => (hit.leg ? this.setSign(hit.junction, hit.leg, true) : this.say('Drop it on the road that should stop.'))),
        tools.includes('lights') && this.tool('Traffic lights', money(costs.lights), lightsIcon, (hit) => this.use(hit.junction, 'lights')),
      ),
      ...(control.kind === 'lights' ? this.timing(j, control) : []),
    );
    if (this.menu) this.fillMenu();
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
      held,
      (i) => {
        this.closeMenu();
        lights().hold(held === i ? undefined : i, this.now);
        this.render();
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
      return [this.timeline.root, el('p', { class: 'soft' }, el('span', { class: 'total' }, this.total(phases)), ' Tap a phase to change who goes.')];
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
      el(
        'div',
        { class: 'held' },
        time(-SECONDS_STEP),
        el('output', { class: 'seconds' }, `${phase.seconds} s`),
        time(SECONDS_STEP),
        phases.length > 2 &&
          button(
            'Remove',
            () => {
              lights().hold(undefined, this.now);
              phases.splice(held, 1);
              this.apply();
            },
            { 'data-key': 'remove', 'aria-label': `Remove phase ${held + 1}` },
          ),
        button(
          'Let it run',
          () => {
            this.closeMenu();
            lights().hold(undefined, this.now);
            this.render();
          },
          { class: 'main', 'data-key': 'release' },
        ),
      ),
      el('p', { class: 'soft' }, `Holding phase ${held + 1}. Draw a line from road to road to let that turn go, or to stop it.`),
    ];
  }

  private total(phases: Lights['phases']): string {
    return `Once around: ${phases.reduce((n, p) => n + p.seconds + CHANGE_SECONDS, 0)} s.`;
  }

  // Menus and messages over the map

  private openMenu(hit: Hit): void {
    this.closeMenu();
    if (hit.leg && hit.leg.arriving.length === 0) return this.say('No cars come in on this road.');
    this.lastTouched = hit.junction;
    this.say('');
    const holds = !!hit.leg && this.control(hit.junction).kind === 'lights' && this.heldPhase(hit.junction) === undefined;
    if (holds) this.holdHere(hit.junction);
    this.menu = { hit, holds, size: '', box: el('div', { class: 'menu', role: 'dialog', 'aria-label': 'Change this road' }) };
    this.over.append(this.menu.box);
    this.view.glow = hit;
    this.render();
  }

  closeMenu(): void {
    const { menu } = this;
    this.menu = undefined;
    this.view.glow = this.hinted;
    if (!menu) return;
    menu.box.remove();
    const { lights } = menu.hit.junction;
    if (!menu.holds || !(lights instanceof LiveSignals)) return;
    lights.hold(undefined, this.now);
    this.render();
  }

  private fillMenu(): void {
    const { hit, box } = this.menu!;
    const { junction: j, leg } = hit;
    const control = this.control(j);
    const { tools, costs } = this.level;
    const swap =
      control.kind === 'lights'
        ? tools.includes('stop-signs') && button(el('span', { class: 'choice' }, stopSignIcon(), 'Back to stop signs'), () => this.use(j, 'stop-signs'), { 'data-key': 'swap' })
        : tools.includes('lights') &&
          button(
            el('span', { class: 'choice' }, lightsIcon(), el('span', {}, 'Put in traffic lights', el('small', {}, `For the whole junction, ${money(costs.lights)}`))),
            () => {
              this.closeMenu();
              this.use(j, 'lights');
            },
            { 'data-key': 'swap' },
          );
    box.replaceChildren(
      el('div', { class: 'menu-title' }, leg ? this.roadTitle(j, leg) : el('strong', {}, 'The whole junction'), button('✕', () => this.closeMenu(), { class: 'plain', 'aria-label': 'Close' })),
      ...(leg ? (control.kind === 'lights' ? this.lightChoices(j, leg, control) : this.signChoices(j, leg, control)) : [this.junctionNote(j)]),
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

  private junctionNote(j: Junction): HTMLElement {
    return el('p', { class: 'soft' }, this.control(j).kind === 'lights' ? 'Tap a road to choose who goes, or use the bar below to change the timing.' : 'Tap a road to change its sign.');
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

  private lightChoices(j: Junction, leg: Leg, control: Lights): Node[] {
    const now = this.heldPhase(j) ?? j.lights!.at(this.now).phase;
    const go = control.phases[now]?.go ?? [];
    const turns = turnsFrom(leg, j);
    const ids = turns.map((t) => t.id);
    const all = ids.every((id) => go.includes(id));
    return [
      el('p', { class: 'soft' }, `Who can go in phase ${now + 1}?`),
      el(
        'div',
        { class: 'group wide' },
        ...turns.map((t) =>
          toggle(arrow(t.angle), go.includes(t.id), () => this.setTurns(j, [t.id], !go.includes(t.id)), { class: 'turn', 'data-key': t.id, 'aria-label': `${this.name(leg.road.id)} to ${this.name(t.to)}` }),
        ),
        toggle('All', all, () => this.setTurns(j, ids, !all), { 'data-key': 'all' }),
      ),
      ...(control.phases.length < MAX_PHASES
        ? [
            button(
              el('span', {}, 'Its own phase', el('small', {}, control.phases.length < 2 ? 'Free' : money(this.level.costs.extraPhase))),
              () => {
                this.closeMenu();
                this.addPhase(j, ids);
              },
              { 'data-key': 'own' },
            ),
          ]
        : []),
    ];
  }

  /** Beside the road it is about, but always fully on the map. */
  private place(): void {
    const { hit, box } = this.menu!;
    this.menu!.size = this.size;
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

  private get size(): string {
    return `${this.over.clientWidth}x${this.over.clientHeight}`;
  }

  /** A short message over the map. It goes away by itself. */
  say(text: string, action?: HTMLElement): void {
    this.over.querySelector('.say')?.remove();
    clearTimeout(this.sayTimer);
    if (!text) return;
    const box = el('p', { class: 'say', role: 'status' }, text, action);
    this.over.append(box);
    this.sayTimer = window.setTimeout(() => box.remove(), 6000);
  }
}
