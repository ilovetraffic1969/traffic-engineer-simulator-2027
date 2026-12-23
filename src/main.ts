import { layoutFiles } from './layouts';
import { LayoutError, parseLayout } from './road/layout';
import { buildNetwork } from './road/network';
import { Simulation, STEP_SECONDS } from './sim/simulation';
import { MapView } from './view/map-view';

const find = <T extends HTMLElement>(id: string): T => {
  const e = document.getElementById(id);
  if (!e) throw new Error(`The page has no element called "${id}".`);
  return e as T;
};

const notice = find('notice');
const stats = find('stats');
const playButton = find<HTMLButtonElement>('play');
const picker = find<HTMLSelectElement>('layout');
const view = new MapView(find<HTMLCanvasElement>('map'));

/** Most simulation steps in one frame, so a slow device lags instead of freezing. */
const MAX_STEPS = 24;

const BUSY = 2.5;

let sim: Simulation | undefined;
let playing = true;
let speed = 1;
let volume = BUSY;
let owed = 0;
let lastFrame: number | undefined;

function say(message: string): void {
  notice.textContent = message;
  notice.hidden = message === '';
}

function load(): void {
  sim = undefined;
  owed = 0;
  say('');
  view.setNetwork(undefined);
  try {
    const network = buildNetwork(parseLayout(layoutFiles[picker.selectedIndex]!.data));
    sim = new Simulation(network, { volume });
    view.setNetwork(network);
  } catch (e) {
    if (!(e instanceof LayoutError)) throw e;
    say(e.message);
  }
}

function restart(): void {
  if (!sim) return;
  sim = new Simulation(sim.network, { volume });
  owed = 0;
  say('');
}

function setPlaying(on: boolean): void {
  playing = on;
  playButton.textContent = on ? 'Pause' : 'Play';
}

/** A row of buttons where one is always chosen. */
function choices(id: string, options: [label: string, value: number][], initial: number, choose: (value: number) => void): void {
  const buttons = options.map(([label, value]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.setAttribute('aria-pressed', String(value === initial));
    b.addEventListener('click', () => {
      for (const other of buttons) other.setAttribute('aria-pressed', String(other === b));
      choose(value);
    });
    return b;
  });
  find(id).append(...buttons);
}

function toggle(id: string, change: (on: boolean) => void): void {
  const b = find<HTMLButtonElement>(id);
  b.addEventListener('click', () => {
    const on = b.getAttribute('aria-pressed') !== 'true';
    b.setAttribute('aria-pressed', String(on));
    change(on);
    view.refresh();
  });
}

function showStats(): void {
  if (!sim) {
    stats.textContent = '';
    return;
  }
  const s = sim.stats;
  const time = `${Math.floor(s.seconds / 60)}:${String(Math.floor(s.seconds % 60)).padStart(2, '0')}`;
  const queue = s.waitingToEnter > 0 ? ` · ${s.waitingToEnter} waiting off the map` : '';
  stats.textContent = `${time} · ${s.finished} through · average delay ${s.averageDelay.toFixed(0)} s${queue}`;
}

const isStuck = (s: Simulation): boolean => s.status === 'gridlock';

function frame(now: number): void {
  const elapsed = Math.min(0.25, (now - (lastFrame ?? now)) / 1000);
  lastFrame = now;
  if (sim && playing && !isStuck(sim)) {
    owed += (elapsed * speed) / STEP_SECONDS;
    const steps = Math.min(MAX_STEPS, Math.floor(owed));
    sim.advance(steps);
    owed = Math.min(1, owed - steps);
    if (isStuck(sim)) say('Gridlock! Some cars can no longer move. Tap Restart to try again.');
  }
  view.draw(sim, Math.min(1, owed));
  showStats();
  requestAnimationFrame(frame);
}

for (const { name } of layoutFiles) picker.add(new Option(name));
picker.addEventListener('change', load);
playButton.addEventListener('click', () => setPlaying(!playing));
find('restart').addEventListener('click', () => {
  restart();
  setPlaying(true);
});
choices('speed', [['1×', 1], ['2×', 2], ['4×', 4]], 1, (v) => (speed = v));
choices('volume', [['Light', 1], ['Busy', BUSY], ['Jammed', 5]], BUSY, (v) => {
  volume = v;
  restart();
});
toggle('paths', (on) => (view.showPaths = on));
toggle('conflicts', (on) => (view.showConflicts = on));

// Safari ignores the zoom settings above, so stop its pinch gesture here.
document.addEventListener('gesturestart', (e) => e.preventDefault());

load();
requestAnimationFrame(frame);
