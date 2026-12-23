# Traffic Engineer Simulator 2027: Project Plan

## How to use this document

This is the handoff brief for Claude Code. Items under **Decided** came from the owner and should not change without asking him. Everything else is a **proposed** starting point: use it, but adjust it if testing shows something better. Build in the milestone order below and stop for the owner to try the game at the end of each milestone.

## Summary

A top-down 2D puzzle game about fixing badly designed roads. Each level presents a troubled intersection with a short story, a budget and some local rules. The player changes the road design, runs the traffic, watches what happens and gets a star rating. The inspiration is the kind of scenario covered on the YouTube channel Streetcraft.

The player is an adult, so the puzzles can have real depth. She especially likes five-way intersections, including funny-looking ones, so the final level, a real six-way, is the centerpiece of version one.

## Decided

- **Name:** Traffic Engineer Simulator 2027.
- **Platform:** web app, opened in Safari and added to the iPad Home Screen. No App Store, no sideloading.
- **Device:** one iPad only, an iPad Pro 12.9-inch (4th generation) on iPadOS 27.2.1.
- **View:** top-down 2D.
- **Structure:** levels with goals and scores.
- **Scoring:** traffic flow, safety and cost. Safety is one part of the score, not the main point.
- **Traffic:** cars follow fairly simple rules.
- **Levels:** five in version one, favoring quality over quantity. The owner designs them.
- **Progress:** saved on the iPad only.
- **Final level:** a six-way intersection where roundabouts are banned because the local community hates them. It is modeled on W Lisbon Ave, W Center St and N 60th St in Milwaukee.
- **Level 5 story:** the town is Abbottville, which passed a referendum banning roundabouts because they are a "communist plot".
- **Unlocking:** levels unlock in order.
- **Surprise:** The player does not know about the game and should not see it until it is finished. The owner does all the testing.
- **GitHub help:** The owner has never used GitHub, so Claude Code walks him through the setup.
- **Hosting:** GitHub Pages, on a free account with a public repository.

## Not in version one

- Level editor
- Accounts, cloud saves or play across devices
- 3D graphics
- Complex driver behavior, such as impatience or rerouting around jams
- Bus lanes, crosswalks and bike lanes (possible later unlocks)

## Core loop

1. **Brief:** a short story, the goals, the budget and any local rules.
2. **Observe:** watch the existing design fail.
3. **Build:** choose tools and change the intersection. Running cost is always visible.
4. **Run:** traffic plays through, with pause and fast-forward.
5. **Results:** flow, safety and cost, one to three stars, and one plain-language hint about the biggest problem.
6. **Retry or continue:** the design is kept on retry, so she can tweak rather than start over.

## Tools

| Tool | What the player controls |
|---|---|
| Stop signs | Which approaches must stop |
| Traffic lights | Which movements go together, and how long each phase lasts |
| Turn lanes | Added left or right lanes on an approach |
| Lane markings | Which movements each lane allows, such as turn-only |
| Roundabout | Placement and size |
| Close or reroute a road | Needed for level 5; available only where a level allows it |

Each level lists which tools are available, and each tool has a cost.

## Levels

The order and the final level reflect the conversation with the owner. Stories for levels 1 to 4 are proposals for him to edit.

| # | Teaches | Situation | Twist |
|---|---|---|---|
| 1 | Stop signs | A quiet crossing with no controls and frequent near misses | Stopping every approach is safe but slow |
| 2 | Traffic lights | A four-way stop backing up at rush hour | One road is much busier, so equal timing does poorly |
| 3 | Turn lanes and markings | Left-turning cars block everyone behind them | Budget covers only some of the approaches |
| 4 | Roundabouts | An awkward junction with heavy turning traffic from all sides | Limited space, so size matters |
| 5 | Everything except roundabouts | A six-way intersection at odd angles | The town will not stand for a roundabout |

### Level 5 in detail

The town of Abbottville has passed a referendum banning roundabouts because they are a "communist plot". Play this completely straight-faced in the brief, like an official town notice. Keep the roundabout button visible, and have it answer with a funny refusal that cites the referendum.

#### Real-world model

The owner chose W Lisbon Ave, W Center St and N 60th St in Milwaukee, Wisconsin: https://maps.app.goo.gl/sPzw5ybD7zoWZwnY7

**The junction has six legs, and level 5 uses all of them** to match the real place. W Center St continues east, although the traffic overlay in Google Maps colors only the other five legs, so do not mistake it for a five-way.

