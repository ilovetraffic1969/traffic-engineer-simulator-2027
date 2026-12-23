import type { Connector, Junction, Leg, Network } from '../road/network';
import { along, distance, dot, fromBearing, sub, type Vec } from '../road/vec';
import { STEP_SECONDS, type Simulation } from '../sim/simulation';
import { Camera } from './camera';
import { drawCars } from './draw-cars';
import { drawHonks } from './draw-honks';
import { drawConflicts, drawEdges, drawPaths, drawRoads } from './draw-roads';
import { drawLights, drawNearMisses } from './draw-signals';
import { readPalette, type Palette } from './palette';

export interface MapOptions {
  /** Extra lines over the pavement. */
  paths?: readonly Connector[];
  conflicts?: readonly Connector[];
  /** Move in on this junction if the screen is small. */
  closeUp?: Junction;
  /** Show who may go at the lights, and drop old near misses. */
  building?: boolean;
}

/** What is under a finger: a road, or the middle of a junction. */
export interface Hit {
  junction: Junction;
  leg?: Leg;
}

/** Fingers wobble. Moving less than this many points is still a tap. */
const TAP_SLOP = 12;

/** The map on screen. It draws, and reports taps and strokes, and decides nothing else. */
export class MapView {
  onTap: ((hit: Hit | undefined) => void) | undefined;
  /** A line drawn from one road to another. Without this, strokes do nothing. */
  onStroke: ((from: Leg, to: Leg, junction: Junction) => void) | undefined;
  /** Something to point at. */
  glow: Hit | undefined;
  private options: MapOptions = {};
  private camera: Camera | undefined;
  private network: Network | undefined;
  private readonly ctx: CanvasRenderingContext2D;
  /** The parts that do not move, drawn once and reused every frame. */
  private readonly fixed = document.createElement('canvas');
  private readonly colors: Palette = readPalette();
  private readonly watcher: ResizeObserver;
  private density = 1;
  private stale = true;
  private tapped: { hit: Hit | undefined } | undefined;
  private stroke: { id: number; points: Vec[]; from: Hit | undefined; to: Hit | undefined; moved: boolean } | undefined;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    this.watcher = new ResizeObserver(() => (this.stale = true));
    this.watcher.observe(canvas);
    canvas.addEventListener('pointerdown', (e) => this.press(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerup', (e) => this.lift(e));
    canvas.addEventListener('pointercancel', () => (this.stroke = undefined));
    // Taps wait for the click that ends them. Acting sooner could put a menu
    // under the finger, and the click would then press whatever is there.
    canvas.addEventListener('click', () => this.tap());
  }

  close(): void {
    this.watcher.disconnect();
  }

  show(network: Network | undefined, options: MapOptions = {}): void {
    this.network = network;
    this.options = options;
    this.stale = true;
  }

  /** Call after changing signs or lights on the network being shown. */
  refresh(): void {
    this.stale = true;
  }

  draw(sim: Simulation | undefined, blend = 1): void {
    if (this.stale) this.prepare();
    const { ctx, network, camera, colors } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    if (!network || !camera) return;
    ctx.drawImage(this.fixed, 0, 0);
    camera.apply(ctx, this.density);
    if (sim) {
      const building = this.options.building ?? false;
      for (const j of network.junctions) {
        if (j.lights) drawLights(ctx, j, (m) => j.lights!.light(m, sim.step * STEP_SECONDS), building, colors);
      }
      drawCars(ctx, sim.cars, blend, colors);
      for (const r of sim.rules) drawNearMisses(ctx, r.nearMisses, sim.step, building, colors);
    }
    drawEdges(ctx, network, colors);
    if (sim) drawHonks(ctx, sim.cars, sim.step, camera.scale, colors);
    if (this.glow) this.drawGlow(this.glow);
    this.drawStroke();
  }

  /** What is at this point of the page? */
  hitAt(clientX: number, clientY: number): Hit | undefined {
    const box = this.canvas.getBoundingClientRect();
    const [x, y] = [clientX - box.left, clientY - box.top];
    if (!this.network || !this.camera || x < 0 || y < 0 || x > box.width || y > box.height) return undefined;
    const p = this.camera.toWorld(x, y);
    const reach = Math.max(8, 26 / this.camera.scale);
    let nearest: Hit | undefined;
    let least = reach;
    for (const junction of this.network.junctions) {
      if (distance(p, junction.center) < Math.min(...junction.legs.map((l) => l.setback)) * 0.85) return { junction };
      for (const leg of junction.legs) {
        const out = fromBearing(leg.bearing);
        const far = dot(sub(p, junction.center), out);
        if (far < leg.setback * 0.7) continue;
        const d = distance(p, along(junction.center, out, far));
        const line = leg.road.line;
        const total = distance(line[0]!, line[line.length - 1]!);
        const linked = this.network.junctions.some((o) => o !== junction && (o.id === leg.road.from || o.id === leg.road.to));
        if (d < least && far <= (linked ? total / 2 : total + reach)) {
          least = d;
          nearest = { junction, leg };
        }
      }
    }
    return nearest;
  }

  /** Where a road or junction is on the screen, from the top left of the map. */
  placeOf(hit: Hit): Vec {
    if (this.stale) this.prepare();
    return this.camera ? this.camera.toScreen(spotOf(hit)) : { x: 0, y: 0 };
  }

  private press(e: PointerEvent): void {
    if (this.stroke || !this.camera) return;
    this.tapped = undefined;
    this.stroke = { id: e.pointerId, points: [this.point(e)], from: this.hitAt(e.clientX, e.clientY), to: undefined, moved: false };
    this.canvas.setPointerCapture(e.pointerId);
  }

  private move(e: PointerEvent): void {
    const { stroke } = this;
    if (stroke?.id !== e.pointerId) return;
    const p = this.point(e);
    if (distance(p, stroke.points[0]!) * this.camera!.scale > TAP_SLOP) stroke.moved = true;
    stroke.points.push(p);
    stroke.to = this.hitAt(e.clientX, e.clientY);
  }

  private lift(e: PointerEvent): void {
    const { stroke } = this;
    if (stroke?.id !== e.pointerId) return;
    this.stroke = undefined;
    if (!stroke.moved) {
      this.tapped = { hit: stroke.from };
      // Some browsers skip the click after a slightly wobbly tap.
      setTimeout(() => this.tap(), 120);
      return;
    }
    const { from, to } = stroke;
    if (from?.leg && to?.leg && from.leg !== to.leg && from.junction === to.junction) this.onStroke?.(from.leg, to.leg, from.junction);
  }

  private tap(): void {
    const { tapped } = this;
    this.tapped = undefined;
    if (tapped) this.onTap?.(tapped.hit);
  }

  private point(e: PointerEvent): Vec {
    const box = this.canvas.getBoundingClientRect();
    return this.camera!.toWorld(e.clientX - box.left, e.clientY - box.top);
  }

  /** The line being drawn, and the turn it will become. */
  private drawStroke(): void {
    const { ctx, stroke, colors } = this;
    if (!stroke?.moved || !stroke.from?.leg || !this.onStroke) return;
    const { leg, junction } = stroke.from;
    const to = stroke.to?.leg;
    if (to) drawPaths(ctx, junction.connectors.filter((c) => leg.arriving.includes(c.from) && to.leaving.includes(c.to)), colors.ink);
    ctx.beginPath();
    stroke.points.forEach((p) => ctx.lineTo(p.x, p.y));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 4 / this.camera!.scale;
    ctx.strokeStyle = colors.ink;
    ctx.globalAlpha = 0.7;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  private drawGlow(hit: Hit): void {
    const { ctx, colors } = this;
    const p = spotOf(hit);
    const beat = (performance.now() / 1200) % 1;
    const size = 22 / this.camera!.scale;
    ctx.strokeStyle = colors.glow;
    for (const [r, alpha] of [[size, 1], [size * (1 + beat * 0.7), 1 - beat]] as const) {
      ctx.globalAlpha = alpha;
      ctx.lineWidth = 4 / this.camera!.scale;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  private prepare(): void {
    this.stale = false;
    const { clientWidth: width, clientHeight: height } = this.canvas;
    this.density = Math.min(2, window.devicePixelRatio || 1);
    const [w, h] = [width, height].map((n) => Math.max(1, Math.round(n * this.density))) as [number, number];
    for (const c of [this.canvas, this.fixed]) {
      if (c.width !== w) c.width = w;
      if (c.height !== h) c.height = h;
    }
    this.camera = undefined;
    if (!this.network || width === 0 || height === 0) return;
    this.camera = new Camera(this.network, width, height, this.options.closeUp);
    const ctx = this.fixed.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    this.camera.apply(ctx, this.density);
    drawRoads(ctx, this.network, this.colors);
    const { paths, conflicts } = this.options;
    if (paths) drawPaths(ctx, paths, this.colors.path);
    if (conflicts) drawConflicts(ctx, conflicts, this.colors);
  }
}

/** The spot that stands for a road: a little way back from its stop line. */
const spotOf = ({ junction, leg }: Hit): Vec => (leg ? along(junction.center, fromBearing(leg.bearing), leg.setback + 14) : junction.center);
