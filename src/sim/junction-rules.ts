import type { Connector, Junction, Lane, Leg } from '../road/network';
import type { Vec } from '../road/vec';
import { goesStraight, movementOf, type Light } from '../road/signals';
import { CAR_LENGTH, type Car, type Crossing, segmentOf } from './car';
import { approachSpeed, COMFORTABLE_BRAKING, STANDING_GAP, timeToCover } from './motion';

/** Seconds a driver waits after stopping before pulling out. */
const LOOK_AROUND = 1;
/**
 * Spare seconds a driver wants before cutting across a car with priority. Each
 * runs from a cautious driver to a pushy one. Someone who has stopped at a sign
 * has had a good look. With no signs at all, people guess, and guess badly.
 */
const SAFE_GAP = { sign: [3.5, 1.2], lights: [3, 0.5], none: [1.5, -0.8] } as const;
/** Slower than this, a car that has not been cleared is holding up its lane. */
const HELD_UP = 1;
const STOPPED = 0.2;
/** A driver goes through a yellow only if stopping would take harder braking than this. */
const YELLOW_BRAKING = 3;
/**
 * Seconds at the line before others let a driver in, whatever the signs say.
 * Without this, a side road beside endless traffic would never get a turn.
 */
const COURTESY = 60;
/** Spare seconds left for a crossing car to clear, so nobody has to brake hard. */
const SPARE = 0.4;
/** Where cars wait short of a conflict. */
export const HOLD_BACK = 1;
/** Clear distance wanted behind a car that has just crossed. */
const CLEAR_BEHIND = 0.5;

/**
 * A near miss is a car that goes when one with nothing to stop it is less than
 * this many seconds from the same spot, and moving at least this fast.
 */
const CLOSE_CALL = 1;
const CLOSE_CALL_SPEED = 6;

/** A moment when one car cut in front of another. */
export interface NearMiss {
  /** The car that cut in. */
  car: number;
  point: Vec;
  step: number;
}

interface Request {
  car: Car;
  connector: Connector;
  leg: Leg;
  startsAt: number;
  /** Distance to the stop line. */
  gap: number;
  /**
   * Lower goes first: anyone kept waiting very long, then straight on, right
   * turns, left turns, and stop signs. Within a rank, first come, first served.
   * Because this is one single order, cars cannot wait for each other in a circle.
   */
  rank: number;
}

/**
 * Decides who may enter one junction. It works from the list of conflicts, so
 * it does not care how many roads there are or at what angles they meet.
 */
export class JunctionRules {
  /** Cars cleared to cross, in the order they were cleared. */
  readonly crossings: Crossing[] = [];
  readonly nearMisses: NearMiss[] = [];
  private readonly arrivals: { lane: Lane; leg: Leg }[];

  constructor(
    readonly junction: Junction,
    private readonly queues: ReadonlyMap<Lane, Car[]>,
    private readonly stepSeconds: number,
  ) {
    this.arrivals = junction.legs.flatMap((leg) => leg.arriving.map((lane) => ({ lane, leg })));
  }

  /** Lets in every car that can go. */
  update(step: number): void {
    for (let i = this.crossings.length - 1; i >= 0; i--) {
      const c = this.crossings[i]!;
      if (c.car.d - CAR_LENGTH < c.startsAt + c.connector.path.length) continue;
      c.done = true;
      c.car.crossing = undefined;
      this.crossings.splice(i, 1);
    }

    this.stopForLights(step);
    const requests = this.requests(step);
    const noRoom = new Set<Car>();
    for (const r of requests) if (!this.hasRoom(r.connector)) noRoom.add(r.car);
    const waiting: Request[] = [];
    for (const r of requests) {
      // A car with nowhere to go does not hold up the ones that could move.
      if (noRoom.has(r.car) || !this.hasRoom(r.connector)) continue;
      if (this.mustWait(r, waiting, noRoom, step)) {
        waiting.push(r);
        continue;
      }
      const crossing: Crossing = {
        car: r.car,
        connector: r.connector,
        startsAt: r.startsAt,
        yieldsTo: this.crossings.filter((c) => r.connector.conflicts.has(c.connector)),
        done: false,
      };
      this.noteCuttingIn(r, step);
      r.car.crossing = crossing;
      this.crossings.push(crossing);
    }
  }

