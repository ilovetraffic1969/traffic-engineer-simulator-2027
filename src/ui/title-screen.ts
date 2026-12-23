import type { Level } from '../game/level';
import { savedStars } from '../game/save';
import { LEVEL_COUNT } from '../levels';
import { button, el } from './dom';
import { stars } from './level-screen';

export function titleScreen(root: HTMLElement, levels: Map<number, Level>, play: (level: Level) => void, track: () => void): void {
  const cards = Array.from({ length: LEVEL_COUNT }, (_, i) => {
    const level = levels.get(i + 1);
    if (!level) return el('div', { class: 'card closed' }, el('span', {}, `Level ${i + 1}`), el('strong', {}, 'Road closed'), el('small', {}, 'Still being built'));
    return button(el('span', {}, el('span', {}, `Level ${level.number}`), el('strong', {}, level.title), stars(savedStars(level.id))), () => play(level), { class: 'card' });
  });
  root.replaceChildren(
    el('div', { class: 'title' },
      el('h1', {}, 'Traffic Engineer Simulator 2027'),
      el('p', {}, 'Bad junctions. Small budgets. Your problem now.'),
      el('div', { class: 'cards' }, ...cards),
      button('Test track', track),
    ),
  );
}
