import type { Network } from '../road/network';

const SIDES = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];

/** A name for each road. Adds the side where two roads share a name. */
export function roadNames(network: Network): (roadId: string) => string {
  const names = new Map<string, string>();
  const { roads } = network.layout;
  for (const r of roads) {
    const leg = network.junctions.flatMap((j) => j.legs).find((l) => l.road === r);
    const shared = roads.some((o) => o !== r && o.name === r.name);
    names.set(r.id, shared && leg ? `${r.name} (${SIDES[Math.round(leg.bearing / 45) % 8]})` : r.name);
  }
  return (id) => names.get(id) ?? id;
}
