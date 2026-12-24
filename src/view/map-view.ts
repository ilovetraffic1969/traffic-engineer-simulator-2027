import type { Connector, Junction, Leg, Network } from '../road/network';
import { along, distance, dot, fromBearing, sub, type Vec } from '../road/vec';
import { STEP_SECONDS, type Simulation } from '../sim/simulation';
import { Camera, CLOSEST, type Look } from './camera';
import { drawCars } from './draw-cars';
import { drawHonks } from './draw-honks';
import { drawConflicts, drawEdges, drawFlow, drawPaths, drawRoads } from './draw-roads';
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
  /** A line drawn with a pencil from one road to another. Without this, a pencil moves the map like a finger does. */
  onStroke: ((from: Leg, to: Leg, junction: Junction) => void) | undefined;
  /** Paths to show cars flowing along, for a green that is being edited. */
  flow: { go: readonly Connector[]; clash: readonly Connector[] } | undefined;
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
  /** Where the player has zoomed or moved to, if anywhere. */
  private look: Look | undefined;
  /** Fingers on the map, and the spot of the map each one is holding. */
  private readonly fingers = new Map<number, Vec>();
  /** Something lying on top of the map, and which road each part of it stands for. */
  private cover: { root: HTMLElement; hitOf: (e: Element) => Hit | undefined } | undefined;
  private draggedAt = -Infinity;
  private grabbed: { ids: number[]; spots: Vec[] } | undefined;
  private stroke: { id: number; points: Vec[]; from: Hit | undefined; to: Hit | undefined; moved: boolean } | undefined;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    this.watcher = new ResizeObserver(() => (this.stale = true));
    this.watcher.observe(canvas);
    canvas.addEventListener('pointerdown', (e) => this.press(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerup', (e) => this.lift(e));
    canvas.addEventListener('pointercancel', (e) => this.drop(e));
    canvas.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
    // Taps wait for the click that ends them. Acting sooner could put a menu
    // under the finger, and the click would then press whatever is there.
    canvas.addEventListener('click', () => this.tap());
  }

  close(): void {
    this.watcher.disconnect();
  }

  show(network: Network | undefined, options: MapOptions = {}): void {
    // Moving to other roads starts from the usual view.
    const same = network === this.network;
    this.network = network;
    this.options = options;
    if (!same) this.look = undefined;
    this.stale = true;
  }

  /** Zooms by a factor, keeping the middle of the map where it is. */
  zoom(by: number): void {
    if (this.camera) this.lookAt({ scale: this.camera.scale * by, middle: this.camera.middle });
  }

  /** Goes back to the usual view. */
  resetZoom(): void {
    this.lookAt(undefined);
  }

  /** Where the map is now, to come back to later. */
  get lookingAt(): Look | undefined {
    return this.look;
  }

  lookAt(look: Look | undefined): void {
    this.look = look;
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
    if (this.flow) drawFlow(ctx, this.flow, camera.scale, colors);
    drawEdges(ctx, network, colors);
    if (sim) drawHonks(ctx, sim.cars, sim.step, camera.scale, colors);
    if (this.glow) this.drawGlow(this.glow);
    this.drawStroke();
  }

  /** What is at this point of the page? */
  hitAt(clientX: number, clientY: number): Hit | undefined {
    const element = this.cover?.root.isConnected ? document.elementFromPoint(clientX, clientY) : null;
    const covered = element && this.cover!.hitOf(element);
    if (covered) return covered;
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

  /** Where any spot on the map is on the screen, from the top left of the map. */
  toScreen(p: Vec): Vec {
    if (this.stale) this.prepare();
    return this.camera?.toScreen(p) ?? { x: 0, y: 0 };
  }

  private press(e: PointerEvent): void {
    this.tapped = undefined;
    if (this.touch(e)) this.canvas.setPointerCapture(e.pointerId);
  }

  /** Notes a finger going down. Two fingers always move and zoom the map. */
  private touch(e: PointerEvent): boolean {
    if (!this.camera) return false;
    if (e.isPrimary) {
      // The first finger down, so any others noted here were lifted unseen.
      this.fingers.clear();
      this.grabbed = undefined;
    }
    if (this.fingers.size === 2) return false;
    this.fingers.set(e.pointerId, this.local(e));
    if (this.fingers.size === 1) {
      this.stroke = { id: e.pointerId, points: [this.point(e)], from: this.hitAt(e.clientX, e.clientY), to: undefined, moved: false };
    } else {
      this.stroke = undefined;
      this.grab();
    }
    return true;
  }

  /** Lets drags, pinches and the mouse wheel work over something lying on top of the map. */
  shareFingers(cover: HTMLElement, hitOf: (e: Element) => Hit | undefined): void {
    this.cover = { root: cover, hitOf };
    cover.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse') this.touch(e);
    });
    cover.addEventListener('pointermove', (e) => this.move(e));
    cover.addEventListener('pointerup', (e) => {
      const { stroke } = this;
      if (stroke?.moved || this.grabbed) this.draggedAt = performance.now();
      this.drop(e);
      if (stroke?.id === e.pointerId && stroke.moved) this.finish(stroke);
    });
    cover.addEventListener('pointercancel', (e) => this.drop(e));
    cover.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
  }

  /** Did a drag or pinch just end? Then what was under it was not tapped. */
  get justDragged(): boolean {
    return performance.now() - this.draggedAt < 300;
  }

  private move(e: PointerEvent): void {
    if (!this.fingers.has(e.pointerId)) return;
    this.fingers.set(e.pointerId, this.local(e));
    if (this.grabbed) return this.drag();
    const { stroke } = this;
    if (stroke?.id !== e.pointerId) return;
    const p = this.point(e);
    if (distance(p, stroke.points[0]!) * this.camera!.scale > TAP_SLOP) stroke.moved = true;
    if (stroke.moved && !(this.onStroke && stroke.from?.leg && e.pointerType === 'pen')) {
      // Not drawing, so one finger moves the map.
      this.stroke = undefined;
      this.grabbed = { ids: [stroke.id], spots: [stroke.points[0]!] };
      return this.drag();
    }
    stroke.points.push(p);
    stroke.to = this.hitAt(e.clientX, e.clientY);
  }

  private lift(e: PointerEvent): void {
    const { stroke } = this;
    this.drop(e);
    if (stroke?.id !== e.pointerId) return;
    if (!stroke.moved) {
      this.tapped = { hit: stroke.from };
      // Some browsers skip the click after a slightly wobbly tap.
      setTimeout(() => this.tap(), 120);
      return;
    }
    this.finish(stroke);
  }

  private finish({ from, to }: { from: Hit | undefined; to: Hit | undefined }): void {
    if (from?.leg && to?.leg && from.leg !== to.leg && from.junction === to.junction) this.onStroke?.(from.leg, to.leg, from.junction);
  }

  private drop(e: PointerEvent): void {
    if (!this.fingers.delete(e.pointerId)) return;
    if (this.stroke?.id === e.pointerId) this.stroke = undefined;
    if (!this.grabbed) return;
    if (this.fingers.size > 0) this.grab();
    else this.grabbed = undefined;
  }

  /** Remembers which spot of the map is under each finger. */
  private grab(): void {
    const ids = [...this.fingers.keys()];
    this.grabbed = { ids, spots: ids.map((id) => this.camera!.toWorld(this.fingers.get(id)!.x, this.fingers.get(id)!.y)) };
  }

  /** Moves the map so that those spots stay under the fingers. */
  private drag(): void {
    const { ids, spots } = this.grabbed!;
    const at = ids.map((id) => this.fingers.get(id)!);
    const [a, b] = at as [Vec, Vec?];
    const [p, q] = spots as [Vec, Vec?];
    const scale = b && q ? Math.max(this.camera!.whole, Math.min(CLOSEST, distance(a, b) / Math.max(0.1, distance(p, q)))) : this.camera!.scale;
    this.pin(p, a, scale);
  }

  /** Looks so that a spot of the map is at a place on the screen. */
  private pin(spot: Vec, at: Vec, scale: number): void {
    const { clientWidth, clientHeight } = this.canvas;
    this.lookAt({ scale, middle: { x: spot.x - (at.x - clientWidth / 2) / scale, y: spot.y - (at.y - clientHeight / 2) / scale } });
    this.prepare();
  }

  private wheel(e: WheelEvent): void {
    e.preventDefault();
    if (!this.camera || this.grabbed) return;
    const at = this.local(e);
    const before = this.camera.scale;
    const lines = e.deltaMode === 1 ? 20 : 1;
    const wanted = before * Math.exp((-e.deltaY * lines) / (e.ctrlKey ? 120 : 500));
    this.pin(this.camera.toWorld(at.x, at.y), at, Math.max(this.camera.whole, Math.min(CLOSEST, wanted)));
  }

  private local(e: MouseEvent): Vec {
    const box = this.canvas.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  }

  private tap(): void {
    const { tapped } = this;
    this.tapped = undefined;
    if (tapped) this.onTap?.(tapped.hit);
  }

  private point(e: PointerEvent): Vec {
    const { x, y } = this.local(e);
    return this.camera!.toWorld(x, y);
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
    this.camera = new Camera(this.network, width, height, this.options.closeUp, this.look);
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
