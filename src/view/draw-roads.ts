import type { Palette } from './palette';
import { LANE_WIDTH, type Connector, type Junction, type Leg, type Network } from '../road/network';
import { offsetLine } from '../road/path';
import { along, distance, fromBearing, lerp, rightOf, sub, unit, type Vec } from '../road/vec';

const CURB_WIDTH = 0.6;

const trace = (ctx: CanvasRenderingContext2D, points: readonly Vec[]): void => {
  points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
};

const stroke = (ctx: CanvasRenderingContext2D, points: readonly Vec[], width: number, color: string, dash: number[] = []): void => {
  ctx.beginPath();
  trace(ctx, points);
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.setLineDash(dash);
  ctx.stroke();
  ctx.setLineDash([]);
};

/** Everything that does not move. Drawn once, then reused every frame. */
export function drawRoads(ctx: CanvasRenderingContext2D, network: Network, colors: Palette): void {
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'round';
  // Curbs first and pavement on top, so roads flow into junctions with no seams.
  pave(ctx, network, colors.curb, CURB_WIDTH);
  pave(ctx, network, colors.asphalt, 0);
  for (const road of network.layout.roads) markRoad(ctx, network, road.id, colors);
  for (const j of network.junctions) for (const leg of j.legs) markStopLine(ctx, j, leg, colors);
  for (const j of network.junctions) for (const leg of j.legs) if (leg.mustStop && leg.arriving.length > 0) stopSign(ctx, j, leg, colors);
  nameRoads(ctx, network, colors);
}

function pave(ctx: CanvasRenderingContext2D, network: Network, color: string, extra: number): void {
  for (const j of network.junctions) {
    ctx.beginPath();
    trace(ctx, j.outline);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    if (extra > 0) {
      ctx.lineWidth = extra * 2;
      ctx.strokeStyle = color;
      ctx.stroke();
    }
    for (const c of j.connectors) stroke(ctx, c.path.points, LANE_WIDTH + extra * 2, color);
  }
  for (const lane of network.lanes) stroke(ctx, lane.path.points, LANE_WIDTH + extra * 2 + 0.05, color);
}

function markRoad(ctx: CanvasRenderingContext2D, network: Network, id: string, colors: Palette): void {
  const lanes = network.lanes.filter((l) => l.road.id === id);
  const forward = lanes.filter((l) => l.fromNode === l.road.from);
  const backward = lanes.filter((l) => l.fromNode !== l.road.from);
  for (const group of [forward, backward]) {
    for (const lane of group.slice(1)) {
      stroke(ctx, offsetLine(lane.path.points, -LANE_WIDTH / 2), 0.18, colors.paint, [3, 4]);
    }
  }
  const inner = forward[0];
  if (inner && backward.length > 0) {
    for (const side of [-0.2, 0.2]) stroke(ctx, offsetLine(inner.path.points, -LANE_WIDTH / 2 + side), 0.16, colors['center-line']);
  }
}

function markStopLine(ctx: CanvasRenderingContext2D, junction: Junction, leg: Leg, colors: Palette): void {
  if (junction.legs.length < 3 || leg.arriving.length === 0) return;
  const solid = leg.mustStop || junction.lights !== undefined;
  const out = fromBearing(leg.bearing);
  const at = along(junction.center, out, leg.setback + 0.3);
  const left = along(at, rightOf(out), -0.4);
  const right = along(at, rightOf(out), -LANE_WIDTH * leg.arriving.length + 0.3);
  stroke(ctx, [left, right], solid ? 0.6 : 0.25, colors.paint, solid ? [] : [0.6, 0.5]);
}

/** Beside the stop line, on the driver's right. */
export function signPost(junction: Junction, leg: Leg): Vec {
  const out = fromBearing(leg.bearing);
  return along(along(junction.center, out, leg.setback + 2), rightOf(out), -LANE_WIDTH * leg.arriving.length - 2.8);
}

