import { STEP_SECONDS, type Simulation } from '../sim/simulation';

/** Most steps in one frame, so a slow device lags instead of freezing. */
const MAX_STEPS = 24;

/** Plays a simulation in real time, at any speed. */
export class Player {
  sim: Simulation | undefined;
  playing = true;
  speed = 1;
  private owed = 0;

  load(sim: Simulation | undefined): void {
    this.sim = sim;
    this.owed = 0;
  }

  /** Moves on by `elapsed` real seconds, but never past step `last`. */
  tick(elapsed: number, last = Infinity): void {
    if (!this.sim || !this.playing || this.sim.status !== 'running') return;
    this.owed += (elapsed * this.speed) / STEP_SECONDS;
    const steps = Math.min(MAX_STEPS, Math.floor(this.owed), last - this.sim.step);
    this.sim.advance(steps);
    this.owed = Math.min(1, this.owed - steps);
  }

  /** How far between the last step and the next to draw the cars. */
  get blend(): number {
    return Math.min(1, this.owed);
  }
}

/** Calls `draw` every frame with the seconds since the last one. Returns a stop. */
export function everyFrame(draw: (elapsed: number) => void): () => void {
  let id = 0;
  let last: number | undefined;
  const frame = (now: number): void => {
    const elapsed = Math.min(0.25, (now - (last ?? now)) / 1000);
    last = now;
    id = requestAnimationFrame(frame);
    draw(elapsed);
  };
  id = requestAnimationFrame(frame);
  return () => cancelAnimationFrame(id);
}
