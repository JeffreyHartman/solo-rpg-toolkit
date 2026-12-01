# Solo RPG GM Assistant — Roadmap

Sub-projects in priority order. Each is self-contained: design → plan → implement → merge.

---

## Sub-project 1: Core RNG + Table Library (`solo-roll` CLI)
- [x] DiceSource protocol + RandomDice + ScriptedDice (`rng.py`)
- [x] JSON table loader + `roll_table` (`tables.py`)
- [x] Convert all `.txt` tables → JSON (49 files: action1/2, descriptor1/2, 45 elements)
- [x] Fate chart math — thresholds, d100 read, classify, random-event detection (`charts.py`)
- [x] Mythic fate chart JSON (`data/charts/mythic-fate.json`)
- [x] `fate_check()` function wired to real RNG
- [x] Quicksets module — loader + runner (`quicksets.py`)
- [x] Per-file quickset JSON (npc_profile, location_profile, creature_profile)
- [x] CLI: `solo-roll table <name>`
- [x] CLI: `solo-roll fate-check --likelihood --cf`
- [x] CLI: `solo-roll meaning-pair`
- [x] CLI: `solo-roll quickset <id>`
- [x] 75 tests, `v0.1.0` tagged, merged to main

---

## Sub-project 2: Mythic GME Skill Rewrite
Wire the existing `skills/mythic-gme/` skill to call `solo-roll` for all dice and table lookups. No more LLM-generated numbers.

- [x] Rewrite `SKILL.md` — instruct agent to invoke `solo-roll` subcommands instead of imagining dice
- [x] Fate check flow: `solo-roll fate-check --likelihood X --cf N` → interpret JSON result
- [x] Meaning pair flow: `solo-roll meaning-pair` → interpret `action` + `description` fields
- [x] Scene test: `solo-roll table` (d10 roll against CF) for altered/interrupted scene
- [x] Random event: `solo-roll fate-check` doubles detection + `solo-roll table elements/plottwist` (or similar) for event focus
- [x] Cross-check `data/charts/mythic-fate.json` values against Mythic 2e PDF
- [x] Populate `event-focus.md` from Mythic 2e book (d100 ranges)
- [x] Populate `meaning-tables.md` if not already done (or confirm fallback path works)
- [x] Update `chaos-factor.md` to reference `dm-notes/mythic-state.md` format
- [ ] Integration test: play a 3-scene session, verify all dice sourced from CLI

---

## Sub-project 3: Campaign Bootstrap Script
One command to scaffold a new campaign folder and install skills.

- [x] Shell/fish script: `new-campaign <name> <path>`
- [x] Copies `example-campaign/` to target path
- [x] Installs skills to `~/.claude/skills/` (idempotent)
- [x] Runs `uv tool install --editable .` for `solo-roll`
- [x] Prompts for `PLAYER_VAULT_PATH` and writes to campaign `CLAUDE.md`
- [x] Creates Obsidian vault folder structure at `PLAYER_VAULT_PATH`
- [x] Prints "ready — run `claude` in `<path>`"
- [x] Works on Linux/macOS; documents Windows PowerShell equivalent in README

---

## Sub-project 3.5: Datasworn Ingestion (Ironsworn Truths)
First feature in a multi-step ingestion of the `@datasworn/ironsworn-classic` JSON dataset (`reference/datasworn-ironsworn-classic/`, CC-BY-4.0). Future features (oracles, moves, assets) are separate specs.

- [x] Reusable converter `scripts/datasworn_to_truths.py` (pure stdlib, pytest-tested)
- [x] Generated `skills/ironsworn-truths/truths.md` reference file
- [x] New skill `skills/ironsworn-truths/SKILL.md` — multi-turn truth-locking workflow
- [x] Soft hook from `skills/ironsworn/SKILL.md` ("truths not locked — want to set them up?")
- [x] Spec: `docs/superpowers/specs/2026-04-24-ironsworn-truths-skill-design.md`
- [x] Plan: `docs/superpowers/plans/2026-04-25-ironsworn-truths-skill.md`

---

## Sub-project 3.6: Bootstrap Customization
Make solo-campaign accept campaign-shape choices instead of always copying the same example template.

 - [ ] system <ironsworn|none> flag — which system skill to activate (default: ironsworn)
 - [ ] oracle <mythic|ironsworn-native|none> flag — which oracle layer to wire in (default: mythic)
 - [ ] Multiple example-campaign templates in the toolkit (example-campaign-ironsworn-mythic/, example-campaign-ironsworn-only/, etc.) OR template substitution at bootstrap time
 - [ ] Interactive prompt fallback when flags omitted and stdin is a tty
 - [ ] Update README with example invocations

