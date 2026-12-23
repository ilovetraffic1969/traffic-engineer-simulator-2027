const NAMES = [
  'ground', 'map-edge', 'map-ink', 'curb', 'asphalt', 'paint', 'center-line', 'stop-sign',
  'lamp-box', 'lamp-off', 'lamp-red', 'lamp-yellow', 'lamp-green', 'path', 'path-go',
  'conflict-cross', 'conflict-merge', 'conflict-near', 'warning', 'warning-ink', 'bubble', 'bubble-ink', 'ink', 'glow',
  'car-1', 'car-2', 'car-3', 'car-4', 'car-5', 'car-6', 'car-7', 'car-8', 'car-line', 'car-glass', 'brake-light',
] as const;

/** Map colors, read from theme.css. */
export type Palette = Record<(typeof NAMES)[number], string>;

export function readPalette(): Palette {
  const style = getComputedStyle(document.documentElement);
  return Object.fromEntries(NAMES.map((n) => [n, style.getPropertyValue(`--${n}`).trim() || '#f0f'])) as Palette;
}
