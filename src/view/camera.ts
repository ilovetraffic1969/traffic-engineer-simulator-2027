import type { Junction, Network } from '../road/network';
import { vec, type Vec } from '../road/vec';

const MARGIN = 4;
/** Meters of road to show past the stop lines in a close-up. */
const CLOSE_UP_ROAD = 55;
/** A close-up never makes things bigger than this, in points per meter. */
const CLOSE_UP_LIMIT = 5;

/** Where the player has moved the map to. */
export interface Look {
  scale: number;
  middle: Vec;
}

/** Most points per meter when zooming in. */
export const CLOSEST = 14;

/** Fits the whole map on the screen, whatever its shape, unless told where to look. */
export class Camera {
  readonly scale: number;
  readonly middle: Vec;
  /** The scale at which everything fits. */
  readonly whole: number;

  constructor(
    network: Network,
    private readonly width: number,
    private readonly height: number,
    /** Move in on this junction instead of showing everything. */
    closeUp?: Junction,
    look?: Look,
  ) {
    const points = network.layout.roads.flatMap((r) => r.line);
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const all = Math.min(width / (right - left + 2 * MARGIN), height / (bottom - top + 2 * MARGIN));
    const reach = closeUp ? Math.max(...closeUp.legs.map((l) => l.setback)) + CLOSE_UP_ROAD : 0;
    const near = closeUp ? Math.max(all, Math.min(CLOSE_UP_LIMIT, (width + height) / 2 / (2 * reach))) : all;
    this.whole = all;
    if (look) {
      const limit = (n: number, low: number, high: number): number => Math.min(high, Math.max(low, n));
      // Never look past the edge of the map. If all of it fits, center it.
      const within = (n: number, low: number, high: number, seen: number): number =>
        seen >= high - low ? (low + high) / 2 : limit(n, low + seen / 2, high - seen / 2);
      this.scale = limit(look.scale, all, CLOSEST);
      this.middle = vec(within(look.middle.x, left, right, width / this.scale), within(look.middle.y, top, bottom, height / this.scale));
      return;
    }
    // If everything fits anyway, center everything.
    this.scale = near;
    this.middle = closeUp && near > all ? closeUp.center : vec((left + right) / 2, (top + bottom) / 2);
  }

  /** Makes a canvas draw in meters. `density` is pixels per point. */
  apply(ctx: CanvasRenderingContext2D, density: number): void {
    const k = this.scale * density;
    ctx.setTransform(k, 0, 0, k, (this.width / 2) * density - this.middle.x * k, (this.height / 2) * density - this.middle.y * k);
  }

  toScreen(p: Vec): Vec {
    return vec((p.x - this.middle.x) * this.scale + this.width / 2, (p.y - this.middle.y) * this.scale + this.height / 2);
  }

  toWorld(x: number, y: number): Vec {
    return vec((x - this.width / 2) / this.scale + this.middle.x, (y - this.height / 2) / this.scale + this.middle.y);
  }
}
