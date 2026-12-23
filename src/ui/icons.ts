import type { Junction } from '../road/network';
import { movementOf } from '../road/signals';

const ns = 'http://www.w3.org/2000/svg';

function svg(viewBox: string, parts: [string, Record<string, string>, string?][]): SVGSVGElement {
  const root = document.createElementNS(ns, 'svg');
  root.setAttribute('viewBox', viewBox);
  root.setAttribute('aria-hidden', 'true');
  for (const [tag, props, text] of parts) {
    const e = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(props)) e.setAttribute(k, v);
    if (text) e.textContent = text;
    root.append(e);
  }
  return root;
}

export const stopSignIcon = (): SVGSVGElement =>
  svg('0 0 40 40', [
    ['path', { d: 'M12 1h16l11 11v16L28 39H12L1 28V12z', class: 'sign-edge' }],
    ['path', { d: 'M13 4h14l9 9v14l-9 9H13l-9-9V13z', class: 'sign-face' }],
    ['text', { x: '20', y: '24.5', class: 'sign-text' }, 'STOP'],
  ]);

export const lightsIcon = (): SVGSVGElement =>
  svg('0 0 40 40', [
    ['rect', { x: '11', y: '1', width: '18', height: '38', rx: '5', class: 'lamp-box' }],
    ...(['red', 'yellow', 'green'] as const).map((c, i): [string, Record<string, string>] => ['circle', { cx: '20', cy: String(9 + i * 11), r: '4.6', class: `lamp-${c}` }]),
  ]);

/** A little map of a junction, showing who may go. Drawn from its real shape. */
export function phaseIcon(junction: Junction, go: readonly string[]): SVGSVGElement {
  const points = junction.connectors.flatMap((c) => c.path.points);
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const [x, y] = [Math.min(...xs) - 3, Math.min(...ys) - 3];
  const line = (pts: readonly { x: number; y: number }[]): string => `M${pts.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('L')}`;
  return svg(`${x} ${y} ${Math.max(...xs) + 3 - x} ${Math.max(...ys) + 3 - y}`, [
    ['path', { d: `${line(junction.outline)}Z`, class: 'phase-road' }],
    ...junction.connectors.filter((c) => go.includes(movementOf(c))).map((c): [string, Record<string, string>] => ['path', { d: line(c.path.points), class: 'phase-go' }]),
  ]);
}