  /** Turns back cars that were cleared to go, if the light changed and they can still stop. */
  private stopForLights(step: number): void {
    if (!this.junction.lights) return;
    for (let i = this.crossings.length - 1; i >= 0; i--) {
      const { car, connector, startsAt } = this.crossings[i]!;
      const gap = startsAt - car.d;
      if (gap <= 0 || !canStop(car, gap) || this.lightAllows(car, connector, gap, step)) continue;
      this.crossings[i]!.done = true;
      car.crossing = undefined;
      this.crossings.splice(i, 1);
    }
  }

  /** Did this car just pull out in front of someone who had no reason to stop? */
  private noteCuttingIn(r: Request, step: number): void {
    for (const { lane, leg } of this.arrivals) {
      if (leg.mustStop || lane === r.connector.from) continue;
      // Only the first car in the lane can be surprised. The rest follow it.
      const car = this.queues.get(lane)!.find((c) => !c.crossing);
      const other = car && this.describe(car, leg, step);
      if (!other || car.v < CLOSE_CALL_SPEED || this.lightFor(other.connector, step) !== 'green') continue;
      const conflict = r.connector.conflicts.get(other.connector);
      if (!conflict || this.spareBefore(r, other) >= CLOSE_CALL) continue;
      this.nearMisses.push({ car: r.car.id, point: conflict.point, step });
      return;
    }
  }

  /** The first car in each lane, if it is ready to go, in order of turn. */
  private requests(step: number): Request[] {
    const ready: Request[] = [];
    for (const { lane, leg } of this.arrivals) {
      const car = this.queues.get(lane)!.find((c) => !c.crossing);
      if (!car) continue;
      const request = this.describe(car, leg, step);
      if (!request) continue;
      if (!this.lightAllows(car, request.connector, request.gap, step)) continue;
      if (leg.mustStop) {
        if (car.stoppedAt === undefined && car.v < STOPPED && request.gap < 2) car.stoppedAt = step;
        if (car.stoppedAt === undefined || (step - car.stoppedAt) * this.stepSeconds < LOOK_AROUND) continue;
        car.askedAt = car.stoppedAt;
      } else {
        const braking = (car.v * car.v) / (2 * COMFORTABLE_BRAKING);
        if (request.gap > braking + car.v * 0.5 + 2) continue;
        car.askedAt ??= step;
      }
      ready.push(request);
    }
    return ready.sort(
      (a, b) =>
        a.rank - b.rank || a.car.askedAt! - b.car.askedAt! || a.car.id - b.car.id,
    );
  }

  /** What the traffic lights show this movement. Always green without lights. */
  lightFor(connector: Connector, step: number): Light {
    return this.junction.lights?.light(movementOf(connector), step * this.stepSeconds) ?? 'green';
  }

  private lightAllows(car: Car, connector: Connector, gap: number, step: number): boolean {
    const light = this.lightFor(connector, step);
    if (light === 'green') return true;
    // Someone who has been waiting to turn may finish as the light changes.
    const turning = !goesStraight(connector) && car.askedAt !== undefined && gap < 3;
    if (light === 'yellow') return turning || !canStop(car, gap);
    return turning && this.junction.lights!.justEnded(movementOf(connector), step * this.stepSeconds);
  }

  private describe(car: Car, leg: Leg, step: number): Request | undefined {
    const next = car.route.segments[car.part + 1];
    if (next?.kind !== 'connector') return undefined;
    const startsAt = car.route.starts[car.part + 1]!;
    const waited = car.askedAt === undefined ? 0 : (step - car.askedAt) * this.stepSeconds;
    const rank = waited > COURTESY ? -1 : usualRank(next, leg);
    return { car, connector: next, leg, startsAt, gap: startsAt - car.d, rank };
  }

