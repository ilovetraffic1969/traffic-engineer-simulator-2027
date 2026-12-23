import type { Junction, Leg } from '../road/network';
import { movementOf, type Light } from '../road/signals';
import { along, fromBearing, rightOf } from '../road/vec';
import type { NearMiss } from '../sim/junction-rules';
import { drawPaths, signPost } from './draw-roads';
import type { Palette } from './palette';

const ORDER: Light[] = ['red', 'yellow', 'green'];

/** What one movement is shown right now. */
export type Shown = (movement: string) => Light;

/** The most any movement from this road is allowed to do right now. */
function lightFor(leg: Leg, show: Shown): Light {
  const shown = leg.arriving.flatMap((lane) => lane.exits).map((c) => show(movementOf(c)));
  return shown.includes('green') ? 'green' : shown.includes('yellow') ? 'yellow' : 'red';
}

/** Lamps are told apart by place as well as color: red on top, green below. */
export function drawLights(ctx: CanvasRenderingContext2D, junction: Junction, show: Shown, allPaths: boolean, colors: Palette): void {
  for (const leg of junction.legs) {
    if (leg.arriving.length === 0) continue;
    const { x, y } = signPost(junction, leg);
    const light = lightFor(leg, show);
    ctx.fillStyle = colors['lamp-box'];
    ctx.beginPath();
    ctx.roundRect(x - 1.15, y - 3, 2.3, 6, 0.6);
    ctx.fill();
    ORDER.forEach((lamp, i) => {
      ctx.fillStyle = lamp === light ? colors[`lamp-${lamp}`] : colors['lamp-off'];
      ctx.beginPath();
      ctx.arc(x, y - 1.85 + i * 1.85, 0.8, 0, Math.PI * 2);
      ctx.fill();
    });
    // Show who may go. While building, always. In a run, only if some may not.
    const exits = leg.arriving.flatMap((lane) => lane.exits);
    const open = exits.filter((c) => show(movementOf(c)) === 'green');
    if (open.length > 0 && (allPaths || open.length < exits.length)) drawPaths(ctx, open, colors['path-go']);
    // The stop line shows it too, where the player is already looking.
    const out = fromBearing(leg.bearing);
    const at = along(junction.center, out, leg.setback + 0.3);
    const right = rightOf(out);
    const from = along(at, right, -0.4);
    const to = along(at, right, -3.5 * leg.arriving.length + 0.3);
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = colors[`lamp-${light}`];
    ctx.stroke();
  }
}

const FRESH_STEPS = 90;
/** Steps a warning stays on the map while building, so old ones do not pile up. */
export const RECENT_STEPS = 600;

/** A warning triangle where two cars came too close. It shrinks but stays. */
export function drawNearMisses(ctx: CanvasRenderingContext2D, misses: readonly NearMiss[], step: number, recentOnly: boolean, colors: Palette): void {
  for (const { point, step: at } of misses) {
    if (recentOnly && step - at > RECENT_STEPS) continue;
    const fresh = Math.max(0, 1 - (step - at) / FRESH_STEPS);
    const r = 1.7 + 2.2 * fresh;
    ctx.save();
    ctx.translate(point.x, point.y);
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.lineTo(r, r * 0.75);
    ctx.lineTo(-r, r * 0.75);
    ctx.closePath();
    ctx.fillStyle = colors.warning;
    ctx.fill();
    ctx.lineJoin = 'round';
    ctx.lineWidth = 0.25;
    ctx.strokeStyle = colors['warning-ink'];
    ctx.stroke();
    ctx.fillStyle = colors['warning-ink'];
    ctx.fillRect(-r * 0.09, -r * 0.4, r * 0.18, r * 0.6);
    ctx.fillRect(-r * 0.09, r * 0.35, r * 0.18, r * 0.2);
    ctx.restore();
  }
}
