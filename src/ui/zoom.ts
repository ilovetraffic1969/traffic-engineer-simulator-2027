import type { MapView } from '../view/map-view';
import { button, el } from './dom';

const STEP = 1.4;

/** Buttons in the corner of a map. Pinching and the mouse wheel zoom too. */
export const zoomButtons = (view: MapView): HTMLElement =>
  el(
    'div',
    { class: 'zoom', role: 'group', 'aria-label': 'Zoom' },
    button('+', () => view.zoom(STEP), { 'aria-label': 'Zoom in' }),
    button('−', () => view.zoom(1 / STEP), { 'aria-label': 'Zoom out' }),
    button('Reset', () => view.resetZoom(), { class: 'reset' }),
  );
