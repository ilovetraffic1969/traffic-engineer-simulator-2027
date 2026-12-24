import { layoutFiles } from '../layouts';
import { parseLayout } from '../road/layout';
import { buildNetwork, type Leg, type Network } from '../road/network';
import { Simulation } from '../sim/simulation';
import { MapView } from '../view/map-view';
import { button, choices, el, toggle } from './dom';
import { everyFrame, Player } from './player';
import { zoomButtons } from './zoom';

const BUSY = 2.5;

/** Practice junctions with no goals, for watching how traffic behaves. */
export function testTrack(root: HTMLElement, leave: () => void): () => void {
  const player = new Player();
  const canvas = el('canvas', { 'aria-label': 'Map of the junction, seen from above' });
  const stats = el('p', { class: 'stats' });
  const notice = el('p', { class: 'notice', role: 'status', hidden: true });
  let network: Network;
  let volume = BUSY;
  let selected: Leg | undefined;
  let paths = false;
  let conflicts = false;

  const picker = el('select', { 'aria-label': 'Junction', onchange: () => load() }, ...layoutFiles.map(({ name }) => el('option', {}, name)));
  const play = button('Pause', () => setPlaying(!player.playing));
  const flip = (label: string, change: (on: boolean) => void): HTMLButtonElement => {
    const b = toggle(label, false, () => {
      const on = b.getAttribute('aria-pressed') !== 'true';
      b.setAttribute('aria-pressed', String(on));
      change(on);
      refresh();
    });
    return b;
  };
  root.replaceChildren(
    el('div', { class: 'track' },
      el('header', {}, button('Back', leave), el('h1', {}, 'Test track'), picker),
      el('div', { class: 'map' }, canvas, notice),
      el('footer', {},
        el('div', { class: 'group' }, play, button('Restart', () => (restart(), setPlaying(true)))),
        choices('Speed', [['1×', 1], ['2×', 2], ['4×', 4]], 1, (v) => (player.speed = v)),
        choices('Traffic', [['Light', 1], ['Busy', BUSY], ['Jammed', 5]], BUSY, (v) => ((volume = v), restart())),
        el('div', { class: 'group' }, flip('Show paths', (on) => (paths = on)), flip('Show conflicts', (on) => (conflicts = on))),
        stats,
        el('p', { class: 'soft' }, 'Tap a road to see the turns from it.'),
      ),
    ),
  );
  const view = new MapView(canvas);
  canvas.after(zoomButtons(view));
  view.onTap = (hit) => {
    const leg = hit?.leg;
    selected = leg === selected ? undefined : leg;
    refresh();
  };

  function setPlaying(on: boolean): void {
    player.playing = on;
    play.textContent = on ? 'Pause' : 'Play';
  }
  function refresh(): void {
    const shown = selected ? network.connectors.filter((c) => selected!.arriving.includes(c.from)) : network.connectors;
    view.show(network, { ...(paths || selected ? { paths: shown } : {}), ...(conflicts ? { conflicts: shown } : {}) });
  }
  function restart(): void {
    player.load(new Simulation(network, { volume }));
    notice.hidden = true;
  }
  function load(): void {
    network = buildNetwork(parseLayout(layoutFiles[picker.selectedIndex]!.data));
    selected = undefined;
    restart();
    refresh();
  }

  load();
  const stop = everyFrame((elapsed) => {
    player.tick(elapsed);
    view.draw(player.sim, player.blend);
    const s = player.sim!.stats;
    const queue = s.waitingToEnter > 0 ? ` · ${s.waitingToEnter} waiting off the map` : '';
    stats.textContent = `${clock(s.seconds)} · ${s.finished} through · average delay ${s.averageDelay.toFixed(0)} s${queue}`;
    if (player.sim!.status === 'gridlock' && notice.hidden) {
      notice.textContent = 'Gridlock! Some cars can no longer move. Tap Restart to try again.';
      notice.hidden = false;
    }
  });
  return () => {
    stop();
    view.close();
  };
}

export const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
