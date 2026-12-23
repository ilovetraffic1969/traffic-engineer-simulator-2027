import { button, el } from './dom';

export interface Action {
  label: string;
  main?: boolean;
  run?: () => void;
}

/** Opens a box over the game. Every action closes it first. */
export function openDialog(title: string, content: (Node | string)[], actions: Action[], dismiss: () => void = () => {}): void {
  const box = el(
    'dialog',
    { 'aria-label': title, oncancel: (e) => (e.preventDefault(), close(), dismiss()) },
    el('div', { class: 'dialog-body' }, el('h2', {}, title), ...content),
    el('div', { class: 'actions' }, ...actions.map(({ label, main, run }) => button(label, () => (close(), run?.()), main ? { class: 'main', autofocus: true } : {}))),
  );
  const close = (): void => {
    box.close();
    box.remove();
  };
  document.body.append(box);
  box.showModal();
}

export function closeDialogs(): void {
  document.querySelectorAll('dialog').forEach((d) => d.remove());
}
