import type { Junction, Lane, Network, Segment } from '../road/network';
import { LayoutError } from '../road/layout';
import { findRoutes, type Route } from '../road/routes';
import { LiveSignals } from '../road/signals';
import { CAR_LENGTH, leftInSegment, segmentOf, type Car } from './car';
import { isClear, JunctionRules, yieldingSpeed } from './junction-rules';
import { ACCELERATION, approachSpeed, follow, HARDEST_BRAKING, HEADWAY, STANDING_GAP } from './motion';
import { mixSeed, randomFrom } from './random';

export const STEP_SECONDS = 1 / 30;
/** Farthest ahead a driver looks, in meters. */
const LOOK_AHEAD = 80;
/** Seconds one car can stand still before the run is called off. */
const GRIDLOCK_SECONDS = 240;
const MOVING = 0.1;

export interface Options {
  /** Multiplies every traffic volume. */
  volume?: number;
  /** Most cars kept waiting off the map on each stream. The rest go another way. */
  maxWaiting?: number;
}

export interface Stats {
  seconds: number;
  /** Cars on the map now. */
  driving: number;
  /** Cars that could not get onto the map because of a backup. */
  waitingToEnter: number;
  finished: number;
  /**
   * Average seconds lost per car so far, compared with an empty road. Counts
   * cars still driving or waiting to enter, so a backup cannot hide.
   */
  averageDelay: number;
  nearMisses: number;
  /** Cars that came in on each road, and the seconds they have lost in total. */
  roads: Map<string, { cars: number; delay: number }>;
}

interface Arrival {
  step: number;
  id: number;
  nerve: number;
  routes: Route[];
}

/**
 * Traffic on a road network. Contains no drawing code. Every step is the same
 * length and every random number comes from the seed, so a design always gives
 * the same result, however fast it is played.
 */
export class Simulation {
  readonly cars: Car[] = [];
  readonly rules: JunctionRules[];
  status: 'running' | 'gridlock' = 'running';
  step = 0;
  private readonly rulesAt: Map<Junction, JunctionRules>;
  /** Cars on each lane and connector, front car first. */
  private readonly queues = new Map<Segment, Car[]>();
  private readonly sources: { next: () => Arrival; waiting: Arrival[]; upcoming: Arrival }[] = [];
  private nextId = 0;
  private readonly finished = new Map<string, { cars: number; delay: number }>();

  constructor(
    readonly network: Network,
    private readonly options: Options = {},
  ) {
    for (const s of [...network.lanes, ...network.connectors]) this.queues.set(s, []);
    this.rules = network.junctions.map((j) => new JunctionRules(j, this.queues as Map<Lane, Car[]>, STEP_SECONDS));
    this.rulesAt = new Map(this.rules.map((r) => [r.junction, r]));
    this.addSources(options.volume ?? 1);
  }

  get stats(): Stats {
    const now = this.step;
    const roads = new Map([...this.finished].map(([road, t]) => [road, { ...t }]));
    const add = (route: Route, delay: number): void => tally(roads, route, delay);
    let finished = 0;
    for (const { cars } of roads.values()) finished += cars;
    for (const car of this.cars) {
      const share = Math.min(1, car.d / car.route.length);
      add(car.route, Math.max(0, (now - car.dueAt) * STEP_SECONDS - car.route.freeTime * share));
    }
    let waitingToEnter = 0;
    for (const { waiting } of this.sources) {
      waitingToEnter += waiting.length;
      for (const arrival of waiting) add(arrival.routes[0]!, (now - arrival.step) * STEP_SECONDS);
    }
    let cars = 0;
    let lost = 0;
    for (const t of roads.values()) {
      cars += t.cars;
      lost += t.delay;
    }
    return {
      seconds: now * STEP_SECONDS,
      driving: this.cars.length,
      waitingToEnter,
      finished,
      averageDelay: cars === 0 ? 0 : lost / cars,
      nearMisses: this.rules.reduce((n, r) => n + r.nearMisses.length, 0),
      roads,
    };
  }

  advance(steps = 1): void {
    for (let i = 0; i < steps && this.status === 'running'; i++) this.tick();
  }

  private tick(): void {
    this.step++;
    this.addCars();
    for (const r of this.rules) r.update(this.step);
    // Everyone decides from the same moment, and only then does anyone move.
    for (const car of this.cars) car.acceleration = this.decide(car);
    for (const car of this.cars) this.move(car);
    // Waiting at a light the player is holding is nobody's gridlock.
    if (this.network.junctions.some((j) => j.lights instanceof LiveSignals && j.lights.held !== undefined)) {
      for (const car of this.cars) if (car.movedAt < this.step) car.movedAt++;
    }
    this.removeFinished();
    const longAgo = this.step - GRIDLOCK_SECONDS / STEP_SECONDS;
    if (this.cars.some((car) => car.movedAt < longAgo)) this.status = 'gridlock';
  }

