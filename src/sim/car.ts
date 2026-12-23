import type { Connector, Segment } from '../road/network';
import type { Route } from '../road/routes';
import type { Vec } from '../road/vec';

export const CAR_LENGTH = 4.6;
export const CAR_WIDTH = 1.9;

export interface Car {
  id: number;
  route: Route;
  /** Which part of the route the front bumper is on. */
  part: number;
  /** Distance of the front bumper from the start of the route, in meters. */
  d: number;
  previousD: number;
  /** Meters per second. */
  v: number;
  acceleration: number;
  /** From 0, cautious, to 1, pushes in front of people. Fixed for each driver. */
  nerve: number;
  /** Step at which the car was due to appear. */
  dueAt: number;
  /** Step at which it was last moving. */
  movedAt: number;
  /** Step at which it made a full stop at the junction ahead. */
  stoppedAt: number | undefined;
  /** Step at which it first asked to enter the junction ahead. */
  askedAt: number | undefined;
  /** The junction crossing it has been cleared to make, if any. */
  crossing: Crossing | undefined;
}

/** A car that has been cleared to cross a junction and has not yet left it. */
export interface Crossing {
  car: Car;
  connector: Connector;
  /** Distance along the car's route at which the connector starts. */
  startsAt: number;
  /** Conflicting cars that were cleared first. This one gives way to them. */
  yieldsTo: Crossing[];
  done: boolean;
  /** What has been seen of each of those, for spotting near misses. */
  passes: Map<Crossing, { clearedAt?: number; speed?: number; judged?: boolean }>;
}

export const segmentOf = (car: Car): Segment => car.route.segments[car.part]!;

/** Distance from the front bumper to the end of the current segment. */
export const leftInSegment = (car: Car): number =>
  car.route.starts[car.part]! + segmentOf(car).path.length - car.d;

/** The point `d` meters along a route. Runs straight on past either end. */
export function pointOnRoute(route: Route, d: number): Vec {
  let i = route.segments.length - 1;
  while (i > 0 && route.starts[i]! > d) i--;
  return route.segments[i]!.path.at(d - route.starts[i]!);
}

export interface Pose {
  front: Vec;
  back: Vec;
}

/** Where the car is drawn. `blend` runs from 0, the last step, to 1, this step. */
export function poseOf(car: Car, blend = 1): Pose {
  const d = car.previousD + (car.d - car.previousD) * blend;
  return { front: pointOnRoute(car.route, d), back: pointOnRoute(car.route, d - CAR_LENGTH) };
}