Bearings are estimated from a satellite screenshot, clockwise from north:

| Leg | Bearing |
|---|---|
| N 60th St, north | 0° |
| W Center St, east | 90° |
| W Lisbon Ave, southeast | about 124° |
| N 60th St, south | 180° |
| W Center St, west | 270° |
| W Lisbon Ave, northwest | about 305° |

The two tight wedges of about 35° between W Center St and W Lisbon Ave, one on the west side and one on the east, are the heart of the puzzle. Keep both.

Seen in the May 2025 street-level photos:

- Traffic signals, with red left-turn arrows on some approaches
- "No turn on red" signs on several approaches
- Marked crosswalks and a very large paved area in the middle
- Bus stops near the junction

Proposed starting design: signals giving every approach its own equal turn, so everyone waits through a long cycle. Lane counts and traffic volumes are not confirmed. Choose values that make a good puzzle rather than claiming to match real traffic.

Draw the map from scratch. Do not use Google imagery or real business names in the game. Street names are fine, but the town is the fictional Abbottville, so do not mention Milwaukee in the game.

#### Solutions

There must be at least three workable approaches, each with a different score profile:

- **Clever signal timing:** cheap, but hard to get flowing well.
- **Close or reroute one leg:** simpler and safer, but some trips get longer.
- **Split into two smaller intersections:** flows well, but costs the most.

At least two of these should be able to earn three stars, so there is no single right answer.

## Scoring

- **Flow:** average delay per car compared with an empty road, plus a penalty for cars that cannot enter because of backups.
- **Safety:** conflicts, meaning moments when two cars' paths come too close in time. Show them as near-miss markers on the road. No graphic crashes.
- **Cost:** total spent against the level budget.

Proposed stars:

- 1 star: meets the flow goal within budget
- 2 stars: also meets the safety goal
- 3 stars: also beats a tougher flow or cost target

Keep every threshold in the level data so it can be tuned without touching code.

## Technical requirements

### Road model (most important)

**Any number of roads must be able to meet at any angle from day one.** Do not assume a grid, four approaches or 90-degree crossings anywhere in the code.

- Model roads as a graph: nodes are junctions and edge points, edges are roads with lanes.
- Generate junction shapes and turning paths from the angles of the connected roads.
- Calculate conflict points from where turning paths cross, not from a hard-coded table.
- Build signal phases from non-conflicting movements, not from "north-south / east-west".
- Test with three-, four-, five- and six-way junctions, including sharp angles.

### Simulation

- Cars follow their lane, keep a safe gap, obey controls and yield where required.
- Use a fixed time step, separate from drawing, so fast-forward does not change results.
- Use a fixed random seed per level: the same design must always get the same score.
- Keep the simulation free of any drawing code so it can be tested on its own.
- Detect gridlock and end the run with a clear message.

### Levels as data

Each level is one data file containing its story, road layout, traffic volumes, available and banned tools, costs, budget, thresholds and hint text. The owner should be able to adjust a level without changing game code. Validate files on load and report errors clearly.

### Suggested stack

- TypeScript and Vite
- HTML Canvas 2D for the road and cars; ordinary HTML for menus and panels
- Vitest for simulation tests
- No backend

### iPad

- Design landscape first at 1366 x 1024 points; portrait should remain usable.
- Finger and Apple Pencil both work everywhere. Touch targets are at least 44 points.
- Nothing depends on hover. Prevent accidental page zoom, scrolling and text selection.
- Respect safe areas and include a Home Screen icon and full-screen manifest. The full name is too long to fit under the icon, so use a short name there (proposed: "TES 2027").
- Aim for a smooth 60 frames per second with 150 cars on screen.

### Saving and updates

- Save stars, unlocked levels and the last design for each level on the device, with a version number so later updates do not wipe progress.
- Work offline after the first load.
- Check for a new version at launch and apply it promptly, without interrupting a level in progress.
- Safari storage can be cleared, so include a simple export and import of progress in settings.

### Hosting

Use GitHub Pages, deployed automatically from the main branch. The site and repository are public, so keep personal details out of both. Personal names were replaced in this file before the first commit.

### GitHub setup (walk the owner through this)

The owner has never used GitHub. Guide him through it as part of the work:

