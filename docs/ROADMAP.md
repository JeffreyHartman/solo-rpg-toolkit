# Solo RPG Toolkit — Roadmap

The browser harness, a VTT for solo play. The `solo-roll` CLI, `solo-campaign` and the Claude Code skills, with their sub-projects 1 to 7, are in [JeffreyHartman/solo-roll](https://github.com/JeffreyHartman/solo-roll) (#132).

---

## Sub-project 4: Browser Harness
A browser harness for solo play: an engine that owns mechanical state and dice, an AI Referee through the Agent SDK, and plugins: one ruleset and any number of modules. Vocabulary in `GLOSSARY.md`, decisions in `docs/adr/`.

- [x] Design grilling, ADR 0001 and 0002, AI GM harness survey (`docs/research/`)
- [x] UI layout prototype (branch `prototype/ui-shell`)
- [x] Referee loop spike (branch `prototype/referee-loop`)
- [x] First slice: FlexTale Quick Start delve on OSE ([spec, issue #2](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/2)), `v0.7.0` (PR #18)
- [x] ADR 0003 (player controls the character, Referee controls the world) and ADR 0004 (Referee rolls only when the outcome is uncertain)

The phase plan from here to a fully playable harness. It was locked on the [roadmap map, issue #25](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/25). The full sort of every gap is on [Sort the arc gaps into phases](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/29). Each phase from phase 2 on gets its own wayfinder map, then a spec and build tickets. Each phase ends with a merge to main and a minor tag.

"Fully playable" means one OSE campaign arc over several sessions, with no terminal and no hand edits: make a character and buy gear, start in a settlement with a hook, travel to a site, delve, go back to town to sell, heal, and level up, then start the next session from saved state.

- [x] **Phase 1, Solid ground.** The first slice works on real data. FlexTale table overrides, GM voice and out-of-character notes, Referee edit tools and monster turns, OSE optional combat rules, a kept class roll, headless screenshots, and an end-to-end smoke test. `v0.8.0` (PR #34)
- [x] **Phase 2, The table.** The table that the player controls: the map, tokens, the sheet, and direct actions. It opens with the control seam: direct actions, the token move that the engine owns, and the digest of direct actions for the Referee. Then many maps with links, doors, and fog, player-started checks, sheet edits, the session recap, and the sheet, the character creation form, and cards from plugin metadata.
  - Issues: [#35 maps](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/35), [#38 Strength modifier](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/38), [#24 usability research](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/24), [#3 visual design](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/3), [#16 dockable panels](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/16), [#22 rule citations](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/22)
  - Exit test: play the FlexTale Quick Start delve on OSE in the browser over two sessions. In session 1, an opening turn makes dungeon level 1 and an approach map. The player moves the token, makes checks, and edits the sheet with direct actions. The map shows a styled render from area shapes, with area reveal, and a staircase link moves the party to the level 2 map. The second session opens with a recap.
  - Tag: `v0.9.0` (PR #106). Playtest: [`docs/playtests/2026-12-01-the-table.md`](playtests/2026-12-01-the-table.md)
- [x] **Phase 2.5, The port.** The engine, the server and the Referee move from Python to TypeScript with the same behavior ([ADR 0010](adr/0010-the-engine-and-server-are-typescript.md)).
  - Exit test: every Playwright spec passes against the TypeScript server, and the Python server is deleted.
  - Tag: `v0.10.0` (PR #165)
- [ ] **Phase 3, Plugin system.** Two plugin kinds, ruleset and module, each a folder in the toolkit with a server part and an optional web part (ADR 0019). Item records that the engine owns, with a carrier and a ruleset currency, and a "Give to..." action. Engine time with ruleset units and clock events. An event vocabulary, the one-responder rule, and a name rule for plugins. Referee tools for items, time and plugin commands. A Mythic GME module.
  - Exit test: OSE, FlexTale, and Mythic GME open in one campaign and play one delve.
  - Tag: `v0.11.0`
- [ ] **Phase 4, The town.** Character import, starting gold and starting gear, the shop, the settlement and the hook, quests, the leave-site action, delve upgrades, character death, and selling, healing, XP, and levels. The party goes to the dungeon through a link to the dungeon map.
  - Issues: [#36 discard a roll](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/36), [#20 inventory and shopping](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/20), [#39 character death](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/39), [#63 campaign setup with a world-building chat](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/63), [#64 an installed app with a campaigns folder setting](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/64)
  - Exit test: make a new character in the browser and buy gear. Take a hook in the settlement, go to the dungeon through a link to the dungeon map, and delve. Go back to town to sell, heal, gain XP, and level up. Also play one character death.
  - Tag: `v0.12.0`
- [ ] **Phase 5, The road.** Small travel: one procedure, the day clock, wilderness rules, rations, travel encounters and weather, and the travel UI.
  - Exit test: the full "fully playable" bar above, over at least two sessions.
  - Tag: `v1.0.0`
- [ ] **Phase 6, Adventures.** Plugin discovery first. Then Claude Code converts an adventure PDF into a campaign against `docs/dungeon-schema.md`, and the harness plays it as an adventure.
  - Exit test: convert one adventure PDF that the owner owns, then play one session of it with no hand edits. The phase 5 arc still works.
- [ ] **Phase 7, Later, unordered.** Hexcrawl with a generated hex map, tactical grid, other Referee providers, the Ironsworn ruleset, [#37 a party of several characters](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/37), and map art from a local image model, with a map agent if it needs one ([research #55](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/55), [prototype #56](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/56)). Phase 2 draws maps from shapes, so the art is an option, not a need. The table look: a canvas or WebGL map with lighting, fog and animation, after research on open-source VTTs such as Atlas VTT. Each one gets its exit test when its map is charted. If the adventure that phase 6 picks needs a grid, the phase 6 map can pull the tactical grid forward.

Standing rules:
- Each phase brings the source data that its procedures read. No phase is only data.
