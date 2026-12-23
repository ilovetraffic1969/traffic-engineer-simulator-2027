# Changing a level

Each level is one file in `src/levels/`. Nothing else needs to change. If a file
has a mistake, the game shows what is wrong when it opens.

| Setting | Meaning |
|---|---|
| `title`, `story`, `rules` | The words in the brief |
| `tools` | What the player may use: `"stop-signs"`, `"lights"` |
| `runSeconds` | Length of a run |
| `budget`, `costs` | In dollars. `lights` includes two phases, and `extraPhase` is each one after that |
| `goals.delay` | Average seconds lost per car, for the first star. The design must also be within budget |
| `goals.roadDelay` | The same for the worst single road, also for the first star, so a side street cannot be forgotten |
| `goals.nearMisses` | The most allowed, for the second star |
| `goals.great` | A tougher `delay`, `cost` or both. Meeting either earns the third star |
| `hints` | The sentence shown after a run. `{road}` becomes the road losing the most time |
| `layout` | Roads, starting signs and traffic. See [road-model.md](road-model.md) |

`layout.seed` picks which cars turn up and when. The same seed always gives the
same traffic. Changing it, the traffic or the goals can make a level too easy or
impossible, so run `npm test` and the playtester afterward.

A car that never gets onto the map adds 60 seconds to the delay, so blocking the
road never pays.

Colors, corners and fonts for the whole game are in `src/theme.css`.
