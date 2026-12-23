import { parseLevel, type Level } from './game/level';
import { levelFiles } from './levels';
import { closeDialogs } from './ui/dialog';
import { levelScreen } from './ui/level-screen';
import { testTrack } from './ui/test-track';
import { titleScreen } from './ui/title-screen';

const root = document.getElementById('app')!;
let leaveScreen = (): void => {};

/** Closes the current screen and opens another. */
function open(show: () => (() => void) | void): void {
  leaveScreen();
  leaveScreen = () => {};
  closeDialogs();
  leaveScreen = show() ?? ((): void => {});
}

function title(): void {
  open(() => titleScreen(root, levels, play, () => open(() => testTrack(root, title))));
}

function play(level: Level): void {
  const next = levels.get(level.number + 1);
  open(() => levelScreen(root, level, title, next && ((): void => play(next))));
}

/** Shows a problem on the page, since there is no console on a tablet. */
function report(error: unknown): void {
  const box = document.createElement('pre');
  box.className = 'error';
  box.textContent = error instanceof Error ? error.message : String(error);
  document.body.append(box);
}
window.addEventListener('error', (e) => report(e.error ?? e.message));
window.addEventListener('unhandledrejection', (e) => report(e.reason));

const levels = new Map<number, Level>();
for (const data of levelFiles) {
  try {
    const level = parseLevel(data);
    levels.set(level.number, level);
  } catch (e) {
    report(e);
  }
}
title();