---

## Sub-project 3.7: Campaign Status Bar
Show character name + live resources in Claude Code's status bar during Ironsworn play.

- [x] `skills/ironsworn/statusline.sh` — reads Character.md callout lines, outputs colored name + HP/SP/SU/MO
- [x] `campaign.py` writes `.claude/settings.json` when ironsworn selected (statusLine command → script)
- [x] Tests: with ironsworn → settings.json written; without → not written
- [ ] Debility badges — append short codes when marked (e.g. `[WND]` `[SHK]`) so active impacts are visible at a glance
- [ ] Active progress track — show current fight or journey tracker inline when one is open (e.g. `⚔ 4/10`)
- [ ] Active vow — show the vow the model judges to be current focus (name-truncated + progress), e.g. `~ Find Cian 0/10`

---

## Sub-project 4: PDF → Markdown Pipeline
Extract published adventure path content from PDF into structured markdown the agent can run from.

- [ ] Design extraction schema: scenes, NPCs, locations, encounters, secrets
- [ ] Script to convert PDF → raw markdown (via `pdftotext` or `pymupdf`)
- [ ] Agent post-processing prompt: clean raw markdown → structured scene files
- [ ] Output format: `adventure/<slug>/scenes/`, `npcs/`, `locations/`, `items/`
- [ ] New skill: `adventure-runner` — reads scene files, runs encounters, tracks progress
- [ ] `adventure-runner` skill knows to call Ironsworn moves for resolution
- [ ] Integration: Mythic scene tests still fire on top of scripted scenes
- [ ] Test with one short published module (PF2e or OSR)

---

