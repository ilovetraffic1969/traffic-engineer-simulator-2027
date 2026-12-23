import type { Connector, Leg, Network } from '../road/network';
import { along, distance, dot, fromBearing, sub } from '../road/vec';
import type { Simulation } from '../sim/simulation';
import { Camera } from './camera';
import { drawCars } from './draw-cars';
import { drawConflicts, drawEdges, drawPaths, drawRoads } from './draw-roads';

export class MapView {
  showPaths = false;
  showConflicts = false;
  private selected: Leg | undefined;
  private camera: Camera | undefined;
  private network: Network | undefined;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly roads = document.createElement('canvas');
  private density = 1;
  private stale = true;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    new ResizeObserver(() => (this.stale = true)).observe(canvas);
    canvas.addEventListener('pointerup', (e) => {
      const box = canvas.getBoundingClientRect();
      this.tap(e.clientX - box.left, e.clientY - box.top);
    });
  }

  setNetwork(network: Network | undefined): void {
    this.network = network;
    this.selected = undefined;
    this.stale = true;
  }

  /** Call after changing what is shown. */
  refresh(): void {
    this.stale = true;
  }

  draw(sim: Simulation | undefined, blend: number): void {
    if (this.stale) this.prepare();
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    if (!sim || !this.network || !this.camera) return;
    this.ctx.drawImage(this.roads, 0, 0);
    this.camera.apply(this.ctx, this.density);
    drawCars(this.ctx, sim.cars, blend);
    drawEdges(this.ctx, this.network);
  }

  private prepare(): void {
    this.stale = false;
    const { clientWidth: width, clientHeight: height } = this.canvas;
    this.density = Math.min(2, window.devicePixelRatio || 1);
    for (const c of [this.canvas, this.roads]) {
      c.width = Math.max(1, Math.round(width * this.density));
      c.height = Math.max(1, Math.round(height * this.density));
    }
    this.camera = undefined;
    if (!this.network || width === 0 || height === 0) return;
    this.camera = new Camera(this.network, width, height);
    const ctx = this.roads.getContext('2d')!;
    this.camera.apply(ctx, this.density);
    drawRoads(ctx, this.network);
    const shown = this.shownConnectors();
    if (this.showPaths || this.selected) drawPaths(ctx, shown);
    if (this.showConflicts) drawConflicts(ctx, shown);
  }

  private shownConnectors(): Connector[] {
    const all = this.network!.connectors;
    const leg = this.selected;
    return leg ? all.filter((c) => leg.arriving.includes(c.from)) : all;
  }

  /** Tapping a road shows only the turns from it. Tapping again, or the ground, clears it. */
  private tap(x: number, y: number): void {
    if (!this.camera || !this.network) return;
    const p = this.camera.toWorld(x, y);
    const reach = Math.max(8, 22 / this.camera.scale);
    let nearest: Leg | undefined;
    let least = reach;
    for (const j of this.network.junctions) {
      for (const leg of j.legs) {
        const out = fromBearing(leg.bearing);
        const far = dot(sub(p, j.center), out);
        if (far < leg.setback * 0.7) continue;
        const d = distance(p, along(j.center, out, far));
        const line = leg.road.line;
        const total = distance(line[0]!, line[line.length - 1]!);
        const linked = this.network.junctions.some((o) => o !== j && (o.id === leg.road.from || o.id === leg.road.to));
        if (d < least && far <= (linked ? total / 2 : total + reach)) {
          least = d;
          nearest = leg;
        }
      }
    }
    this.selected = nearest === this.selected ? undefined : nearest;
    this.stale = true;
  }
}
