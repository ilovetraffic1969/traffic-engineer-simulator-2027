import type { Design } from '../game/design';
import type { Task, Tip } from '../game/level';
import { button, el } from './dom';

function isDone(task: Task, design: Design): boolean {
  const controls = Object.values(design);
  if (task === 'lights') return controls.some((c) => c.kind === 'lights');
  if (task === 'timing') return controls.some((c) => c.kind === 'lights' && new Set(c.phases.map((p) => p.seconds)).size > 1);
  return controls.some((c) => c.kind === 'stop-signs' && c.stops.includes(task.slice(5)));
}

/** Shows a level's tips one at a time, moving on when each has been done. */
export class Coach {
  readonly root = el('div', { class: 'coach', role: 'status' });
  private at = 0;

  constructor(
    private readonly tips: readonly Tip[],
    private readonly design: () => Design,
    /** Points at something, or at nothing. */
    private readonly point: (show: string | undefined) => void,
  ) {
    this.update();
  }

  /** Call when the design changes. */
  update(): void {
    let tip = this.tips[this.at];
    while (tip?.until && isDone(tip.until, this.design())) tip = this.tips[++this.at];
    this.root.hidden = !tip;
    this.point(tip?.show);
    if (!tip) return;
    const last = this.at === this.tips.length - 1;
    this.root.replaceChildren(
      el('p', {}, tip.say),
      el(
        'div',
        { class: 'coach-actions' },
        el('small', {}, `${this.at + 1} of ${this.tips.length}`),
        !last && button('Skip tips', () => this.jump(this.tips.length), { class: 'plain' }),
        !tip.until && button(last ? 'Got it' : 'Next', () => this.jump(this.at + 1), { class: 'main' }),
      ),
    );
  }

  private jump(to: number): void {
    this.at = to;
    this.update();
  }
}