  private mustWait(r: Request, waiting: readonly Request[], noRoom: ReadonlySet<Car>, step: number): boolean {
    // Take turns: do not jump ahead of someone who was here first.
    for (const w of waiting) {
      if (r.connector.conflicts.has(w.connector)) return true;
    }
    // Wait for cars already crossing, unless they will be clear in time.
    for (const c of this.crossings) {
      const mine = r.connector.conflicts.get(c.connector);
      if (!mine) continue;
      const theirTime = timeToCover(c.startsAt + clearPoint(r.connector, c.connector) - c.car.d, c.car.v, c.connector.speed) + SPARE;
      const myTime = timeToCover(r.gap + mine.start - HOLD_BACK, r.car.v, r.connector.speed);
      if (theirTime > myTime) return true;
    }
    // Leave a gap for cars that have priority and are on their way.
    for (const { lane, leg } of this.arrivals) {
      if (leg.mustStop || lane === r.connector.from) continue;
      for (const car of this.queues.get(lane)!) {
        if (car.crossing) continue;
        const other = this.describe(car, leg, step);
        // A red light holds back everyone in the lane.
        if (other && this.lightFor(other.connector, step) === 'red') break;
        if (other && !noRoom.has(car) && r.rank > other.rank && !this.fitsBefore(r, other)) return true;
        // Whoever is behind a waiting car is not coming yet. Without this, two
        // facing left turns would each wait forever for the car behind the other.
        if (car.v < HELD_UP) break;
      }
    }
    return false;
  }

  /** Is there enough time for `r` to go first, in its driver's opinion? */
  private fitsBefore(r: Request, other: Request): boolean {
    const [cautious, pushy] = SAFE_GAP[r.leg.mustStop ? 'sign' : this.junction.lights ? 'lights' : 'none'];
    return this.spareBefore(r, other) >= cautious + (pushy - cautious) * r.car.nerve;
  }

  /** Seconds from `r` being out of the way to `other` reaching the same spot. */
  private spareBefore(r: Request, other: Request): number {
    const mine = r.connector.conflicts.get(other.connector);
    if (!mine) return Infinity;
    const theirs = other.connector.conflicts.get(r.connector)!;
    const myEnd = mine.kind === 'merge' ? Math.min(mine.end, mine.start + 2 * CAR_LENGTH) : mine.end;
    const clear = timeToCover(r.gap + myEnd + CAR_LENGTH, r.car.v, r.connector.speed);
    const arrive = timeToCover(other.gap + theirs.start, other.car.v, other.car.route.segments[other.car.part]!.speed);
    return arrive - clear;
  }

  /** Is there space beyond the junction for this car and those already going? */
  private hasRoom(connector: Connector): boolean {
    const lane = connector.to;
    const queue = this.queues.get(lane)!;
    const last = queue[queue.length - 1];
    const each = CAR_LENGTH + STANDING_GAP;
    let room = lane.path.length;
    if (last) {
      // A car that is moving will have left more room by the time it matters.
      room = last.d - last.route.starts[last.part]! - CAR_LENGTH + (last.v * last.v) / (2 * COMFORTABLE_BRAKING);
    }
    let coming = 1;
    for (const c of this.crossings) if (c.connector.to === lane && segmentOf(c.car) !== lane) coming++;
    return room >= coming * each;
  }
}

const canStop = (car: Car, gap: number): boolean => (car.v * car.v) / (2 * YELLOW_BRAKING) <= gap;

function usualRank(connector: Connector, leg: Leg): number {
  if (leg.mustStop) return 3;
  if (goesStraight(connector)) return 0;
  return connector.turn > 0 ? 1 : 2;
}

/**
 * How far along `first` a car must be before one on `second` can carry on into
 * the stretch where they conflict. When both join the same lane, that is far
 * enough ahead to fall in behind it. Otherwise it must be past completely.
 */
function clearPoint(second: Connector, first: Connector): number {
  const mine = second.conflicts.get(first)!;
  const theirs = first.conflicts.get(second)!;
  if (mine.kind !== 'merge') return theirs.end + CLEAR_BEHIND + CAR_LENGTH;
  const stretch = second.path.length - mine.start;
  return Math.max(theirs.start, first.path.length - stretch) + CAR_LENGTH + STANDING_GAP;
}

/** Is `other` far enough along for `crossing` to carry on past where they conflict? */
export const isClear = (crossing: Crossing, other: Crossing): boolean =>
  other.done || other.car.d - other.startsAt >= clearPoint(crossing.connector, other.connector);

/** Top speed allowed by the cars this one must give way to while crossing. */
export function yieldingSpeed(crossing: Crossing): number {
  let limit = Infinity;
  const s = crossing.car.d - crossing.startsAt;
  for (const other of crossing.yieldsTo) {
    if (isClear(crossing, other)) continue;
    const { start } = crossing.connector.conflicts.get(other.connector)!;
    limit = Math.min(limit, approachSpeed(Math.max(start - HOLD_BACK, 0) - s));
  }
  return limit;
}
