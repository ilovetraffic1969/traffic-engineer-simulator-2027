import { button, el } from './dom';

export interface Action {
  label: string;
  main?: boolean;
  run?: () => void;
}

/** Opens a box over the game. Every action closes it first. */
export function openDialog(title: string, content: (Node | string)[] | ((close: () => void) => (Node | string)[]), actions: Action[], dismiss: () => void = () => {}): void {
  const close = (): void => {
    box.close();
    box.remove();
  };
  const box: HTMLDialogElement = el(
    'dialog',
    { 'aria-label': title, oncancel: (e) => (e.preventDefault(), close(), dismiss()) },
    el('div', { class: 'dialog-body' }, el('h2', {}, title), ...(typeof content === 'function' ? content(close) : content)),
    el('div', { class: 'actions' }, ...actions.map(({ label, main, run }) => button(label, () => (close(), run?.()), main ? { class: 'main', autofocus: true } : {}))),
  );
  document.body.append(box);
  box.showModal();
}

export function closeDialogs(): void {
  document.querySelectorAll('dialog').forEach((d) => d.remove());
}
