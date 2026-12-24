import { describe, expect, it } from 'vitest';
import { FIRST_GREEN, phaseProblems } from '../src/game/design';
import { parseLevel } from '../src/game/level';
import { roadNames } from '../src/game/names';
import { lightPlans, phaseName, waitingByTurn } from '../src/game/plans';
import { levelFiles } from '../src/levels';
import { MAX_PHASES } from '../src/road/layout';
import { buildNetwork } from '../src/road/network';
import { clashes, neverGreen } from '../src/road/signals';
import { allTurns, givingWay, turnsFrom, wouldHit } from '../src/road/turns';
import { Camera } from '../src/view/camera';
import { networks } from './helpers';

const network = buildNetwork(parseLevel(levelFiles[1]).layout);
const junction = network.junctions[0]!;
const name = roadNames(network);
const EW = ['grand-west>grand-east', 'grand-east>grand-west'];

describe.each(networks)('light plans for $name', ({ build }) => {
  it('offers only plans that work as they are', () => {
    const net = build();
    for (const j of net.junctions) {
      const plans = lightPlans(j, FIRST_GREEN);
      expect(plans.length).toBeGreaterThan(0);
      for (const { phases } of plans) {
        expect(phases.length).toBeLessThanOrEqual(MAX_PHASES);
        expect(phaseProblems(j, phases, roadNames(net))).toEqual([]);
        expect(neverGreen(j, phases)).toEqual([]);
      }
    }
  });

  it('lets a turn join a green exactly when nothing would crash', () => {
    for (const j of build().junctions) {
      const go: string[] = [];
      for (const { id } of allTurns(j)) {
        const hit = wouldHit(j, id, go);
        expect(clashes(j, [...go, id]).length > 0).toBe(hit.length > 0);
        if (hit.length === 0) go.push(id);
      }
    }
  });
});

describe('naming and explaining a green', () => {
  it('names it after the roads that go', () => {
    const plans = lightPlans(junction, FIRST_GREEN).map((p) => p.phases.map((x) => phaseName(junction, x.go, name)));
    expect(plans).toMatchInlineSnapshot(`
      [
        [
          "Grand Ave",
          "Elm St",
        ],
        [
          "Grand Ave, left turns",
          "Grand Ave",
          "Elm St",
        ],
        [
          "Grand Ave (east)",
          "Elm St (south)",
          "Grand Ave (west)",
          "Elm St (north)",
        ],
      ]
    `);
    expect(phaseName(junction, [], name)).toBe('Nobody yet');
    expect(phaseName(junction, EW, name)).toBe('Grand Ave, no left turns');
    expect(phaseName(junction, ['elm-south>grand-east'], name)).toBe('Elm St (south), right turns');
  });

  it('knows which turns wait for a gap', () => {
    expect([...givingWay(junction, EW)]).toEqual([]);
    // Westbound cars turning left cross the ones coming the other way.
    expect([...givingWay(junction, [...EW, 'grand-east>elm-south'])]).toEqual(['grand-east>elm-south']);
  });

  it('orders the turns from left to right as the driver sees them', () => {
    const west = junction.legs.find((l) => l.road.id === 'grand-west')!;
    expect(turnsFrom(west, junction).map((t) => t.to)).toEqual(['elm-north', 'grand-east', 'elm-south']);
  });

  it('counts who is waiting for each turn', () => {
    const counts = waitingByTurn(junction, [EW[0]!, EW[0]!, 'other>place']);
    expect(counts.get(EW[0]!)).toBe(2);
    expect(counts.get(EW[1]!)).toBe(0);
    expect(counts.size).toBe(12);
  });
});

describe('zooming', () => {
  it('never loses the map or goes smaller than all of it', () => {
    const far = new Camera(network, 800, 600, undefined, { scale: 0.001, middle: { x: 1e6, y: -1e6 } });
    expect(far.scale).toBe(far.whole);
    const at = far.toWorld(400, 300);
    const all = new Camera(network, 800, 600).toWorld(400, 300);
    expect(at.x).toBeCloseTo(all.x);
    expect(at.y).toBeCloseTo(all.y);
  });

  it('turns screen places into map places and back', () => {
    const camera = new Camera(network, 800, 600, undefined, { scale: 6, middle: { x: 10, y: 5 } });
    const p = camera.toWorld(123, 456);
    expect(camera.toScreen(p).x).toBeCloseTo(123);
    expect(camera.toScreen(p).y).toBeCloseTo(456);
  });
});
