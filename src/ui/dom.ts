type Child = Node | string | false | undefined;
type Props = Record<string, string | number | boolean | ((e: Event) => void) | undefined>;

/** Makes an element. Functions become listeners, and everything else attributes. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === false) continue;
    if (typeof value === 'function') e.addEventListener(name.slice(2), value);
    else e.setAttribute(name, value === true ? '' : String(value));
  }
  e.append(...children.filter((c): c is Node | string => c !== undefined && c !== false));
  return e;
}

export const button = (label: Child, onclick: () => void, props: Props = {}): HTMLButtonElement =>
  el('button', { type: 'button', onclick, ...props }, label);

/** A button that is either on or off. */
export const toggle = (label: Child, on: boolean, onclick: () => void, props: Props = {}): HTMLButtonElement =>
  button(label, onclick, { 'aria-pressed': String(on), ...props });

/** A row of buttons where one is always chosen. */
export function choices<T>(label: string, options: [string, T][], chosen: T, choose: (value: T) => void): HTMLElement {
  const buttons = options.map(([text, value]) =>
    toggle(text, value === chosen, () => {
      buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(options[i]![1] === value)));
      choose(value);
    }),
  );
  return el('div', { class: 'group', role: 'group', 'aria-label': label }, ...buttons);
}

export const money = (n: number): string => `$${n.toLocaleString('en-US')}`;

/** An arrow turned to match a turn at a junction. Up is straight on. */
export function arrow(turn: number): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '-12 -12 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  const r = (turn * Math.PI) / 180;
  const x = Math.sin(r);
  const y = -Math.cos(r);
  const at = (f: number, s: number): string => `${(x * f - y * s).toFixed(2)} ${(y * f + x * s).toFixed(2)}`;
  // A stem coming up from below, then the turn, then the head.
  path.setAttribute('d', `M0 10V0L${at(8.5, 0)}M${at(4, -4.5)}L${at(9, 0)}L${at(4, 4.5)}`);
  svg.append(path);
  return svg;
}