- Give one step at a time, say what he should see, and wait for him to confirm before moving on.
- Explain each GitHub word in one plain sentence the first time it comes up (repository, commit, push, Pages).
- Do everything that can be done for him. He should only need to create the account, sign in and approve access.
- Never ask him to paste a password, sign-in code or access token into the chat.
- Check GitHub's current documentation before giving click-by-click directions, because its screens change.

Steps:

1. **Account:** The owner creates a free account at github.com. Before he picks a username, tell him it will be public and will appear in the game's web address. Have him turn on two-factor authentication and save his recovery codes.
2. **Email privacy:** have him turn on the setting that keeps his email address private, then use GitHub's private "noreply" address for commits. Also use his GitHub username, not his full name, as the commit author.
3. **Connect:** check whether Git and GitHub's command-line tool are installed, and install them with his approval if not. Have him sign in through the browser. If Claude Code is running on the web instead, help him connect GitHub there.
4. **Repository:** create a public repository (proposed name: `traffic-engineer-simulator-2027`). Show him what will be uploaded and get his OK before the first push.
5. **Pages:** turn on GitHub Pages and set up automatic publishing. Configure Vite's base path to match the repository name, or the live page will load blank.
6. **Test:** publish a simple placeholder page, have the owner open its address on his phone, then change one word and confirm that the update appears.

After setup, publishing should be Claude Code's job: The owner says "publish it", and Claude Code runs the tests, uploads the change and confirms that the live page updated. Also write a short `HOW-TO.md` covering how to publish, how to undo a bad update and where the game's address is.

## Look and feel

Proposed: a clean, friendly map style with muted ground colors, clear lane markings and brightly colored cars. Do not rely on color alone to show problems. Dry humor in the level stories. Do not use Streetcraft's name, branding or footage in the game.

## Subagents

Do all the building in the main session. The roads, cars, signals and scoring depend on each other, so do not split that work between agents. Use subagents mainly to check the work.

After milestone 0, create two project subagents in `.claude/agents/`, so they are saved with the project:

- **Reviewer:** runs at the end of every milestone, before the owner is asked to try anything. It compares the work with this plan, runs the tests and reports problems, most serious first. It does not change any files.
- **Playtester:** runs from milestone 2 on, whenever a level or the scoring changes. It runs many designs through the simulation without the graphics, and reports exploits, impossible goals and scoring problems. It confirms that the starting design fails, that three stars is achievable, and that level 5 has at least two different three-star solutions. It may write test scripts but does not change the game or the levels.

The main session fixes what they find, then tells the owner in plain language what was found and what changed.

Once the owner has approved level 2 and all the tools work, levels 1, 3, 4 and 5 may be drafted in parallel, one data file per agent. Tune them one at a time in the main session.

Subagents cannot judge whether the game is fun. That is the owner's call.

## Milestones

0. **GitHub setup:** follow the GitHub setup steps above. *Done when the owner can open a placeholder page on his phone and has seen one update go live.*
1. **Road and traffic prototype:** cars drive through three- to six-way junctions at arbitrary angles. No game yet. *Done when five-way and six-way junctions with stop signs run correctly, including the level 5 layout.*
2. **One complete level:** level 2, from brief to stars, tested by the owner on his own devices, not the player's iPad. *Done when the owner confirms it is fun and the controls feel right. Do not build more levels before this.*
3. **All tools:** turn lanes, markings, roundabouts, and road closing or splitting.
4. **All five levels:** built and tuned, including the level 5 solution checks.
5. **Polish:** sound with a mute button, hints, icon, offline play, updates and save export.
6. **Reveal:** The owner installs the finished game on the player's iPad and checks touch, Apple Pencil, full screen, speed and offline play there. Reset any test progress before she plays.

## Acceptance checks

- The same design always produces the same score.
- Every level can be completed, and three stars is achievable.
- The starting design fails its goals on every level.
- Level 5 has at least two different three-star solutions and never allows a roundabout.
- Progress survives closing the app and installing an update.
- The game works in airplane mode after the first load.

## Open questions for the owner

1. Which devices will the owner test on before the reveal? A touchscreen, ideally another iPad, would catch the most problems.

## First prompt for Claude Code

> Read PLAN.md. I've never used GitHub, so start with milestone 0 and walk me through the setup one step at a time. Once that works, create the two subagents described in the plan, then build milestone 1 only. Start it by proposing the road graph data model and explaining how it handles the six-way junction in level 5, then implement it with tests. When milestone 1 is done, have the reviewer check it, fix what it finds, then stop so I can try it.