  /**
   * One stream of cars per pair of start and finish. Each stream has its own
   * random numbers, so changing the road never changes when cars turn up.
   */
  private addSources(volume: number): void {
    const problems: string[] = [];
    for (const { from, to, perHour } of this.network.layout.traffic) {
      const routes = findRoutes(this.network, from, to);
      if (routes.length === 0) {
        problems.push(`Traffic from "${from}" cannot reach "${to}" on these roads.`);
        continue;
      }
      const rate = (perHour * volume) / 3600;
      if (rate <= 0) continue;
      const random = randomFrom(mixSeed(this.network.layout.seed, JSON.stringify([from, to])));
      // Drivers' characters come from their own stream, so traffic stays the same.
      const nerve = randomFrom(mixSeed(this.network.layout.seed, JSON.stringify(['nerve', from, to])));
      // Gaps vary from half to one and a half times the usual, so that a run
      // tests the design and not the luck of one big bunch of cars.
      let seconds = -random() / rate;
      const next = (): Arrival => {
        seconds += (0.5 + random()) / rate;
        return { step: Math.max(1, Math.ceil(seconds / STEP_SECONDS)), id: 0, nerve: nerve(), routes };
      };
      this.sources.push({ next, waiting: [], upcoming: next() });
    }
    if (problems.length > 0) throw new LayoutError(this.network.layout.name, problems);
  }

  private addCars(): void {
    for (const source of this.sources) {
      while (source.upcoming.step <= this.step) {
        const full = source.waiting.length >= (this.options.maxWaiting ?? Infinity);
        if (!full) source.waiting.push({ ...source.upcoming, id: this.nextId++ });
        source.upcoming = source.next();
      }
    }
    // First come, first served, even where streams share a lane.
    const due = this.sources.filter((s) => s.waiting.length > 0).sort((a, b) => a.waiting[0]!.id - b.waiting[0]!.id);
    for (const source of due) {
      const arrival = source.waiting[0]!;
      let best: { route: Route; room: number; ahead: Car | undefined; count: number } | undefined;
      for (const route of arrival.routes) {
        const queue = this.queues.get(route.segments[0]!)!;
        const ahead = queue[queue.length - 1];
        const room = ahead ? ahead.d - CAR_LENGTH : Infinity;
        // Wait for enough space to join at the speed of the car ahead.
        if (room < STANDING_GAP * 2 + (ahead?.v ?? 0) * HEADWAY) continue;
        if (!best || queue.length < best.count) best = { route, room, ahead, count: queue.length };
      }
      if (!best) continue;
      source.waiting.shift();
      const speed = best.route.segments[0]!.speed;
      const space = best.room - STANDING_GAP;
      const safe = best.ahead ? Math.min(space / HEADWAY, approachSpeed(space, best.ahead.v)) : speed;
      const car: Car = {
        id: arrival.id,
        route: best.route,
        part: 0,
        d: 0,
        previousD: 0,
        v: Math.min(speed, safe),
        acceleration: 0,
        nerve: arrival.nerve,
        dueAt: arrival.step,
        movedAt: this.step,
        stoppedAt: undefined,
        askedAt: undefined,
        crossing: undefined,
      };
      this.cars.push(car);
      this.queues.get(best.route.segments[0]!)!.push(car);
    }
  }

  private decide(car: Car): number {
    const segment = segmentOf(car);
    const limit = segment.speed;
    // The most this car may do right now, given what is coming up.
    let cap = car.crossing ? yieldingSpeed(car.crossing) : Infinity;

    // Slow down in time for turns ahead.
    let ahead = leftInSegment(car);
    for (let i = car.part + 1; i < car.route.segments.length && ahead < LOOK_AHEAD; i++) {
      const next = car.route.segments[i]!;
      if (next.speed < segment.speed) cap = Math.min(cap, approachSpeed(ahead, next.speed));
      ahead += next.path.length;
    }
    if (segment.kind === 'lane') {
      const s = car.d - car.route.starts[car.part]!;
      for (const bend of segment.bends) if (s < bend.end) cap = Math.min(cap, approachSpeed(bend.start - s, bend.speed));
    }

    let acceleration = follow(car.v, limit);
    const leader = this.leaderOf(car);
    if (leader) acceleration = Math.min(acceleration, follow(car.v, limit, leader.gap, leader.v));

    // Stop at the line until cleared.
    if (segment.kind === 'lane' && !this.clearedFor(car) && car.part + 1 < car.route.segments.length) {
      cap = Math.min(cap, approachSpeed(leftInSegment(car) - 0.3));
    }
    if (cap < Infinity) acceleration = Math.min(acceleration, (cap - car.v) / STEP_SECONDS);
    return Math.max(-HARDEST_BRAKING, Math.min(ACCELERATION, acceleration));
  }

