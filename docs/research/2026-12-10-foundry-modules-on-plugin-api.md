# Foundry modules on the plugin API

Date: 2026-12-10

Ticket: [Research: map ten Foundry modules onto the plugin API (#168)](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/168)

Map: [Phase 3 map: Plugin system, on the Foundry split (#118)](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/118)

Feeds: [Decide how much a plugin can change, and which parts are a stable API (#148)](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/148) and [Prototype: build the hardest Foundry modules against a thin plugin API (#169)](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/169)

Question: for each of ten popular Foundry VTT modules, how does a harness plugin do the same job under the provisional answers of #148? Which parts fit the stable tier, which parts need the open tier, and which parts cannot work?

## Method and limits

- The note reads the public repo of each Foundry module: the manifest, the README, the docs folder and the source. Each repo is the default branch on 2026-12-10. The [Sources](#sources) table gives the commit and the license.
- None of these Foundry modules is in the owner's Foundry install. The note ran none of them.
- The bestiary module is a content pack. The note reads its manifest and its file names only. It opens no pack.
- The note copies no Foundry, module, OSE or FlexTale text or code. It names classes, hooks, settings, fields and features.
- Two earlier notes give the Foundry facts that this note does not repeat: [the Foundry client note (#147)](https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/research/foundry-client-extension/docs/research/2026-12-06-foundry-client-extension.md) and [the Foundry module survey (#127)](https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/research/foundry-module-survey/docs/research/2026-12-04-foundry-module-survey.md).
- The harness facts come from `main` at `be9ebb6`. Phase 3 is not built. A claim about phase 3 comes from the ADRs and the provisional answers.
- "(inference)" marks a claim that follows from two or more read facts and that no test run confirmed.
- Words: "Foundry module" means a Foundry package. "Module" alone means the harness plugin kind from `GLOSSARY.md`. A Foundry hook is an engine event in harness words. A Foundry Actor is a party member or a monster.

## Words

These terms come from ADR 0017 and from the provisional answers of #148. `GLOSSARY.md` does not define them yet.

| Term | Meaning in this note |
|---|---|
| stable tier | The part of the plugin API that the harness promises to keep, with a warning before a change: engine events, engine commands, registry methods, client slots and the typed shape of engine state |
| open tier | Everything else that a plugin can reach, with no promise: the plugin data of a different plugin, a raw import of a web module, an override by name or by id |
| server half, client half | The two parts of one plugin package: TypeScript that the engine runs, and Svelte components that the web app runs |
| client slot | A named, typed place in the web app where a client half puts a Svelte component, for example `dock.panel` |
| extension list | A list that one plugin declares with a `zod` schema for one entry, and that any plugin adds entries to with `registry.addEntries` |
| override | A replacement of a command, a procedure or a web app widget of a different plugin, by its full name or its id |
| write rule | The check of answer A9: the engine compares the state that a plugin does not own before and after the plugin code runs |

## The API under test

The comment "Provisional answers (grilling session 1)" on #148 has twelve answers. This note calls them A1 to A12, in the order of the comment.

| Id | Answer, in short |
|---|---|
| A1 | Client slots are stable. The client half also has full access in the open tier. ADR 0009 stays the default. |
| A2 | The module panel stays. A module that wants more adds its own panel in `dock.panel`. |
| A3 | Phase 3 has four slots: `dock.panel`, `sheet.section`, `card.body` and `dice.roll`. |
| A4 | A client half reacts only to the engine event stream. Phase 3 has no event bus in the web app. |
| A5 | A client half changes state only with an engine command that it sends as the player. |
| A6 | Each panel, card and sheet has an id. An override by id replaces one. Two overrides of one id stop the campaign. |
| A7 | No plugin replaces or wraps an engine command. A one-responder event or a named registration changes engine behavior. |
| A8 | The typed shape of engine state is stable. Plugin data stays in the open tier. |
| A9 | The write rule. The ruleset owns engine state and its plugin data. A module owns only its plugin data. |
| A10 | Extension lists, checked after all plugins register. Each entry id carries the prefix of the plugin that adds it. |
| A11 | An override of a command or procedure of a different plugin by full name, with the original handler. Two overrides of one name stop the campaign. |
| A12 | One plugin API version with a range in each plugin. A deprecated stable part logs `since` and `until`. |

## Summary

1. **Three modules fit the stable tier almost fully:** the bestiary, Forien's Quest Log and Token Action HUD. Each one needs one or two small additions, for example hidden plugin data or a group on each procedure.
2. **The largest gap is on the server half.** A plugin handler or trigger changes the working state directly, and the engine applies only `gear_found` and `token_label`. No call runs an engine command from inside a plugin handler. So a module cannot remove an item, clear a condition, place a token or pass time. Five modules in this note need this (gap G1).
3. **Plugin data has no hidden part.** The web app gets every plugin data value. Five modules keep data that the player must not see (gap G2).
4. **The `dice.roll` slot needs a contract.** A card gives its dice as free text, and the slot cannot hold the card until the animation ends (gap G3).
5. **An override by id is too coarse for client changes.** Monk's Combat Details makes many small changes to the combat tracker. Under A6 it replaces the whole combat panel, and then no second combat module can load (gap G5).
6. **Popular modules publish their own APIs.** Midi-QOL, Dice So Nice, Item Piles and Simple Calendar each have hooks or calls that other Foundry modules depend on. In the harness, every plugin event and plugin call is open tier, with no version (gap G7).
7. **Some parts cannot work in phase 3 for scope reasons, not API reasons:** canvas light and weather effects, templates and range on a grid, user macros, and sound. Phase 7 owns the table look.
8. **Four modules test the API hardest:** Item Piles (loot pile part), Midi-QOL, Dice So Nice and Monk's Combat Details. Simple Calendar with Simple Weather is the reserve.

## Harness facts that the mapping uses

- **Plugin code writes the working state directly.** `Engine.act` copies the state, runs the command, and saves the copy only when the command succeeds. A plugin `CommandHandler` and a `Trigger` get the working state (`packages/server/src/registry.ts:64`, `85`, `packages/server/src/engine.ts:138-156`).
- **The engine applies two events.** `withTriggers` applies `gear_found` and `token_label` and runs the engine triggers. It applies no other plugin event (`engine.ts:186-200`).
- **Engine commands take an actor.** `token`, `set_map`, `make_map` and `place_party` are Referee only. `drop`, `light` and the answers are player only (`engine.ts:59-70`). The `edit` command changes items, HP, conditions and coins (`packages/server/src/commands/edits.ts:33`).
- **No call runs an engine command from a plugin.** `CommandContext` holds the dice, the settings and the map facts (`registry.ts:37-58`). It holds no engine reference.
- **The player view strips little.** `playerState` removes hidden encounter outcomes and the hidden areas of maps. `playerEvents` removes hidden events and wakes. Plugin data goes to the web app as it is (`packages/server/src/playerview.ts`).
- **A card names its dice in free text.** `MechanicsCard` has `dice` as a string and `rolls` as a flat list of numbers (`packages/shared/src/protocol.ts`, `MechanicsCard`). OSE writes `3d6 x6` for its ability roll (`packages/server/src/plugins/ose/character.ts:103`).
- **The engine has a combat frame and no initiative model.** `beginRound` sends `round_started`. The ruleset sets `out`, `round` and `phase_label` (`packages/server/src/combat.ts`). OSE sends `combat_started`, `phase_changed`, `round_ended` and `combat_ended` itself (`packages/server/src/plugins/ose/combat.ts`).
- **OSE reads monsters from a data file.** Stat blocks come from `bestiary.json`, keyed by monster name. The first key that the encounter text holds picks the stat block (`plugins/ose/combat.ts:13-15`).
- **A procedure can stop for a judgment call.** A handler returns `judgmentRequest` as its last event, and the answer runs the procedure again from the answer (`packages/server/src/judgment.ts`, `commands/procedures.ts`).
- **The dock panels are one static list:** `chat`, `party`, `maps`, `combat`, the reader and `context` (`web/src/lib/panels.ts`).
- **Ruleset slots today.** `setClock`, `setLightSources`, `setCoins`, the member, party and combat fields, and the creation procedure (`registry.ts`). ADR 0017 refuses them to a module.
- **Named registrations today.** `addMoveBlock`, `addDoorProcedure`, `addStocker`, `addActionProvider` and `addTargetSource` (`registry.ts`).

## Module by module

### 1. Dice So Nice (`dice-so-nice` 6.4.6)

Tests: the `dice.roll` slot and the engine event stream.

**In Foundry.**

- It reacts to `createChatMessage`. For a message with rolls, it hides the card, plays 3D dice on a full-screen canvas, and then shows the card (`module/main.js`, the `createChatMessage` and `renderChatMessageHTML` handlers).
- It fires `diceSoNiceMessagePreProcess` with a mutable decision. Then it fires `diceSoNiceMessageProcessed` for observers. A change in the second hook logs a Foundry deprecation warning with `since` 6.0.0 and `until` 7.0.0 (`module/main.js`).
- Other packages add dice sets, color sets and textures through `game.dice3d` in the `diceSoNiceReady` hook ([#127 survey](https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/research/foundry-module-survey/docs/research/2026-12-04-foundry-module-survey.md)). A roll class can name a "role" for its dice, for example a damage type, through `getDSNProperties` (`foundryvtt-dice-so-nice/docs/.../api/roll.md`).
- `animateRoll` and `showForRoll` animate a roll with no chat message (`foundryvtt-dice-so-nice/docs/.../api/roll.md`).
- Interactive throws let a player throw the 3D dice. Foundry picks the result first, and the throw only shows it (`foundryvtt-dice-so-nice/docs/.../guide/interactive-throws.md`).
- It hides rolls of hidden NPCs and shows "ghost" dice for secret rolls (`module/main.js`, `RollRules`). It adds a header button to actor sheets (`getHeaderControlsActorSheetV2`).

**Stable tier.**

- The client half fills `dice.roll`. The slot gets each new card from the engine event stream (A4). No server half is necessary.
- The engine owns all dice (ADR 0001). Dice So Nice also leaves the result to Foundry, even in interactive throws. So the model fits with no change.
- The appearance button on a sheet goes in `sheet.section`.
- A different plugin adds a dice set through an extension list `dice_so_nice.dice_sets` (A10), if the entries reach the web app (inference).

**Open tier.**

- The 3D engine is a raw import of a web module (A1, A6).
- A full-screen canvas above the table has no slot. The client half adds it through full access (inference).

**Cannot work, and the smallest change.**

- **Faces of each die.** The card gives `dice` as free text, for example `3d6 x6`, and a flat `rolls` list. The slot cannot tell which number belongs to which die. Smallest change: an optional typed list of dice groups on each card, each group with `faces`, `results` and an optional `role`. The engine fills it from `rollDice` (G3).
- **Hold the card.** The chat panel shows the card when the event arrives. The slot has no way to hold it until the animation ends. Smallest change: the `dice.roll` component returns a promise, and the chat panel holds the card and the chat entries after it until the promise settles or a time limit passes (G3).
- **Dice textures, models and sounds.** A plugin cannot ship static files that the server serves (G6).
- **Dice colors for each player.** These are table preferences, not campaign settings. A plugin has no place to save a table preference (G6).
- **Hidden rolls.** A Referee roll that the player must not see is a hidden event, and the player view drops it. The slot never sees it, which is correct. No change.

### 2. Forien's Quest Log (`forien-quest-log` 0.9.0)

Tests: the `dock.panel` slot, plugin data and module commands. The ticket also names Monk's Enhanced Journal. Forien's Quest Log tests the same three things with no class patches. Monk's Enhanced Journal adds shop and loot pages, which test the same gaps as Item Piles (section 4).

**In Foundry.**

- A quest is a core JournalEntry. Its data is one JSON value in `flags.forien-quest-log.json` ([#127 survey](https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/research/foundry-module-survey/docs/research/2026-12-04-foundry-module-survey.md)).
- A quest has a name, a status, a giver, a description, GM notes, player notes, a priority, a parent, sub-quests, tasks and rewards. A task can be completed, failed or hidden. A reward has a type, data, and a hidden and a locked flag (`src/model/Quest.js`).
- A quest log window, a floating quest tracker, scene controls and keybindings. Typed socket messages, for example `questRewardDrop`, when a player drags a reward item onto a sheet (`src/control/Socket.js`).
- Hidden and inactive quests are visible only to the GM and to trusted owners (`src/model/Quest.js`).

**Stable tier.**

- Quests are plugin data in `state.fql`. Commands `fql.add_quest`, `fql.set_status` and `fql.set_task` change them (ADR 0018). The engine records each change in the raw log, so the Referee sees it in its digest.
- The quest log is a `dock.panel` component. It reads `state.fql` and sends module commands as the player (A2, A5).
- A quest update posts a card. The card body is a `card.body` component.
- An item reward goes to the party with `gear_found`, which carries a kind and data (ADR 0018). A `give` then moves it to a member (ADR 0011).
- A coin reward goes in the `coins` map of `gear_found`.

**Open tier.**

- None is necessary for the core features.

**Cannot work, and the smallest change.**

- **GM notes and hidden quests.** The player view sends all plugin data to the web app. Smallest change: a plugin declares hidden paths in its plugin data, and `playerState` strips them. The Referee still reads them (G2).
- **The Referee adds a quest.** Which module commands are Referee tools is open in [#166](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/166). Until then, only the player adds quests (inference).
- **A quest link in narration opens the log.** A client half cannot open a panel or a widget from code (G16).
- **Quests and records.** A quest is a story fact, and records in the vault hold story facts (ADR 0001). A quest log that reads records needs a read of records for a plugin, which no part of the API gives (inference). This is a design choice for the module, not an API gap.

### 3. Simple Calendar Reborn (`foundryvtt-simple-calendar-reborn` 2.6.1) with Simple Weather (`simple-weather`)

Tests: engine time (ADR 0013), the `time_passed` event and a dock panel. The ticket names Simple Calendar. The original Simple Calendar does not run on Foundry v13 (the Simple Weather README). Simple Calendar Reborn is its maintained fork, and Simple Weather supports it.

**In Foundry.**

- Simple Calendar reads world time on `updateWorldTime` and turns it into a date: months, weekdays, leap years, moons and seasons (`src/classes/s-c-controller.ts`, `worldTimeUpdate`, `src/classes/calendar/`).
- A calendar can have its own hours per day, minutes per hour and seconds per minute (`src/classes/time/index.ts`).
- A real-time clock moves world time forward on a timer while the game runs (`src/classes/time/time-keeper.ts`).
- In combat, it pauses its clock, and it moves time for each round when the system does not (`s-c-controller.ts`, `combatUpdate`).
- Notes on a date carry reminders and triggers (`src/classes/notes/`). Predefined calendars ship as data (`src/predefined-calendars/`). Small adapters handle pf2e, pf1e and D35E world clocks (`src/classes/systems/`).
- It fires `simple-calendar-date-time-change`, `simple-calendar-ready` and three more hooks (`src/constants.ts`, `SimpleCalendarHooks`).
- Simple Weather makes weather for each new day from a season, a climate and a humidity. A GM sees a forecast (README).
- Simple Weather talks to the calendar through an adapter interface, with one adapter for Simple Calendar Reborn and one for Calendaria (`src/calendar/ICalendarAdapter.ts`). It turns each `updateWorldTime` timestamp into a date through the adapter (`src/main.ts`). Its README warns against two calendar modules in one world.
- It shows rain and snow through a hook of a different Foundry module, `fxmaster.switchParticleEffect` (`src/weather/WeatherEffects.ts`).

**Stable tier.**

- Both modules read engine time from engine state (A8).
- A calendar or weather trigger on `time_passed` runs on each pass of time (ADR 0013, ADR 0014). The weather trigger makes new weather when the pass crosses a day.
- The calendar panel and the weather panel are `dock.panel` components. A weather report is a card with a `card.body` component.
- "Set date" in the calendar panel sends the engine `set_time` command as a direct action (ADR 0013, A5).
- "Advance one hour" is a calendar procedure that passes time, because the player passes time only through a procedure (ADR 0013).
- More calendars, for example a setting calendar, come from other plugins through an extension list `calendar.calendars` (A10).
- Simple Weather's climate settings are campaign settings under `weather.` (ADR 0016).

**Open tier.**

- Simple Weather reads the calendar date. It triggers on a calendar plugin event, for example `calendar.date_changed`, or it imports the date function of the calendar client half. Both are open tier (ADR 0014, A1).
- Without the calendar, the weather trigger on `calendar.date_changed` is a broken reference. ADR 0016 turns it off with a warning. The manifest marks it optional (ADR 0016).

**Cannot work, and the smallest change.**

- **The date in the status line.** The clock text is a ruleset slot (`setClock`). A module cannot show the date there. Smallest change: a client slot `status.item` (G4).
- **A stored date after set time.** No trigger acts on `time_set` (ADR 0013). A calendar or weather module that stores "today" in its plugin data keeps an old date after a set time. Smallest change: a trigger on `time_set` that can write only its own plugin data and pass no time. The other choice is that the module computes the date from engine time on each read, and then the weather module needs a versioned call into the calendar (G13, G7).
- **Day length.** The ruleset declares `day` as a time unit (ADR 0013). A calendar with 30-hour days counts days differently from the ruleset. The engine cannot settle this, and the calendar must use the ruleset's day or its own count (inference).
- **Real-time clock.** The engine passes time only in a command. A client timer that sends a calendar procedure every few seconds works, but the engine refuses it during a Referee turn (A5). Each pass also goes into the raw log. This is a poor fit for solo play, and no change is proposed (inference).
- **Weather on the map.** Rain and snow on the map are part of the table look (phase 7).
- **Reminders that run macros.** The harness has no user scripts. A reminder card works with a trigger on `time_passed`, but a macro does not.

### 4. Item Piles (`item-piles`, default branch)

Tests: items and the `give` command (ADR 0011).

**In Foundry.**

- A pile is an Actor with a token on the canvas. The kinds are a regular pile, a container, a vault with a grid, a merchant and an auctioneer (`FoundryVTT-ItemPiles/docs/api.md`, the `isItemPile...` methods).
- A system adapter tells Item Piles where each system keeps item quantity and price, the currencies, the item filters, which items stack (`ITEM_SIMILARITIES`) and which never stack (`src/systems.js`, `FoundryVTT-ItemPiles/docs/api.md`).
- Calls add, remove and transfer items, attributes and currencies between Actors, and split a pile among the players (`FoundryVTT-ItemPiles/docs/api.md`).
- Each change fires a `pre` hook that can stop it and a post hook, for example `item-piles-preTransferItems` (`FoundryVTT-ItemPiles/docs/hooks.md`).
- It requires socketlib and libWrapper. It wraps the token double-click and the canvas drag and drop (`src/libwrapper.js`).

**Stable tier.**

- A split of coins among the party is a set of `give` commands for coins (ADR 0011).
- Loot from a pile to the party is `gear_found` with a kind and data (ADR 0018).
- The pile window is a `dock.panel` component, and the party sheet part is a `sheet.section` component.
- The pile contents are plugin data under `item_piles.` (ADR 0016).

**Open tier.**

- A merchant for OSE reads the price from OSE item data (ADR 0018, open tier for a module for named rulesets).

**Cannot work, and the smallest change.**

- **Put an item into a pile.** The item must leave the party. The module cannot write `state.items`, because a module owns only its plugin data (A9). No engine event removes an item for a plugin, and no call runs `edit` `remove_item` or `give` from a plugin handler. Smallest change: a call in `CommandContext` that runs one engine command inside the same atomic command, with the actor of the outer command (G1).
- **Items in a pile stay engine records.** With plugin data, a pile holds copies, and an item can exist twice, which ADR 0011 forbids. Smallest change: a carrier of the form `<plugin>.<id>` that a module registers. Phase 4 containers already plan a carrier that names a container item (ADR 0011) (G17).
- **A pile token on the map.** `token` is a Referee command. A client half sends commands as the player (A5), and a server half cannot run a command (G1).
- **Price for any ruleset.** A module for any ruleset cannot find which field of an item kind holds the price. Smallest change: an item kind field spec carries a `role` from a closed engine list, for example `price` or `weight`. This matters for the phase 4 shop (G11).
- **Hidden piles and merchant stock.** All plugin data reaches the web app (G2).
- **Stop a transfer.** A `pre` hook that cancels a transfer is a generic "before" event, which A7 rules out. The `give` command stays as it is. A module that limits gives is not possible, and no module in this note needs it.
- **Drag and drop to the map, vault grids.** Drag and drop waits for phase 4 (map Notes). A vault grid is a client override of the party sheet (A6).

### 5. Midi-QOL (`midi-qol`, dnd5e 6.0.x)

Tests: an override of a ruleset roll. The ticket also names Better Rolls for 5e. Its repo had its last push on 2022-09-12, so Midi-QOL is the live example.

**In Foundry.**

- It automates an attack: target, attack roll, hit check against AC, damage roll, damage with resistances, saves, effects and concentration. It also prompts for reactions, applies effects at the start and end of a turn, and can undo a roll (README, "Key Features").
- The workflow has named steps, for example `preCheckHits`, `preDamageApplication` and `postActiveEffects`. At each step it fires a `midi-qol.<step>` hook and runs the "OnUse" macros of the item (`src/module/Workflow.ts`).
- It registers about 40 libWrapper patches in `src/module/patching.ts`, most on dnd5e roll and damage methods. It sets eight document classes ([#127 survey](https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/research/foundry-module-survey/docs/research/2026-12-04-foundry-module-survey.md)).
- It requires socketlib, libWrapper and DAE, and it names dnd5e 6.0.x (`module.json`). It lists Foundry modules that do the same job as incompatible ([#127 survey](https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/research/foundry-module-survey/docs/research/2026-12-04-foundry-module-survey.md)).

The harness has no dnd5e ruleset. This section maps Midi-QOL onto an OSE campaign, as a module with `rulesets: ['ose']` (ADR 0017).

**Stable tier.**

- A reaction prompt is a judgment call. The procedure stops, the player answers, and the procedure goes on from the answer (`judgment.ts`).
- A save of a party member is `check_requested` (ADR 0018).
- Midi's own settings are campaign settings under `midi.` (ADR 0016).
- The combo card is a `card.body` component for the module's own card.

**Open tier.**

- `registry.override('ose.attack', original => handler)` replaces the OSE attack (A11). The override runs the original, then rolls damage and applies it in the same command. It writes OSE plugin data with OSE rights (A11, A9).
- Midi's workflow steps become Midi plugin events, for example `midi.damage_applied`. Smaller modules trigger on them in place of a second override. This matches how Foundry modules use Midi's hooks today.
- A crit or fumble module that also overrides `ose.attack` stops the campaign (A11). This is the harness form of Midi's list of incompatible modules.

**Cannot work, and the smallest change.**

- **Change the damage rule for every source.** Midi wraps the dnd5e damage calculation that spells, traps and attacks all call. In OSE, damage is an internal function, not a command or a procedure, so A11 cannot reach it. Smallest change: a registry call that names a rule function, for example `ose.damage`, so that `override` can wrap it (G8).
- **Effects at the start and end of a turn.** The engine sends `round_started` only. No engine event tells the turn of a side or a creature (G9).
- **Concentration.** It reacts to damage on a member. HP changes come as `hp_changed` from `edit`, or as an OSE `damage` event. A module for named rulesets triggers on the OSE event in the open tier (inference).
- **Undo.** The engine has no undo. No change is proposed in phase 3.
- **Templates, range, cover and flanking.** These need a tactical grid (phase 7).
- **OnUse macros on items.** The harness has no user scripts.
- **Fast-forward keys.** A keyboard patch is a client change with no slot. Full access in the open tier covers it (A1).

### 6. PF2e Workbench (`xdy-pf2e-workbench` 7.7.5)

Tests: an add-on that changes a ruleset.

**In Foundry.**

- It names the pf2e and sf2e systems (`module.json`). More than 60 settings turn features on and off ([#127 survey](https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/research/foundry-module-survey/docs/research/2026-12-04-foundry-module-survey.md)).
- At the end of a turn it reduces the frightened condition through the system's own actor method (`src/module/hooks/pf2eEndTurnHook.ts`, `src/module/feature/conditionHandler/index.ts`).
- It hides NPC names ("mystification"). It stores the real name in a token flag and changes the token and combatant names (`src/module/feature/tokenMystificationHandler/index.ts`).
- An NPC scaler makes a stronger or weaker copy of an NPC (`src/module/feature/cr-scaler/`).
- It declares homebrew traits in its manifest, and pf2e reads them from each active Foundry module ([#127 survey](https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/research/foundry-module-survey/docs/research/2026-12-04-foundry-module-survey.md)).
- It listens to pf2e hooks, for example `pf2e.startTurn`, `pf2e.endTurn` and `pf2e.reroll` (`src/module/hooks/`).

The harness has no pf2e ruleset. The mapping is for a module with `rulesets: ['pf2e']` against a pf2e ruleset that follows the ADRs.

**Stable tier.**

- Homebrew traits are entries in an extension list `pf2e.traits` (A10). This is the closest fit in the note: Foundry already uses a list that the system reads from every module.
- Each feature setting is a campaign setting under `workbench.`. A trigger reads its setting and does nothing when the feature is off.
- Keybindings and sheet buttons go in `sheet.section` or the open tier.

**Open tier.**

- Triggers on pf2e plugin events, for example `pf2e.turn_ended` (ADR 0014: only engine events are stable).
- A change to pf2e data goes through a pf2e plugin event, for example `pf2e.condition_change`, if the ruleset declares one (ADR 0016).

**Cannot work, and the smallest change.**

- **Reduce a condition when the ruleset declares no event for it.** The trigger cannot write ruleset data (A9). The engine `edit` command can clear a condition, but a trigger cannot run it (G1).
- **Hide monster names.** The real name is a secret, and plugin data has no hidden part (G2). The token label is engine state. A module can change it only through `token_label`, which the engine applies with no owner check (inference). A client override of the combat panel can show a mask name in place of a write (A6).
- **Scaled monsters made in play.** An extension list gets its entries at load (A10). A monster that the player scales during play has no list to go into. Smallest change: an extension list also reads entries from the plugin data of each plugin that adds to it, with the same schema check (G10).

### 7. A bestiary: Kobold Press OGL Compendium for A5e (`a5e-kobold-press-ogl` 1.2.0)

Tests: extension lists.

**In Foundry.**

- The module has no code. It has three packs: monsters as Actors, spells as Items, and spell lists as journal entries. Each pack names the `a5e` system (`module.json`).
- The manifest names the a5e system in `relationships.systems`. Its compatibility says verified 10, so Foundry turns it off on a new generation (`module.json`, [#147 note](https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/research/foundry-client-extension/docs/research/2026-12-06-foundry-client-extension.md)).

**Stable tier.**

- OSE declares `ose.monsters` with a schema for one stat block. The bestiary module adds entries such as `bestiary.owlbear` with `registry.addEntries` (A10).
- A spell list is a second extension list, `ose.spells`.
- The bestiary module adds wandering tables under its prefix (ADR 0018). A map fact names the table (ADR 0016).
- A module with no server code beyond `addEntries` and no client half is the smallest plugin. The manifest names `rulesets: ['ose']` (ADR 0017).

**Open tier.**

- None is necessary.

**Cannot work, and the smallest change.**

- **Lookup by name.** OSE finds a stat block by the monster name in the encounter text (`plugins/ose/combat.ts:13-15`). Entry ids carry a prefix (A10), but table text carries names. Two entries named "Owlbear" from two plugins give the same name. Smallest change: OSE finds an entry by display name and refuses two entries with one display name when the campaign opens. This is an OSE change, not an API change (inference).
- **A link from one entry to another.** A monster entry names its spells. A10 checks each entry against its schema, but not a link to an entry in a different list. Smallest change: the schema marks a field as a reference to a named list, and the registry checks it with the broken-reference rule of ADR 0016 (G10).
- **Monster art on the token.** Token art is part of the table look (phase 7).

### 8. Torch (`torch` 3.3.0), and Times Up (`times-up`)

Tests: triggers on time, and light. The ticket says Times Up or Torch. The two test different seams, so this section covers both. Torch tests light and items. Times Up tests timed expiry and combat turns.

**Torch in Foundry.**

- A button on the token HUD turns a light on and off. The light comes from a source in the actor's inventory (README).
- Each system has a list of sources, OSE included. A user file in JSON or YAML adds sources and aliases (README, "Customizing light sources").
- A consumable source lowers the item quantity at each use. A "topology" tells Torch where the system keeps inventory (README).
- Torch changes only the token's light settings. It does not count burn time (README).
- It has calls on `game.Torch` and hooks `torch.changed` and `torch.selected` (README).

**Times Up in Foundry.**

- It ends Active Effects when their time runs out. It checks durations in seconds on `updateWorldTime` and durations in rounds and turns on `updateCombat` (`src/module/handleUpdates.ts`).
- Only the active GM runs it. A combat tracker that goes back does not bring back an ended effect (Readme).

**Stable tier.**

- The engine owns light, with time left in seconds, and burns it on `time_passed` (ADR 0013). Torch's main job already exists in the engine.
- A Torch module triggers on `light_lit` to know which source a member lit.
- A Times Up module keeps an expiry time for each condition in its plugin data. A trigger on `time_passed` finds the expired ones (ADR 0013).
- A `time_set` back in time does not bring back an ended condition, because no trigger acts on `time_set`. This matches Times Up.

**Open tier.**

- None is necessary.

**Cannot work, and the smallest change.**

- **Use up a torch.** The trigger on `light_lit` must lower the quantity of the bearer's torch item. A module cannot write `state.items` (A9), and a trigger cannot run `edit` `remove_item` (G1).
- **Add a light source.** Light sources are a ruleset slot, which ADR 0017 refuses to a module. Smallest change: the ruleset opens an extension list for its light sources, for example `ose.light_sources`, with the burn time in a ruleset unit (A10). No engine change (G12).
- **End a condition.** The trigger finds an expired condition but cannot run `edit` `clear_condition` (G1).
- **Durations in turns.** The engine has no turn event (G9). Durations in rounds work through the OSE round of 10 seconds.
- **Light on the map.** Light radius and color on the map are part of the table look (phase 7).

### 9. Token Action HUD core (`token-action-hud-core` 2.1.0)

Tests: a module for any ruleset (ADR 0018).

**In Foundry.**

- Core shows a HUD of actions for the selected token, in groups. Alone, it shows nothing ([#127 survey](https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/research/foundry-module-survey/docs/research/2026-12-04-foundry-module-survey.md)).
- A separate adapter package for each system subclasses `SystemManager`. Other Foundry modules add actions through "extender" hooks: `tokenActionHudCoreAddActionHandlerExtenders` and `tokenActionHudCoreAddRollHandlerExtenders` (`module/managers/system-manager.mjs`).
- The world setting `rollHandler` picks one package to run a roll, with `core` as the fallback (`system-manager.mjs`).
- Generic, macro and compendium action handlers work with no system data (`module/handlers/action-handlers/`).

**Stable tier.**

- The engine already lists what a HUD needs, with no adapter: the procedure menu of the player, the available actions, the roll buttons of each field spec, and the items of each member (ADR 0009, ADR 0011).
- A click sends the procedure or the action as the player (A5).
- The HUD is a `dock.panel` component.
- The provider setting of ADR 0015 is the harness form of `rollHandler`, but no HUD needs it: the engine runs every procedure.

**Open tier.**

- None is necessary.

**Cannot work, and the smallest change.**

- **The read model is not named.** The web app gets field specs, the procedure menu, the available actions and the settings in the `snapshot` message, outside engine state. A4 and A8 name the event stream and engine state, not these parts. Smallest change: name the typed `snapshot` parts in `protocol.ts` as part of the stable tier (G14).
- **Groups.** A procedure has a label, inputs, starters and outcomes, but no group. A HUD for any ruleset cannot group "Combat", "Checks" and "Spells". Smallest change: an optional `group` on `addProcedure` (G15).
- **A HUD next to the token.** No client slot sits over the map. A dock panel does the job in phase 3 (inference).

### 10. Monk's Combat Details (`monks-combat-details` 14.03)

Tests: client changes to combat, and an override by id.

**In Foundry.**

- Turn alerts with a sound, a message for each new round, and automatic open and close of the combat tracker (README).
- It hides creatures from players until their first turn, and hides defeated creatures (README). It sets a creature to defeated at 0 HP (`monks-combat-details.js`, `auto-defeated`).
- It blocks token moves outside the token's turn, shows the start position of a move, and shows the encounter CR (README).
- It plays a combat playlist, adds placeholder rows, and opens the sheet of the current combatant (README).
- It wraps about ten core methods through libWrapper, for example `Combat.startCombat`, `Combat.rollInitiative`, `Combatant.visible` and three `CombatTracker` methods (`monks-combat-details.js`, `patchFunc`).

**Stable tier.**

- A round message: the client half reacts to `round_started` (A4).
- A move block outside the party's phase is a named registration, `addMoveBlock` (A7).
- A turn alert: the client half watches `state.combat.phase_label` in each `events` message (A8). The label is ruleset text, so the alert works for each ruleset only by name (inference).

**Open tier.**

- Every change to the combat tracker replaces the `combat` panel through an override by id (A6).
- The encounter CR reads OSE plugin data and member fields, for a module with `rulesets: ['ose']`.

**Cannot work, and the smallest change.**

- **Small changes to one panel.** A6 replaces the whole combat panel. A second combat module that also overrides it stops the campaign. Smallest change: the override gets the original component, so it wraps it, as A11 does on the server. A slot inside the combat panel is a second choice (G5).
- **Set a monster to out at 0 HP.** `out` is engine state that the ruleset sets. A module cannot write it (A9), and it cannot run a command (G1).
- **Hide a monster until its first turn.** The combat rows reach the web app in full (G2). The engine has no turn event to reveal it (G9).
- **Open the sheet of the current combatant.** A client half cannot open a widget (G16).
- **Sound, playlists and the start position marker.** No API plays sound, and the map has no overlay slot. Full access covers sound in the open tier. The marker waits for phase 7.

## Swaps

| Ticket row | Module used | Why |
|---|---|---|
| Forien's Quest Log or Monk's Enhanced Journal | Forien's Quest Log | It tests the panel, plugin data and module commands with no patches. Monk's Enhanced Journal's shop and loot pages test the same gaps as Item Piles (G11, G17). |
| Simple Calendar | Simple Calendar Reborn | The original does not run on Foundry v13. Reborn is the fork that Simple Weather supports. |
| Midi-QOL or Better Rolls | Midi-QOL | Better Rolls for 5e had its last push on 2022-09-12. |
| A bestiary module | Kobold Press OGL Compendium for A5e | Its code is public, it has no code, and its packs name one system. It tests extension lists alone. |
| Times Up or Torch | both | They test different seams: Torch tests light and items, and Times Up tests timed expiry and turns. |

## Cross-module gaps

Each gap names the modules that hit it and the smallest change that closes it.

| Gap | What is missing | Modules | Smallest change |
|---|---|---|---|
| G1 | A server half cannot run an engine command. Plugin code writes the working state, and the engine applies only `gear_found` and `token_label` | Item Piles, Torch, Times Up, PF2e Workbench, Monk's Combat Details | A call in `CommandContext` that runs one engine command inside the same atomic command, with the actor of the outer command and its starters check. The write rule treats its writes as engine writes |
| G2 | Plugin data has no hidden part. The player view sends all of it to the web app | Forien's Quest Log, Item Piles, PF2e Workbench, Monk's Combat Details, Simple Weather (forecast) | A plugin declares hidden paths in its plugin data. `playerState` strips them, and the Referee reads them |
| G3 | The `dice.roll` slot has no contract. A card names its dice in free text, and the slot cannot hold the card | Dice So Nice | A typed list of dice groups on each card (`faces`, `results`, optional `role`), and a promise from the slot that holds the card and the chat after it |
| G4 | No client slot in the status line. The clock text is a ruleset slot | Simple Calendar, Simple Weather, Monk's Combat Details | A fifth client slot, `status.item` |
| G5 | An override by id replaces a whole widget, and two overrides stop the campaign | Monk's Combat Details, Item Piles (vault grid), PF2e Workbench (mask names) | The client override gets the original component and wraps it, as A11 does. A slot inside the combat panel is the second choice |
| G6 | No static files and no table preference for a plugin | Dice So Nice, Monk's Combat Details, Forien's Quest Log, Token Action HUD | The manifest names an asset folder that the server serves under the plugin name. `set_preferences` takes a key for each plugin |
| G7 | A plugin cannot publish a versioned API for other plugins. Plugin events and calls are open tier | Midi-QOL, Dice So Nice, Item Piles, Simple Calendar with Simple Weather | A plugin version in the manifest, a required range for a different plugin, and a `stable` mark on a plugin event, with the same `since` and `until` warning as A12 |
| G8 | A shared rule function is not a named thing, so A11 cannot override it | Midi-QOL | A registry call that names a rule function under the plugin prefix, which `override` accepts |
| G9 | No engine event for the start and end of a fight or for the turn of a side or a creature | Monk's Combat Details, Times Up, Midi-QOL, PF2e Workbench | Engine broadcast events `combat_started`, `combat_ended` and `turn_started`, which the ruleset sends as it sends `round_started` |
| G10 | Extension lists are fixed at load, and an entry cannot link to an entry of a different list | PF2e Workbench (NPC scaler), the bestiary (spells), Simple Calendar (calendars made in play) | An extension list also reads entries from the plugin data of each plugin that adds to it. A schema field can mark a link to a named list, and the ADR 0016 broken-reference rule checks it |
| G11 | A module for any ruleset cannot find the price or weight of an item | Item Piles, Monk's Enhanced Journal | An item kind field spec carries a `role` from a closed engine list. Phase 4 needs it for the shop |
| G12 | A ruleset slot list, such as light sources, takes no entries from a module | Torch | A pattern, not an engine change: the ruleset opens an extension list for the slot |
| G13 | No trigger acts on `time_set`, so plugin data that depends on the date goes stale | Simple Calendar, Simple Weather | A trigger on `time_set` that can write only its own plugin data and pass no time |
| G14 | The client read model is not in the stable tier: field specs, the procedure menu, the available actions and the settings | Token Action HUD, Monk's Combat Details | Name the typed `snapshot` parts in `protocol.ts` as stable |
| G15 | A procedure has no group | Token Action HUD | An optional `group` on `addProcedure` |
| G16 | A client half cannot open a widget | Monk's Combat Details, Forien's Quest Log | A typed client call that opens an engine widget by its A6 id |
| G17 | An item can only be on a member or the party | Item Piles, Monk's Enhanced Journal (loot pages) | A carrier of the form `<plugin>.<id>` that a module registers, in line with the phase 4 container carrier |


Out of scope, with no change proposed: canvas light, weather and markers (phase 7), templates and range on a grid (phase 7), user macros, undo, sound, and the real-time clock.

## The provisional answers against the research

| Answer | Result | Why |
|---|---|---|
| A1 | Holds | Every module that needs full access uses it for a raw import (3D dice) or a key binding. No module needs a patch of engine code. |
| A2 | Holds | Forien's Quest Log, the calendar and the weather each need their own `dock.panel`. The module panel stays right for tracks and lists. |
| A3 | Incomplete | Three modules need a status line slot (G4). `dice.roll` needs the contract of G3. |
| A4 | Holds, with an addition | No module needs a separate event bus. The client half also needs the `snapshot` parts (G14). |
| A5 | Holds | Every client write in the ten modules works as a command from the player. |
| A6 | Wrong in part | Replacement by id fits a full redesign. For small changes it forces one module to own the whole panel, so two combat modules cannot load together. The override must get the original component (G5). |
| A7 | Holds | Monk's Combat Details' move block is the named registration `addMoveBlock`. No module needs to wrap an engine command. |
| A8 | Holds | Every module reads engine state as typed data. |
| A9 | Holds as a check, but incomplete | With "a module owns only its plugin data" and no G1, five modules cannot do what ADR 0018 permits: change items, conditions and the map through engine commands. |
| A10 | Holds, with an addition | The bestiary and PF2e Workbench traits fit. Entries made in play and links between lists need G10. |
| A11 | Holds, with an addition | Midi-QOL fits as one override. It cannot reach a rule function that is not a command or a procedure (G8). |
| A12 | Holds for the harness API | It gives no version to the API that a popular plugin offers to other plugins (G7). |

## Modules for the prototype

The prototype of #169 builds these four, in this order:

1. **Item Piles, loot pile part.** It tests G1, G2, G17 and the write rule (A9) against items and `give` (ADR 0011). It is the strongest test of the server half.
2. **Midi-QOL, as an OSE attack override.** It tests A11 with the original handler, the write rights of the owner, a judgment call in the middle of a procedure, a module card, and the stop when a second override comes (A11, G8).
3. **Dice So Nice.** It tests the `dice.roll` slot, the hold of a card, typed dice on a card, static files, and a raw import in the open tier (A3, A4, G3, G6).
4. **Monk's Combat Details.** It tests A6, the clash of two overrides of one panel, hidden rows, the missing turn event, and the write to `out` (A6, G2, G5, G9, G16).

Reserve: **Simple Calendar Reborn with Simple Weather.** It is the only pair where one module depends on a different module's API. It tests `time_set` (G13), the versioned plugin API (G7) and the status line slot (G4). Build it if the prototype has room after the four.

## Not confirmed

- The note ran no module. Each "In Foundry" claim comes from code, a manifest or docs.
- Item Piles' manifest on the default branch shows version `100.0.0`, which looks like a build placeholder. The package page lists 2.8 releases.
- The libWrapper patch counts come from a text search for the register call. A loop can hide some.
- The Dice So Nice docs say that Foundry picks the result before an interactive throw. The note did not read the throw code in full.
- Whether a module can send `token_label` today with no owner check comes from `engine.ts`. The phase 3 spec can change it.
- The two harness actors and the actor of a command that a plugin runs (G1) are a design question for #148, not a fact.

## Sources

| Tag | Foundry module | Repo, commit | License |
|---|---|---|---|
| DSN | Dice So Nice 6.4.6 | [riccisi/foundryvtt-dice-so-nice](https://gitlab.com/riccisi/foundryvtt-dice-so-nice) `4a580b87`: `module/main.js`, `module/interaction/PendingThrowManager.js`, `foundryvtt-dice-so-nice/docs/src/content/docs/api/roll.md`, `foundryvtt-dice-so-nice/docs/src/content/docs/guide/interactive-throws.md` | AGPL-3.0 |
| FQL | Forien's Quest Log 0.9.0 | [Forien/foundryvtt-forien-quest-log](https://github.com/Forien/foundryvtt-forien-quest-log) `cf80921c`: `module.json`, `src/model/Quest.js`, `src/control/Socket.js` | MIT |
| MEJ | Monk's Enhanced Journal 14.02 | [ironmonk108/monks-enhanced-journal](https://github.com/ironmonk108/monks-enhanced-journal) `c9c4e25b`, through the #127 survey | GPL-3.0 |
| SCR | Simple Calendar Reborn 2.6.1 | [Fireblight-Studios/foundryvtt-simple-calendar](https://github.com/Fireblight-Studios/foundryvtt-simple-calendar) `5670bbe1`: `src/module.json`, `src/index.ts`, `src/constants.ts`, `src/classes/s-c-controller.ts`, `src/classes/time/`, `src/classes/notes/`, `src/classes/systems/` | MIT |
| SW | Simple Weather | [dovrosenberg/foundry-simple-weather](https://github.com/dovrosenberg/foundry-simple-weather) `2cf27ddb`: `README.md`, `src/main.ts`, `src/calendar/`, `src/weather/WeatherEffects.ts` | Apache-2.0 |
| IP | Item Piles | [fantasycalendar/FoundryVTT-ItemPiles](https://github.com/fantasycalendar/FoundryVTT-ItemPiles) `85ab9714`: `module.json`, `src/systems.js`, `systems/` (47 adapters, `ose.js` among them), `src/libwrapper.js`, `FoundryVTT-ItemPiles/docs/api.md`, `FoundryVTT-ItemPiles/docs/hooks.md` | MIT (`LICENSE`) |
| MIDI | Midi-QOL | [tposney/midi-qol](https://github.com/tposney/midi-qol) `9ee546da`: `module.json`, `README.md`, `src/module/Workflow.ts`, `src/module/patching.ts` | MIT (`LICENSE`) |
| BR | Better Rolls for 5e | [RedReign/FoundryVTT-BetterRolls5e](https://github.com/RedReign/FoundryVTT-BetterRolls5e): last push date only | not read |
| WB | PF2e Workbench 7.7.5 | [xdy/xdy-pf2e-workbench](https://github.com/xdy/xdy-pf2e-workbench) `019d8adc`: `module.json`, `src/module/hooks/`, `src/module/feature/conditionHandler/index.ts`, `src/module/feature/tokenMystificationHandler/index.ts`, `src/module/feature/cr-scaler/` | Apache-2.0 (code) |
| KP | Kobold Press OGL Compendium (A5e) 1.2.0 | [Pjb518/a5e-kobold-press-ogl](https://github.com/Pjb518/a5e-kobold-press-ogl) `1bccc3b6`: `module.json` and file names only | MIT, with OGL content |
| TORCH | Torch 3.3.0 | [League-of-Foundry-Developers/torch](https://github.com/League-of-Foundry-Developers/torch) `f1ee45a8`: `module.json`, `README.md` | none on GitHub |
| TU | Times Up | [tposney/times-up](https://gitlab.com/tposney/times-up) `b140e126`: `Readme.md`, `src/module/handleUpdates.ts` | MIT |
| TAH | Token Action HUD core 2.1.0 | [Larkinabout/fvtt-token-action-hud-core](https://github.com/Larkinabout/fvtt-token-action-hud-core) `ec6457e9`: `module/managers/system-manager.mjs`, `module/handlers/` | CC BY 4.0 (README, per the #127 survey) |
| MCD | Monk's Combat Details 14.03 | [ironmonk108/monks-combat-details](https://github.com/ironmonk108/monks-combat-details) `311c4906`: `module.json`, `README.md`, `monks-combat-details.js` | GPL-3.0 with Commons Clause (README) |
| PKG | Foundry package pages | `https://foundryvtt.com/packages/<id>` for each module above: repo links only | Foundry site |

Harness files at `be9ebb6`: `packages/server/src/registry.ts`, `engine.ts`, `playerview.ts`, `combat.ts`, `judgment.ts`, `light.ts`, `dice.ts`, `commands/edits.ts`, `commands/procedures.ts`, `plugins/ose/combat.ts`, `plugins/ose/character.ts`, `packages/shared/src/protocol.ts`, `web/src/lib/panels.ts`, ADR 0001, 0009 and 0011 to 0018 under `docs/adr/`, and `GLOSSARY.md`.
