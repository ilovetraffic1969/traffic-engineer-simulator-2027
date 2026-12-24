import type { Junction, Leg } from '../road/network';
import { along, fromBearing, rightOf } from '../road/vec';
import { givingWay, turnsFrom, wouldHit, type Turn } from '../road/turns';
import type { Hit, MapView } from '../view/map-view';
import { arrow, el } from './dom';

/** Size of an arrow and the space it takes up, in points. */
const CHIP = 44;
const SPACE = CHIP + 3;
/** Gap between a stop line and the arrows for it. */
const BACK = 34;

const MEANING = {
  go: 'goes',
  yield: 'goes, but waits for a gap',
  stop: 'stopped',
  hit: 'would crash into someone',
};
type State = keyof typeof MEANING;

/**
 * Arrows on the map itself: one for every way out of every road, sitting where
 * those cars wait and pointing where they go.
 */
export class TurnChips {
  readonly root = el('div', { class: 'chips', role: 'group', 'aria-label': 'Who goes on this green' });
  private readonly rows: { leg: Leg; chips: { turn: Turn; chip: HTMLButtonElement; count: HTMLElement }[] }[] = [];

  constructor(
    private readonly junction: Junction,
    private readonly view: MapView,
    private readonly name: (roadId: string) => string,
    tap: (turn: Turn) => void,
  ) {
    for (const leg of junction.legs) {
      const chips = turnsFrom(leg, junction).map((turn) => {
        const icon = arrow(turn.angle);
        icon.style.transform = `rotate(${leg.bearing + 180}deg)`;
        const count = el('small', { class: 'count' });
        const chip = el('button', { type: 'button', class: 'chip', 'data-key': `chip-${turn.id}`, onclick: () => tap(turn) }, icon, count);
        this.root.append(chip);
        return { turn, chip, count };
      });
      if (chips.length > 0) this.rows.push({ leg, chips });
    }
  }

  /** Shows who goes, and optionally points out some that are in the way. */
  update(go: readonly string[], blocking: readonly string[] = []): void {
    const waits = givingWay(this.junction, go);
    for (const { turn, chip } of this.rows.flatMap((r) => r.chips)) {
      const on = go.includes(turn.id);
      const state: State = on ? (waits.has(turn.id) ? 'yield' : 'go') : wouldHit(this.junction, turn.id, go).length > 0 ? 'hit' : 'stop';
      chip.dataset.state = state;
      chip.classList.toggle('blocking', blocking.includes(turn.id));
      chip.setAttribute('aria-pressed', String(on));
      chip.setAttribute('aria-label', `${this.name(turn.from.road.id)} to ${this.name(turn.to)}: ${MEANING[state]}`);
    }
  }

  /** The road an arrow belongs to. */
  hitOf(element: Element): Hit | undefined {
    const row = this.rows.find((r) => r.chips.some(({ chip }) => chip.contains(element)));
    return row && { junction: this.junction, leg: row.leg };
  }

  counts(waiting: ReadonlyMap<string, number>): void {
    for (const { turn, count } of this.rows.flatMap((r) => r.chips)) {
      const n = waiting.get(turn.id) ?? 0;
      count.textContent = n > 0 ? String(n) : '';
    }
  }

  /** Puts each row across its own road, moving it out until it touches no other. */
  place(): void {
    const taken: { x: number; y: number }[] = [];
    for (const { leg, chips } of this.rows) {
      const out = fromBearing(leg.bearing);
      // The driver's right, seen while driving toward the junction.
      const right = rightOf({ x: -out.x, y: -out.y });
      const line = this.view.toScreen(along(this.junction.center, out, leg.setback));
      let spots: { x: number; y: number }[] = [];
      for (let back = BACK; back < 400; back += 8) {
        const middle = along(line, out, back);
        spots = chips.map((_, i) => along(middle, right, (i - (chips.length - 1) / 2) * SPACE));
        if (!spots.some((s) => taken.some((t) => Math.max(Math.abs(s.x - t.x), Math.abs(s.y - t.y)) < SPACE))) break;
      }
      taken.push(...spots);
      spots.forEach((s, i) => (chips[i]!.chip.style.transform = `translate(${(s.x - CHIP / 2).toFixed(1)}px, ${(s.y - CHIP / 2).toFixed(1)}px)`));
    }
  }
}

/** What the looks of the arrows mean. */
export function chipKey(): HTMLElement {
  const sample = (state: State, text: string): HTMLElement => el('span', {}, el('span', { class: 'chip sample', 'data-state': state }, arrow(0)), text);
  return el('div', { class: 'key' }, sample('go', 'Goes'), sample('yield', 'Waits for a gap'), sample('stop', 'Stopped'), sample('hit', 'Would crash'));
}