## Sub-project 4.5: Pre-published Adventure Support
Play published adventures with Claude as GM. Requires GM secrets (information the player hasn't read) and a dual-vault structure hidden from the player.

- [ ] Adventure extraction pipeline: PDF → structured markdown (encounter blocks, NPC sheets, location maps)
- [ ] Dual-vault restore: `dm-notes/` with hidden layer, player vault with only revealed content
- [ ] `solo-journaler` skill: dual-vault mode with public/hidden section splits
- [ ] GM secrets management: track what player has discovered vs. what remains hidden
- [ ] `solo-campaign` bootstrap flag: `--mode gm-secrets` creates dual-vault structure
- [ ] Test with one short published module (PF2e Beginner Box or similar OSR adventure)

---

## Sub-project 5: Vault Templates + Progress Track Integration
Formalize the file structure and progress track conventions that emerged during play. Spec: `docs/superpowers/specs/2026-04-26-vault-templates-progress-tracks-design.md`. Plan: `docs/superpowers/plans/2026-04-26-vault-templates-progress-tracks.md`.

- [x] `solo-journaler` SKILL.md: Thread + Location examples added (self-contained-context shape — metadata, What we know / suspect, People / Places, Progression / Visits, Resolution)
- [x] Fictional dates only in vault narrative — ISO ("Played:") restricted to session-log metadata; in-fiction "Current date" stored in `Character.md` (or `Lore/Calendar.md` fallback)
- [x] Sequential session-log filenames: `Session NNN.md` (3-digit pad), shared between `./sessions/` and `./playervault/Session Log/`
- [x] Threads / Places canonical-context rule — synthesis layer, update in place rather than letting context drift to session logs
- [x] Ironsworn skill: vow-vault overlay — instructs agent to write a 10-column progress-track table block to vow Threads on creation; rank → ticks-per-mark mapping (Troublesome 3 / Dangerous 2 / Formidable 1 / Extreme 1-per-2 / Epic 1-per-4)
- [x] Ironsworn `character-template.md`: `Current date` field added to Basics block
- [x] Skill-content test pin (`tests/test_skills_content.py`, 9 assertions) — guards the agent contract against silent breakage
- ~~Starter `_template.md` files in `example-campaign/playervault/`~~ — dropped as YAGNI per spec; SKILL.md examples drive agent behavior, no second source of truth needed
- ~~Mechanical session-log "Oracle reasoning" rename~~ — current SKILL.md wording already uses "oracle reasoning" / "reasoning behind oracle interpretations"; no holdover language remained to drop

---

## Sub-project 5.5: Session 2 Playtest Fixes

Issues found during session `6d5f6788` (ironsworn-test1, 2026-04-27). Concrete bugs and quality gaps — not speculative.

### Ironsworn skill — recovery move miss consequences

- ~~Resupply miss: explicitly apply `-1 supply`~~ — superseded by 5.6. Resupply miss → Pay the Price is rules-correct; 5.6 made PTP a proper stop-and-trigger that selects a consequence from its menu. `-1 supply` is one option, not mandated.
- ~~Sojourn miss: confirm and apply the correct consequence~~ — superseded by 5.6, same reasoning. Sojourn miss → Pay the Price.
- [x] Sojourn bond interaction: when player claims settlement bond affects weak hit choice count, quote the relevant rule text and confirm before accepting. Session 2 silently accepted an unverified interpretation. Resolved by `moves/sojourn.md`, which states the bond rule: on a weak hit, choose one, plus one more with a bond.

### Ironsworn skill — anti-gassing behavior

- [x] Add explicit instruction: do not editorialize on player choices, do not explain why a position is favorable. Player flagged mid-session: "You don't have to gas me up in your response." GM had listed 3 bullets explaining Cadoc's position was "strong" before answering a question. Wastes tokens, breaks tone.

### Mythic GME skill — CF state write timing

- [x] Write `mythic-state.md` immediately at scene end, not during end-of-session journaling. Session 2: GM announced "CF 6 → 5" inline but the file write happened ~30 exchanges later. Mid-session crash = stale state file.
- [x] Startup: read CF from `mythic-state.md` AND session notes, flag mismatch before play begins. Session 2 opened with `mythic-state.md` at CF 5 while session notes said CF 6. GM used correct value but only by catching it manually.

### Mythic GME skill — post-scene NPC list update

- [x] After each scene, prompt GM to add new named NPCs to Mythic Characters List for random event targeting. Session 2 introduced Wren and an unnamed Ring member; neither was added. If a random event targets a character next session, Wren won't be on the rollable list.

### Session log naming convention

- [x] Enforce consistent filenames in `sessions/` and `playervault/Session Log/`. Shipped in `fcc3050` as part of sub-project 5 — `solo-journaler/SKILL.md:102-105` documents `Session NNN.md` (3-digit zero-padded, shared filename across both folders).

---

## Sub-project 5.6: Ironsworn Skill Quality — Per-Move Restructure + Behavioral Fixes

Issues from ironsworn-test1 play. Bug files in `docs/bugs/`.

**Transcript audit finding (critical):** session 3 JSONL shows `moves.md` was read ONCE late in the session (after errors started) and `oracles.md` was NEVER read. Reference files are reactive-only — LLM runs every move call from SKILL.md context + memory. Improving reference text alone will not land any of the behavior fixes below. Architecture restructure is the prerequisite.

### Architecture (do first — gates the rest)

- [x] Restructure to per-move files: `skills/ironsworn/moves/<move-slug>.md`. Each file: trigger, stat, all outcomes, full cost menus, follow-on triggers, narrative principles. Same for `oracles/` if needed. See `docs/bugs/ironsworn-skill-architecture.md`.
- [x] Update `SKILL.md` core loop: mandatory read of `moves/<slug>.md` BEFORE presenting roll. "Do not run a move from memory" — explicit language.
- [x] Add move-trigger → file-slug table in SKILL.md so LLM can map player intent to file.
- [x] Skill-content test pin asserts each move file exists with required sections.

### Behavioral fixes (depend on architecture)

- [x] Undertake a Journey: progress-track move — create track, mark per roll, resolve via Reach Your Destination only. Journey rank = distance/difficulty, not encounter hazard. See `docs/bugs/ironsworn-journey-progress-track.md`.
- [x] Pay the Price: mandatory stop — state consequence, trigger follow-on move, hand agency back. Do not narrate through. Player presented with three options (obvious / two-option oracle / d100 table). See `docs/bugs/ironsworn-pay-the-price-procedure.md`.
- [x] Weak hit costs: player choice from a menu, not GM-selected narration. "Pay the Price" = one price — no extra momentum drain. Each move file lists its full cost menu. See `docs/bugs/ironsworn-weak-hit-cost-options.md`.
- [x] Oracle selection: meaning-pair = events; scene description = elements/ tables. Lives in SKILL.md (always loaded), not buried in oracles.md. See `docs/bugs/oracle-selection-meaning-pair-vs-elements.md`.
- [x] NPC creation protocol: required fields (name, age, gender/pronouns) filled on creation; LLM applies demographics to dialogue/behavior. Lives in SKILL.md or with mandatory-read trigger. See `docs/bugs/ironsworn-npc-creation-protocol.md`.
- [x] Prose style: shipped via standalone narrative-voices sub-project (5.7). See `docs/superpowers/specs/2026-04-30-narrative-voices-design.md` and `docs/superpowers/plans/2026-04-30-narrative-voices.md`. Voices live in `data/voices/`; campaigns receive a chosen voice block via `solo-campaign --voice <name>` (default: `default`) injected into CLAUDE.md.

---

## Sub-project 5.7: Narrative Voices

Per-campaign GM prose discipline. Voices ship as standalone markdown in `data/voices/`, injected into the campaign's `CLAUDE.md` at scaffold time inside HTML-comment marker block. Frozen-snapshot semantics — campaigns do not drift when toolkit voice files change. `solo-campaign voice apply` re-injects/swaps for existing campaigns.

- [x] Spec: `docs/superpowers/specs/2026-04-30-narrative-voices-design.md`
- [x] Plan: `docs/superpowers/plans/2026-04-30-narrative-voices.md`
- [x] `voices.py` — loader, validator, injection helper
- [x] `solo-campaign --voice <name>` flag at scaffold time
- [x] `solo-campaign voice list` subcommand
- [x] `solo-campaign voice apply <campaign> <voice>` subcommand
- [x] Ship voices: `default.md`, `folkloric.md`, `grim-grounded.md`
- [x] Skill-content tests pinning scope clause + required sections + word cap

---

## Sub-project 6: Additional Systems + Skills
Expand beyond Ironsworn.

- [ ] `une-npc-generator` skill — Universal NPC Emulator
- [ ] `pf2e-adventure-runner` skill — run PF2e APs from converted markdown
- [ ] `golarion-world` skill — Pathfinder setting reference
- [ ] `hex-crawl` skill — generate + track hex exploration
- [ ] `dungeon-stocker` skill — classic 1d6 dungeon contents
- [ ] `westmarches-tracker` skill — shared-world bookkeeping for pseudo-group solo play
- [ ] Additional quicksets: encounter_profile, faction_profile, rumor_table
- [ ] Additional element tables extracted from other system PDFs

---

## Sub-project 7: Distribution
Make it easy to hand this to someone else.

- [ ] `npm`-style install script (or fish/bash) that sets up everything from zero
- [ ] Published GitHub repo with README covering full setup
- [ ] Versioned skill releases (zip each skill dir, tag)
- [ ] `solo-roll` PyPI publish or pipx-from-git instructions
- [ ] Example campaign folder with a complete played session log included

---

## Sub-project 4: Browser Harness
A browser harness for solo play: an engine that owns mechanical state and dice, an AI Referee through the Agent SDK, and ruleset, generator, and module plugins. Vocabulary in `GLOSSARY.md`, decisions in `docs/adr/`.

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
- [ ] **Phase 3, Engine seams.** Item records that the engine owns, with a carrier and a ruleset currency. Engine time with plugin units and clock events. An event vocabulary, the one-responder rule, a provider setting, and a name rule for plugins.
  - Exit test: OSE, FlexTale, and a Mythic GME generator plugin open in one campaign and play one delve with no engine change.
  - Tag: `v0.10.0`
- [ ] **Phase 4, The town.** Character import, starting gold and starting gear, the shop, the settlement and the hook, quests, the leave-site action, delve upgrades, character death, and selling, healing, XP, and levels. The party goes to the dungeon through a link to the dungeon map.
  - Issues: [#36 discard a roll](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/36), [#20 inventory and shopping](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/20), [#39 character death](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/39), [#63 campaign setup with a world-building chat](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/63), [#64 an installed app with a campaigns folder setting](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/64)
  - Exit test: make a new character in the browser and buy gear. Take a hook in the settlement, go to the dungeon through a link to the dungeon map, and delve. Go back to town to sell, heal, gain XP, and level up. Also play one character death.
  - Tag: `v0.11.0`
- [ ] **Phase 5, The road.** Small travel: one procedure, the day clock, wilderness rules, rations, travel encounters and weather, and the travel UI.
  - Exit test: the full "fully playable" bar above, over at least two sessions.
  - Tag: `v1.0.0`
- [ ] **Phase 6, Modules.** Plugin discovery first. Then Claude Code converts an adventure PDF into a campaign against `docs/dungeon-schema.md`, and the harness plays it as a module plugin.
  - Exit test: convert one adventure PDF that the owner owns, then play one session of it with no hand edits. The phase 5 arc still works.
- [ ] **Phase 7, Later, unordered.** Hexcrawl with a generated hex map, tactical grid, other Referee providers, the Ironsworn ruleset, [#37 a party of several characters](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/37), and map art from a local image model, with a map agent if it needs one ([research #55](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/55), [prototype #56](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/56)). Phase 2 draws maps from shapes, so the art is an option, not a need. Each one gets its exit test when its map is charted. If the module that phase 6 picks needs a grid, the phase 6 map can pull the tactical grid forward.

Standing rules:
- One phase runs at a time, because of the Claude Pro plan limits.
- Each phase brings the source data that its procedures read. No phase is only data.
