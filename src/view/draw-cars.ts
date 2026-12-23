import { CAR_LENGTH, CAR_WIDTH, poseOf, type Car } from '../sim/car';

const COLORS = ['#e4572e', '#2e86ab', '#f3a712', '#7bb661', '#8e5bb5', '#e8e4da', '#29b6a8', '#d6457e'];

export function drawCars(ctx: CanvasRenderingContext2D, cars: readonly Car[], blend: number): void {
  for (const car of cars) {
    const { front, back } = poseOf(car, blend);
    ctx.save();
    ctx.translate((front.x + back.x) / 2, (front.y + back.y) / 2);
    ctx.rotate(Math.atan2(front.y - back.y, front.x - back.x));
    const l = CAR_LENGTH;
    const w = CAR_WIDTH;
    ctx.beginPath();
    ctx.roundRect(-l / 2, -w / 2, l, w, 0.55);
    ctx.fillStyle = COLORS[car.id % COLORS.length]!;
    ctx.fill();
    ctx.lineWidth = 0.16;
    ctx.strokeStyle = '#2b2f33';
    ctx.stroke();
    // Windshield and rear window show which way it is going.
    ctx.fillStyle = '#27343d';
    ctx.fillRect(l * 0.08, -w * 0.36, l * 0.17, w * 0.72);
    ctx.fillRect(-l * 0.32, -w * 0.34, l * 0.1, w * 0.68);
    if (car.acceleration < -0.6 || car.v < 0.1) {
      ctx.fillStyle = '#ff3b30';
      ctx.fillRect(-l / 2, -w * 0.42, 0.35, 0.5);
      ctx.fillRect(-l / 2, w * 0.42 - 0.5, 0.35, 0.5);
    }
    ctx.restore();
  }
}
