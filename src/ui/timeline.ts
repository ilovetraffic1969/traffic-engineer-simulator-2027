import { MAX_GREEN, MIN_GREEN } from '../road/layout';
import type { Junction } from '../road/network';
import type { Phase, SignalPlan } from '../road/signals';
import { el, toggle } from './dom';
import { phaseIcon } from './icons';

/** Green times move in steps of this many seconds. */
export const SECONDS_STEP = 5;

/**
 * One full turn of the lights as a bar. Longer greens are wider, a marker shows
 * where the lights are now, and dragging a handle moves time between neighbors.
 */
export class Timeline {
  readonly root = el('div', { class: 'timeline', role: 'group', 'aria-label': 'One full turn of the lights' });
  private readonly marker = el('div', { class: 'marker' });
  private readonly parts: { part: HTMLButtonElement; time: HTMLElement }[] = [];

  constructor(
    junction: Junction,
    private readonly phases: Phase[],
    private readonly name: (phase: number) => string,
    held: number | undefined,
    pick: (phase: number) => void,
    private readonly changed: () => void,
  ) {
    phases.forEach((phase, i) => {
      if (i > 0) this.root.append(this.handle(i - 1));
      const time = el('strong');
      const part = toggle(el('span', {}, phaseIcon(junction, phase.go), time, el('small', {}, name(i))), i === held, () => pick(i), { class: 'phase', 'data-key': `phase${i}` });
      this.parts.push({ part, time });
      this.root.append(part);
    });
    this.root.append(this.marker);
    this.layout();
  }

  /** Moves the marker to where the lights are now. */
  tick(plan: SignalPlan, seconds: number): void {
    const { phase, since } = plan.at(seconds);
    const part = this.parts[phase]?.part;
    if (!part) return;
    const share = Math.min(1, since / this.phases[phase]!.seconds);
    this.marker.style.transform = `translateX(${(part.offsetLeft + share * part.offsetWidth).toFixed(1)}px)`;
    this.parts.forEach(({ part: p }, i) => p.classList.toggle('now', i === phase));
  }

  private layout(): void {
    this.phases.forEach((p, i) => {
      const { part, time } = this.parts[i]!;
      part.style.flexGrow = String(p.seconds);
      time.textContent = `${p.seconds} s`;
      part.setAttribute('aria-label', `${this.name(i)}, ${p.seconds} seconds`);
    });
  }

  private shift(left: number, by: number, from: readonly [number, number]): void {
    const [a, b] = [this.phases[left]!, this.phases[left + 1]!];
    const most = Math.min(MAX_GREEN - from[0], from[1] - MIN_GREEN);
    const least = Math.max(MIN_GREEN - from[0], from[1] - MAX_GREEN);
    const move = Math.max(least, Math.min(most, by));
    if (a.seconds === from[0] + move) return;
    a.seconds = from[0] + move;
    b.seconds = from[1] - move;
    this.layout();
    this.changed();
  }

  /** Sits between two greens. Works by dragging, or with the arrow keys. */
  private handle(left: number): HTMLElement {
    const times = (): [number, number] => [this.phases[left]!.seconds, this.phases[left + 1]!.seconds];
    let start: { x: number; from: [number, number]; perSecond: number } | undefined;
    const end = (): void => void (start = undefined);
    const grip = el('button', {
      type: 'button',
      class: 'grip',
      'data-key': `grip${left}`,
      'aria-label': `Move time between ${this.name(left)} and ${this.name(left + 1)}`,
      onpointerdown: (e) => {
        const p = e as PointerEvent;
        const from = times();
        const width = this.parts[left]!.part.offsetWidth + this.parts[left + 1]!.part.offsetWidth;
        start = { x: p.clientX, from, perSecond: width / (from[0] + from[1]) };
        grip.setPointerCapture(p.pointerId);
      },
      onpointermove: (e) => {
        if (!start) return;
        const seconds = ((e as PointerEvent).clientX - start.x) / start.perSecond;
        this.shift(left, Math.round(seconds / SECONDS_STEP) * SECONDS_STEP, start.from);
      },
      onpointerup: end,
      onpointercancel: end,
      onkeydown: (e) => {
        const by = { ArrowLeft: -SECONDS_STEP, ArrowRight: SECONDS_STEP }[(e as KeyboardEvent).key];
        if (by) this.shift(left, by, times());
      },
    });
    return grip;
  }
}
