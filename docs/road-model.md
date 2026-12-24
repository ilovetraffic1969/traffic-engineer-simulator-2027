# Road model

How roads, junctions and turning paths are represented. The rule behind all of
it: **any number of roads can meet at any angle.** Nothing in the code knows
about north, south, grids, "four-way" or "opposite side".

## Two layers

**1. The layout** is what a level file says. It is small and written by hand.

| Part | Meaning |
|---|---|
| Node | A point. It is a junction if two or more roads touch it, and an edge of the map if only one does. |
| Road | Joins two nodes. Has a name, a speed limit and a number of lanes each way. May bend. |
| Stops | Which roads must stop at a junction. |
| Traffic | How many cars per hour go from one edge of the map to another. |

A node can be placed by coordinates, or by a compass bearing and distance from
another node.

**2. The network** is worked out from the layout when it loads. Nobody writes it.

| Part | Meaning |
|---|---|
| Leg | One road's end at a junction, with its bearing. Legs are kept in clockwise order. |
| Setback | How far from the middle each leg's stop line sits. Comes from the angles to the two neighboring legs. |
| Outline | The paved shape of the junction, with rounded corners. |
| Lane | A path a car can follow along a road, in one direction. |
| Connector | A path across a junction, from one arriving lane to one leaving lane. |
| Conflict | Two connectors that come too close for two cars to use at once, and which stretch of each is affected. |

A car's whole trip is a chain: lane, connector, lane, connector, lane.

## From angles to a junction

For each pair of neighboring legs, find where their curbs would meet, then round
that corner so a car can really drive around it. With curbs `a` and `b` from the
two center lines, an angle `t` between the legs and a corner radius `r`:

    setback = (b + a cos t) / sin t  +  r / tan(t / 2)

A leg uses the larger of the values from its two neighbors. Narrow angles push
the stop lines back and make the paved area bigger, which is what happens at
real junctions like this.

A turn is named by the roads it joins, never by "left", "right" or "straight".
How sharp it is comes from the two bearings.

## Conflicts

Every pair of connectors at a junction is measured against each other. Where the
two paths come within a car's width, that stretch is a conflict:

- **cross:** the paths cross
- **merge:** they end in the same lane
- **near:** they never cross, but pass too close for two cars side by side

Stop signs use this list now. Signal phases will use it too: a phase is any set
of connectors with no conflicts between them, so nobody has to define "the
north-south phase".

## The six-way in level 5

Six legs at 0, 90, 124, 180, 270 and 305 degrees. They need no special handling:

- Each leg can send cars to the five others, so there are 30 connectors.
- The two narrow wedges, 34 degrees on the east side and 35 on the west, push
  the stop lines of four legs back about three times as far as a right-angle
  corner would. That gives the large paved middle the real place has.
- The hairpin turns around the wedges are allowed, but the path is tight, so
  cars slow down for them.
- Closing a leg removes a road from the layout. Splitting the junction replaces
  one node with two and a short road between them. Both are ordinary layouts, so
  the network is simply worked out again.

## Who goes first

- At a stop sign, a car stops fully, then goes in the order cars stopped. Cars
  whose paths do not conflict go at the same time.
- A car on a road without a stop sign has priority. Stopped cars wait for a gap.
- Between two cars that both have priority, straight on goes before a right turn,
  and a right turn before a left. If they are alike, the first to arrive goes.
- A driver kept at the line for a minute is let in by the others, whatever the
  signs say. Otherwise a side road beside endless traffic would never move.
- No car enters unless there is room for it on the far side.
- Each car that enters gives way to the conflicting cars that entered before it.
  That order can never form a loop, so a junction cannot lock up from the inside.

## Traffic lights

- Lights are a list of phases that repeat. A phase is a time and the movements
  that have a green, written `from-road>to-road`.
- After each phase comes 3 seconds of yellow and 1 second of red for everyone. A
  movement that is also in the next phase stays green through the change.
- Two conflicting paths may share a phase only if one gives way: a turn across
  traffic from the facing road, or a right turn joining behind other cars.
- When the light turns yellow, a driver who can stop without braking hard does,
  even if they had already been cleared to go.
- A turning car that is already waiting in the junction finishes on the change.
- The ready-made plans are in `src/game/plans.ts`, and so are the names of greens,
  such as "Grand Ave, left turns". They are worked out from the junction, and no
  angle or number of roads is assumed.
- The game never says "phase" to the player. On screen a phase is "a green".

## Near misses

- A near miss is a car that goes when another one, with nothing to stop it, is
  less than a second from the same spot and moving. Each car counts once at most.
- Every driver has a nerve, from the level's seed, that sets how small a gap they
  accept. After stopping at a sign, people look properly and leave more room. With
  no signs or lights at all, they guess, and guess badly. The exact numbers are at
  the top of `src/sim/junction-rules.ts`.

## Changing things in live traffic

- While building, signs and lights are changed on the running network with
  `applyLive`. The lights carry on from the phase they were in, and a phase can be
  held. That run is only for watching: the scored run always starts fresh.

## Limits

- Two roads meeting at less than 20 degrees are rejected with an error.
- A road may bend by up to 120 degrees at one point. Cars slow down for bends.
- Roads may only cross at a junction. There are no bridges.
- Cars do not change lanes along a road. They pick a suitable lane at the start.
- Distances in level files are in feet and speeds in miles per hour. The
  simulation uses meters and seconds.
