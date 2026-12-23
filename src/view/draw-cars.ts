import type { Palette } from './palette';
import { CAR_LENGTH, CAR_WIDTH, poseOf, type Car } from '../sim/car';

const PAINTS = ['car-1', 'car-2', 'car-3', 'car-4', 'car-5', 'car-6', 'car-7', 'car-8'] as const;

export function drawCars(ctx: CanvasRenderingContext2D, cars: readonly Car[], blend: number, colors: Palette): void {
  for (const car of cars) {
    const { front, back } = poseOf(car, blend);
    ctx.save();
    ctx.translate((front.x + back.x) / 2, (front.y + back.y) / 2);
    ctx.rotate(Math.atan2(front.y - back.y, front.x - back.x));
    const l = CAR_LENGTH;
    const w = CAR_WIDTH;
    ctx.beginPath();
    ctx.roundRect(-l / 2, -w / 2, l, w, 0.55);
    ctx.fillStyle = colors[PAINTS[car.id % PAINTS.length]!];
    ctx.fill();
    ctx.lineWidth = 0.16;
    ctx.strokeStyle = colors['car-line'];
    ctx.stroke();
    // Windshield and rear window show which way it is going.
    ctx.fillStyle = colors['car-glass'];
    ctx.fillRect(l * 0.08, -w * 0.36, l * 0.17, w * 0.72);
    ctx.fillRect(-l * 0.32, -w * 0.34, l * 0.1, w * 0.68);
    if (car.acceleration < -0.6 || car.v < 0.1) {
      ctx.fillStyle = colors['brake-light'];
      ctx.fillRect(-l / 2, -w * 0.42, 0.35, 0.5);
      ctx.fillRect(-l / 2, w * 0.42 - 0.5, 0.35, 0.5);
    }
    ctx.restore();
  }
}