function stopSign(ctx: CanvasRenderingContext2D, junction: Junction, leg: Leg, colors: Palette): void {
  const p = signPost(junction, leg);
  const octagon = (r: number): void => {
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = ((i + 0.5) * Math.PI) / 4;
      ctx.lineTo(p.x + Math.cos(a) * r, p.y + Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fill();
  };
  ctx.fillStyle = colors.paint;
  octagon(2.1);
  ctx.fillStyle = colors['stop-sign'];
  octagon(1.85);
  ctx.fillStyle = colors.paint;
  ctx.font = '700 1.25px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('STOP', p.x, p.y + 0.05);
}

function nameRoads(ctx: CanvasRenderingContext2D, network: Network, colors: Palette): void {
  ctx.font = '600 3.4px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = colors['map-ink'];
  for (const road of network.layout.roads) {
    // Beside the outer half of the road, clear of the junction.
    const a = road.line[road.line.length - 2]!;
    const b = road.line[road.line.length - 1]!;
    const edge = !network.junctions.some((j) => j.id === road.to);
    // Close enough to the junction to stay in view on a small screen.
    const mid = edge ? along(a, unit(sub(b, a)), Math.min(distance(a, b) * 0.6, 38)) : lerp(a, b, 0.5);
    let d = unit(sub(b, a));
    if (ctx.measureText(road.name).width > distance(a, b) * 0.6) continue;
    const lanes = Math.max(road.forward.length, road.backward.length);
    if (d.x < -0.01 || (Math.abs(d.x) <= 0.01 && d.y > 0)) d = { x: -d.x, y: -d.y };
    const p = along(mid, rightOf(d), -(lanes * LANE_WIDTH + 3.4));
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(Math.atan2(d.y, d.x));
    ctx.fillText(road.name, 0, 0);
    ctx.restore();
  }
}

/** Covers the cut ends of the map, so cars slide out from under the edge. */
export function drawEdges(ctx: CanvasRenderingContext2D, network: Network, colors: Palette): void {
  for (const road of network.layout.roads) {
    for (const [node, line] of [[road.from, road.line], [road.to, [...road.line].reverse()]] as const) {
      if (network.junctions.some((j) => j.id === node)) continue;
      const end = line[0]!;
      const out = unit(sub(end, line[1]!));
      const half = Math.max(road.forward.length, road.backward.length) * LANE_WIDTH + 1.5;
      const right = rightOf(out);
      ctx.beginPath();
      trace(ctx, [along(end, right, half), along(end, right, -half), along(along(end, right, -half), out, 9), along(along(end, right, half), out, 9)]);
      ctx.fillStyle = colors.ground;
      ctx.fill();
      stroke(ctx, [along(end, right, half), along(end, right, -half)], 0.8, colors['map-edge']);
    }
  }
}

export function drawPaths(ctx: CanvasRenderingContext2D, connectors: readonly Connector[], color: string): void {
  ctx.lineCap = 'round';
  for (const c of connectors) {
    stroke(ctx, c.path.points, 0.45, color);
    const end = c.path.length;
    const tip = c.path.at(end);
    const d = c.path.directionAt(end);
    const back = along(tip, d, -1.6);
    ctx.beginPath();
    trace(ctx, [tip, along(back, rightOf(d), 0.8), along(back, rightOf(d), -0.8)]);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }
}

/** Moving dashes along the paths that may go, and still ones where cars would crash. */
export function drawFlow(ctx: CanvasRenderingContext2D, flow: { go: readonly Connector[]; clash: readonly Connector[] }, scale: number, colors: Palette): void {
  const width = Math.max(0.7, 4 / scale);
  const dash = [width * 2.4, width * 2];
  drawPaths(ctx, flow.go, colors['path-go']);
  ctx.lineDashOffset = -((performance.now() / 1000) * width * 6) % (width * 4.4);
  for (const c of flow.go) stroke(ctx, c.path.points, width, colors['path-go'], dash);
  ctx.lineDashOffset = 0;
  for (const c of flow.clash) stroke(ctx, c.path.points, width, colors['lamp-red'], dash);
}

/** A different shape for each kind, so it does not depend on seeing color. */
export function drawConflicts(ctx: CanvasRenderingContext2D, connectors: readonly Connector[], colors: Palette): void {
  const drawn = new Set<string>();
  ctx.lineWidth = 0.2;
  ctx.strokeStyle = colors['warning-ink'];
  for (const c of connectors) {
    for (const [other, { kind, point }] of c.conflicts) {
      const key = kind === 'merge' ? c.to.id : [c.id, other.id].sort().join();
      if (drawn.has(key)) continue;
      drawn.add(key);
      const { x, y } = point;
      ctx.beginPath();
      if (kind === 'cross') ctx.arc(x, y, 0.6, 0, Math.PI * 2);
      else if (kind === 'merge') trace(ctx, [{ x, y: y - 1.1 }, { x: x + 1, y: y + 0.7 }, { x: x - 1, y: y + 0.7 }]);
      else ctx.rect(x - 0.45, y - 0.45, 0.9, 0.9);
      ctx.closePath();
      ctx.fillStyle = colors[`conflict-${kind}`];
      ctx.fill();
      ctx.stroke();
    }
  }
}