  /** Has the car been cleared for the junction at the end of its lane? */
  private clearedFor(car: Car): boolean {
    return car.crossing !== undefined && car.crossing.startsAt > car.d;
  }

  private leaderOf(car: Car): { gap: number; v: number } | undefined {
    let best: { gap: number; v: number } | undefined;
    const consider = (gap: number, v: number): void => {
      if (!best || gap < best.gap) best = { gap, v };
    };

    const queue = this.queues.get(segmentOf(car))!;
    const place = queue.indexOf(car);
    if (place > 0) {
      const other = queue[place - 1]!;
      consider(car.route.starts[car.part]! - other.route.starts[other.part]! + other.d - CAR_LENGTH - car.d, other.v);
    }
    let segmentStart = car.route.starts[car.part]!;
    for (let i = car.part; i < car.route.segments.length; i++) {
      const segment = car.route.segments[i]!;
      if (i > car.part) {
        if (segmentStart - car.d > LOOK_AHEAD) break;
        const others = this.queues.get(segment)!;
        const last = others[others.length - 1];
        if (last) {
          consider(segmentStart + last.d - last.route.starts[last.part]! - CAR_LENGTH - car.d, last.v);
          break;
        }
      }
      segmentStart += segment.path.length;
    }

    // Cars that share part of a junction with this one, on a different path.
    const at = segmentOf(car).kind === 'connector' ? car.part : car.part + 1;
    const connector = car.route.segments[at];
    if (connector?.kind === 'connector') {
      const start = car.route.starts[at]!;
      const mine = car.d - start;
      for (const other of this.rulesAt.get(connector.junction)!.crossings) {
        if (other.car === car) continue;
        const theirs = other.car.d - other.startsAt;
        const shared = connector.shared.get(other.connector);
        if (shared !== undefined) {
          // Left the same lane for another road: follow until it has turned off.
          if (theirs > mine && theirs - CAR_LENGTH < shared) consider(theirs - CAR_LENGTH - mine, other.car.v);
          continue;
        }
        if (!car.crossing?.yieldsTo.includes(other)) continue;
        if (connector.to === other.connector.to && isClear(car.crossing, other)) {
          // Joining the same lane: fall in behind, measured from where they join.
          const gap = connector.path.length - mine - (other.connector.path.length - theirs) - CAR_LENGTH;
          consider(gap, other.car.v);
        }
      }
    }
    return best;
  }

  private move(car: Car): void {
    car.previousD = car.d;
    car.v = Math.max(0, car.v + car.acceleration * STEP_SECONDS);
    car.d += car.v * STEP_SECONDS;
    if (car.v > MOVING) car.movedAt = this.step;
    while (car.part + 1 < car.route.segments.length && leftInSegment(car) <= 0) {
      const queue = this.queues.get(segmentOf(car))!;
      queue.splice(queue.indexOf(car), 1);
      if (segmentOf(car).kind === 'lane') {
        car.stoppedAt = undefined;
        car.askedAt = undefined;
      }
      car.part++;
      this.queues.get(segmentOf(car))!.push(car);
    }
  }

  private removeFinished(): void {
    for (let i = this.cars.length - 1; i >= 0; i--) {
      const car = this.cars[i]!;
      if (car.d - CAR_LENGTH < car.route.length) continue;
      const queue = this.queues.get(segmentOf(car))!;
      queue.splice(queue.indexOf(car), 1);
      this.cars.splice(i, 1);
      tally(this.finished, car.route, Math.max(0, (this.step - car.dueAt) * STEP_SECONDS - car.route.freeTime - CAR_LENGTH / segmentOf(car).speed));
    }
  }
}

/** Adds one car's delay to the totals for the road it came in on. */
function tally(roads: Map<string, { cars: number; delay: number }>, route: Route, delay: number): void {
  const first = route.segments[0] as Lane;
  const t = roads.get(first.road.id) ?? { cars: 0, delay: 0 };
  t.cars++;
  t.delay += delay;
  roads.set(first.road.id, t);
}
