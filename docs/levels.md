# Changing a level

Each level is one file in `src/levels/`. Nothing else needs to change. If a file
has a mistake, the game shows what is wrong when it opens.

| Setting | Meaning |
|---|---|
| `title`, `story`, `rules` | The words in the brief |
| `tools` | What the player may use: `"stop-signs"`, `"lights"` |
| `runSeconds` | Length of a run |
| `budget`, `costs` | In dollars. `lights` includes two greens (called phases in the code), and `extraPhase` is each one after that |
| `goals.first` | Which goal earns the first star, `"flow"` or `"safety"`. The other adds the second. Every star needs the design to be within budget |
| `goals.delay` | Average seconds lost per car, for the flow star |
| `goals.roadDelay` | The same for the worst single road, also for the flow star, so a side street cannot be forgotten |
| `goals.nearMisses` | The most allowed, for the safety star |
| `goals.great` | A tougher `delay`, `cost` or both. Meeting either earns the third star |
| `hints` | The sentence shown after a run. `{road}` becomes the road losing the most time |
| `layout` | Roads, starting signs and traffic. See [road-model.md](road-model.md) |

`layout.seed` picks which cars turn up and when. The same seed always gives the
same traffic. Changing it, the traffic or the goals can make a level too easy or
impossible, so run `npm test` and the playtester afterward.

A car that never gets onto the map adds 60 seconds to the delay, so blocking the
road never pays.

Colors, corners and fonts for the whole game are in `src/theme.css`.

## Tips

`coach` is a list of tips shown one at a time until the player earns a star on
that level. Leave it out for a level with no tips.

| Setting | Meaning |
|---|---|
| `say` | The words |
| `show` | What to point at: a road's `id`, `"junction"`, `"timing"` or `"open"` (the rush hour button) |
| `until` | What moves it on: `"stop:"` and a road's `id`, `"lights"`, or `"timing"` (one green longer than all the others). Without it there is a Next button |
