import type { Design } from '../game/design';
import type { Task, Tip } from '../game/level';
import { button, el } from './dom';

function isDone(task: Task, design: Design): boolean {
  const controls = Object.values(design);
  if (task === 'lights') return controls.some((c) => c.kind === 'lights');
  if (task === 'timing') {
    return controls.some((c) => {
      const [most = 0, next = 0] = c.kind === 'lights' ? c.phases.map((p) => p.seconds).sort((a, b) => b - a) : [];
      return most > next;
    });
  }
  return controls.some((c) => c.kind === 'stop-signs' && c.stops.includes(task.slice(5)));
}

/** Shows a level's tips one at a time, moving on when each has been done. */
export class Coach {
  readonly root = el('div', { class: 'coach', role: 'status' });
  /** Tips the player has read and moved on from. */
  private readonly read = new Set<Tip>();

  constructor(
    private readonly tips: readonly Tip[],
    private readonly design: () => Design,
    /** Points at something, or at nothing. */
    private readonly point: (show: string | undefined) => void,
  ) {}

  /** Call when the design changes. Undoing a step brings its tip back. */
  update(): void {
    const tip = this.tips.find((t) => !this.read.has(t) && !(t.until && isDone(t.until, this.design())));
    this.root.hidden = !tip;
    this.point(tip?.show);
    if (!tip) return;
    const at = this.tips.indexOf(tip);
    const last = at === this.tips.length - 1;
    this.root.replaceChildren(
      el('p', {}, tip.say),
      el(
        'div',
        { class: 'coach-actions' },
        el('small', {}, `${at + 1} of ${this.tips.length}`),
        !last && button('Skip tips', () => this.done(...this.tips), { class: 'plain' }),
        !tip.until && button(last ? 'Got it' : 'Next', () => this.done(tip), { class: 'main' }),
      ),
    );
  }

  private done(...tips: Tip[]): void {
    for (const t of tips) this.read.add(t);
    this.update();
  }
}
