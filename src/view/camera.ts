import type { Junction, Network } from '../road/network';
import { vec, type Vec } from '../road/vec';

const MARGIN = 4;
/** Meters of road to show past the stop lines in a close-up. */
const CLOSE_UP_ROAD = 28;

/** Fits the whole map on the screen, whatever its shape. */
export class Camera {
  readonly scale: number;
  private readonly middle: Vec;

  constructor(
    network: Network,
    private readonly width: number,
    private readonly height: number,
    /** Move in on this junction instead of showing everything. */
    closeUp?: Junction,
  ) {
    const points = network.layout.roads.flatMap((r) => r.line);
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const all = Math.min(width / (right - left + 2 * MARGIN), height / (bottom - top + 2 * MARGIN));
    const reach = closeUp ? Math.max(...closeUp.legs.map((l) => l.setback)) + CLOSE_UP_ROAD : 0;
    this.middle = closeUp ? closeUp.center : vec((left + right) / 2, (top + bottom) / 2);
    this.scale = closeUp ? Math.max(all, Math.min(width, height) / (2 * reach)) : all;
  }

  /** Makes a canvas draw in meters. `density` is pixels per point. */
  apply(ctx: CanvasRenderingContext2D, density: number): void {
    const k = this.scale * density;
    ctx.setTransform(k, 0, 0, k, (this.width / 2) * density - this.middle.x * k, (this.height / 2) * density - this.middle.y * k);
  }

  toWorld(x: number, y: number): Vec {
    return vec((x - this.width / 2) / this.scale + this.middle.x, (y - this.height / 2) / this.scale + this.middle.y);
  }
}
