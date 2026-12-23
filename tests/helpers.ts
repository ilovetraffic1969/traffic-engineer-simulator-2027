import { layoutFiles } from '../src/layouts';
import { parseLayout } from '../src/road/layout';
import { buildNetwork, type Network } from '../src/road/network';
import { sub, type Vec } from '../src/road/vec';
import { CAR_LENGTH, CAR_WIDTH, poseOf, type Car } from '../src/sim/car';

export const networks: { name: string; build: () => Network }[] = layoutFiles.map(({ name, data }) => ({
  name,
  build: () => buildNetwork(parseLayout(data)),
}));

/** A single junction with one road at each bearing, and traffic between all of them. */
export function star(bearings: number[], options: { lanes?: number[]; stops?: 'all' | string[]; perHour?: number; reach?: number; seed?: number } = {}) {
  const ids = bearings.map((_, i) => `leg${i}`);
  return {
    id: 'star',
    name: `Star ${bearings.join(', ')}`,
    seed: options.seed ?? 1,
    nodes: [
      { id: 'center', xFt: 0, yFt: 0 },
      ...bearings.map((bearing, i) => ({ id: ids[i], from: 'center', bearing, distanceFt: options.reach ?? 500 })),
    ],
    roads: ids.map((id, i) => ({
      id: `${id}-road`,
      name: id,
      from: 'center',
      to: id,
      speedMph: 30,
      forward: options.lanes?.[i] ?? 1,
      backward: options.lanes?.[i] ?? 1,
    })),
    stops: [{ at: 'center', roads: options.stops ?? 'all' }],
    traffic: ids.flatMap((from) => ids.filter((to) => to !== from).map((to) => ({ from, to, perHour: options.perHour ?? 40 }))),
  };
}

/** The four corners of a car, very slightly shrunk so touching is not overlap. */
export function cornersOf(car: Car): Vec[] {
  const { front, back } = poseOf(car);
  const dx = front.x - back.x;
  const dy = front.y - back.y;
  const l = Math.sqrt(dx * dx + dy * dy);
  const u = { x: dx / l, y: dy / l };
  const mid = { x: (front.x + back.x) / 2, y: (front.y + back.y) / 2 };
  const h = CAR_LENGTH / 2 - 0.05;
  const w = CAR_WIDTH / 2 - 0.05;
  return [[h, w], [h, -w], [-h, -w], [-h, w]].map(([a, b]) => ({
    x: mid.x + u.x * a! - u.y * b!,
    y: mid.y + u.y * a! + u.x * b!,
  }));
}

export function overlaps(a: Vec[], b: Vec[]): boolean {
  for (const shape of [a, b]) {
    for (let i = 0; i < 2; i++) {
      const axis = sub(shape[i + 1]!, shape[i]!);
      const on = (p: Vec): number => p.x * axis.x + p.y * axis.y;
      const pa = a.map(on);
      const pb = b.map(on);
      if (Math.max(...pa) < Math.min(...pb) || Math.max(...pb) < Math.min(...pa)) return false;
    }
  }
  return true;
}

export function findOverlap(cars: readonly Car[]): [Car, Car] | undefined {
  const shapes = cars.map(cornersOf);
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      const p = shapes[i]![0]!;
      const q = shapes[j]![0]!;
      if (Math.abs(p.x - q.x) + Math.abs(p.y - q.y) > 15) continue;
      if (overlaps(shapes[i]!, shapes[j]!)) return [cars[i]!, cars[j]!];
    }
  }
  return undefined;
}
