import type { Connector, Junction, Leg, Network } from '../road/network';
import { along, distance, dot, fromBearing, sub } from '../road/vec';
import { STEP_SECONDS, type Simulation } from '../sim/simulation';
import { Camera } from './camera';
import { drawCars } from './draw-cars';
import { drawConflicts, drawEdges, drawPaths, drawRoads } from './draw-roads';
import { drawLights, drawNearMisses, type Shown } from './draw-signals';
import { readPalette, type Palette } from './palette';

/** Extra lines drawn over the pavement. */
export interface Overlay {
  paths?: readonly Connector[];
  /** Draw the paths as cleared to go. */
  go?: boolean;
  conflicts?: readonly Connector[];
  /** Show lamps like this while nothing is running. */
  lights?: Shown;
  /** Move in on this junction. */
  closeUp?: Junction;
}

/** The map on screen. It draws, and reports taps, and decides nothing else. */
export class MapView {
  onTap: ((leg: Leg | undefined) => void) | undefined;
  private overlay: Overlay = {};
  private camera: Camera | undefined;
  private network: Network | undefined;
  private readonly ctx: CanvasRenderingContext2D;
  /** The parts that do not move, drawn once and reused every frame. */
  private readonly fixed = document.createElement('canvas');
  private readonly colors: Palette = readPalette();
  private readonly watcher: ResizeObserver;
  private density = 1;
  private stale = true;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    this.watcher = new ResizeObserver(() => (this.stale = true));
    this.watcher.observe(canvas);
    canvas.addEventListener('pointerup', (e) => {
      const box = canvas.getBoundingClientRect();
      if (this.camera && this.onTap) this.onTap(this.legAt(e.clientX - box.left, e.clientY - box.top));
    });
  }

  close(): void {
    this.watcher.disconnect();
  }

  show(network: Network | undefined, overlay: Overlay = {}): void {
    this.network = network;
    this.overlay = overlay;
    this.stale = true;
  }

  draw(sim: Simulation | undefined, blend = 1): void {
    if (this.stale) this.prepare();
    const { ctx, network, colors } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    if (!network || !this.camera) return;
    ctx.drawImage(this.fixed, 0, 0);
    this.camera.apply(ctx, this.density);
    if (sim) {
      for (const j of network.junctions) {
        if (j.lights) drawLights(ctx, j, (m) => j.lights!.light(m, sim.step * STEP_SECONDS), colors);
      }
      drawCars(ctx, sim.cars, blend, colors);
      for (const r of sim.rules) drawNearMisses(ctx, r.nearMisses, sim.step, colors);
    } else if (this.overlay.lights) {
      for (const j of network.junctions) drawLights(ctx, j, this.overlay.lights, colors);
    }
    drawEdges(ctx, network, colors);
  }

  private prepare(): void {
    this.stale = false;
    const { clientWidth: width, clientHeight: height } = this.canvas;
    this.density = Math.min(2, window.devicePixelRatio || 1);
    for (const c of [this.canvas, this.fixed]) {
      c.width = Math.max(1, Math.round(width * this.density));
      c.height = Math.max(1, Math.round(height * this.density));
    }
    this.camera = undefined;
    if (!this.network || width === 0 || height === 0) return;
    this.camera = new Camera(this.network, width, height, this.overlay.closeUp);
    const ctx = this.fixed.getContext('2d')!;
    this.camera.apply(ctx, this.density);
    drawRoads(ctx, this.network, this.colors);
    const { paths, go, conflicts } = this.overlay;
    if (paths) drawPaths(ctx, paths, this.colors[go ? 'path-go' : 'path']);
    if (conflicts) drawConflicts(ctx, conflicts, this.colors);
  }

  private legAt(x: number, y: number): Leg | undefined {
    const network = this.network!;
    const p = this.camera!.toWorld(x, y);
    const reach = Math.max(8, 26 / this.camera!.scale);
    let nearest: Leg | undefined;
    let least = reach;
    for (const j of network.junctions) {
      for (const leg of j.legs) {
        const out = fromBearing(leg.bearing);
        const far = dot(sub(p, j.center), out);
        if (far < leg.setback * 0.7) continue;
        const d = distance(p, along(j.center, out, far));
        const line = leg.road.line;
        const total = distance(line[0]!, line[line.length - 1]!);
        const linked = network.junctions.some((o) => o !== j && (o.id === leg.road.from || o.id === leg.road.to));
        if (d < least && far <= (linked ? total / 2 : total + reach)) {
          least = d;
          nearest = leg;
        }
      }
    }
    return nearest;
  }
}
