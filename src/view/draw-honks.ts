import { poseOf, type Car } from '../sim/car';
import { STEP_SECONDS } from '../sim/simulation';
import type { Palette } from './palette';

/** Seconds a driver sits still before starting to honk. */
const PATIENCE = 14;
/** Seconds from one honk to the next, and how long each stays up. */
const EVERY = 9;
const SHOWN = 1.4;
const WORDS = ['HONK', 'honk', 'HONK HONK', 'any day now', 'HONK'];

/** Drivers who have waited too long say so. Only for show: it changes nothing. */
export function drawHonks(ctx: CanvasRenderingContext2D, cars: readonly Car[], step: number, scale: number, colors: Palette): void {
  const size = 12 / scale;
  ctx.font = `800 ${size}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const taken: { x: number; y: number; w: number }[] = [];
  for (const car of cars) {
    const still = (step - car.movedAt) * STEP_SECONDS;
    if (still < PATIENCE) continue;
    const beat = (step * STEP_SECONDS + car.id * 2.3) % EVERY;
    if (beat > SHOWN) continue;
    const { front } = poseOf(car);
    const word = WORDS[car.id % WORDS.length]!;
    const w = ctx.measureText(word).width + size;
    const y = front.y - size * (1.6 + 0.4 * Math.min(1, beat * 4));
    // One at a time in each spot, or nobody can be read.
    if (taken.some((t) => Math.abs(t.x - front.x) < (t.w + w) / 2 && Math.abs(t.y - y) < size * 2.4)) continue;
    taken.push({ x: front.x, y, w });
    ctx.fillStyle = colors.bubble;
    ctx.beginPath();
    ctx.roundRect(front.x - w / 2, y - size * 0.8, w, size * 1.6, size * 0.6);
    ctx.moveTo(front.x - size * 0.3, y + size * 0.7);
    ctx.lineTo(front.x, y + size * 1.3);
    ctx.lineTo(front.x + size * 0.3, y + size * 0.7);
    ctx.fill();
    ctx.fillStyle = colors['bubble-ink'];
    ctx.fillText(word, front.x, y);
  }
}
