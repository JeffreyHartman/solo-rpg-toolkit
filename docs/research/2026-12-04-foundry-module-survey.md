# Foundry module survey: how modules plug into core and systems

Date: 2026-12-04

Ticket: [Research: how system-agnostic Foundry modules plug into core and systems (#127)](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/127)

Map: [Phase 3 map: Engine seams, on the Foundry split (#118)](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/118)

Question: what extension points do popular Foundry modules use? How do they work with any system or with one system? How do they avoid clashes with each other?

## Method and limits

- The note reads manifests and code only. It copies no code and no book text. It quotes setting keys, hook names and file paths as facts.
- Each repo is a shallow clone of the default branch on 2026-12-04. The [Sources](#sources) table gives the repo, the commit, the version and the license.
- The note opens no compendium pack and no per-adventure data file.
- PDF to Foundry has public files, but its code is obfuscated and its license forbids derivatives. The note uses its manifest, README, changelog, package page and file names only.
- Better Roll Tables has two repos. The note reads the maintained fork (`p4535992`), which the package page links.
- SimpleFog has two repos. The note reads the maintained fork (`mclemente`).
- Two earlier notes cover Foundry core ([#119](https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/research/foundry-core-seams/docs/research/2026-12-04-foundry-core-seams.md)) and systems, Item Piles, the calendars, Mythic GME Tools and libWrapper ([#120](https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/research/foundry-systems-and-modules/docs/research/2026-12-04-foundry-systems-and-modules.md)). This note does not repeat them.
- Words: "Foundry module" means a Foundry package. "Module" alone means the harness plugin kind from `GLOSSARY.md`. "Foundry system" means a Foundry game system. A Foundry hook is an engine event in harness words.

## Summary

1. **Most Foundry modules read only core data.** Dice So Nice, SimpleFog, Speak As, Forien's Quest Log, socketlib and the two oracle modules read no system data. Their manifests name no system.
2. **A Foundry module that needs system data uses one of three adapter shapes.** It bundles a switch on `game.system.id` (Quick Insert, Monk's Enhanced Journal). It asks a broker Foundry module (Better Roll Tables asks Item Piles). Or a separate adapter package registers with it (Token Action HUD).
3. **An add-on for one system names that system in `relationships.systems`.** Midi-QOL (dnd5e), Modifiers Matter, PF2e Workbench, the Token Action HUD pf2e adapter and PDF to Foundry (pf2e) do this.
4. **Hooks are the common tool. Class patches are rare.** Only Midi-QOL and Monk's Enhanced Journal patch core or system methods through libWrapper. Midi-QOL also subclasses eight document classes.
5. **No shared rule stops two Foundry modules from doing one job.** Each Foundry module picks its own way. Token Action HUD uses a provider setting. Midi-QOL keeps a list of incompatible Foundry modules. Monk's Enhanced Journal yields to another Foundry module's flag. Dice So Nice reads a skip flag.
6. **Settings, flags, sockets and sub-types use the package id. Hook names do not.** Four Foundry modules in this survey use a hook prefix that is not the package id. Modifiers Matter uses no prefix.

## The owner's Foundry modules

### Midi-QOL (`midi-qol` 14.6.15)

- **What it adds.** 26 settings and 8 settings menus under `midi-qol`. Data in `flags.midi-qol` on actors, items, effects and chat messages. Two ChatMessage sub-types (`damage`, `note`) and two RegionBehavior sub-types in `documentTypes`. Chat cards for each attack and damage workflow. Two compendium packs for dnd5e. A socketlib socket with many GM and user calls. An API at `game.modules.get("midi-qol").api` and on `globalThis.MidiQOL`.
- **Relation to systems.** It extends dnd5e only. `relationships.systems` names dnd5e 6.0.x. `relationships.requires` names socketlib, lib-wrapper and dae (`module.json`).
- **How it changes behavior.** It registers 46 libWrapper patches. Most wrap dnd5e actor, item and roll methods, for example `rollSkill` and `calculateDamage` (`src/module/patching.ts`). One is an `OVERRIDE` on a core keyboard method. It also sets eight `CONFIG.<Document>.documentClass` slots to its own subclasses. Most of them extend the class that is already in the slot (`src/midi-qol.ts`, `src/module/patching.ts`). It listens to many core hooks and to dnd5e hooks such as `dnd5e.preApplyDamage`. It fires at least 16 hooks named `midi-qol.<Name>`. It also fires dnd5e hook names itself, for example `dnd5e.preApplyDamage`.
- **How it avoids clashes.** A TroubleShooter app keeps a hard-coded list of Foundry modules that do the same job, for example `betterrolls5e`, `quick-rolls` and `wire`. It marks them incompatible when they are active (`src/module/apps/TroubleShooter.ts`). It checks about 30 other Foundry modules by id to change its own behavior. libWrapper orders its patches against other patches. It writes dnd5e flags (`setFlag("dnd5e", ...)`) as well as its own.
- **Content import.** None. It ships sample items and effects as packs.

### Dice So Nice (`dice-so-nice` 6.4.5)

- **What it adds.** 29 settings and 4 menus under `dice-so-nice`. Flags on chat messages, for example `flags.dice-so-nice.skip`. A 3D dice canvas, a sidebar panel and keybindings. Socket messages on `module.dice-so-nice`. An API object at `game.dice3d` with `addSystem`, `addDicePreset`, `addColorset` and `showForRoll` (`module/Dice3D.js`). Here a "system" is a set of dice faces, not a Foundry system.
- **Relation to systems.** It works with any system. The manifest has no `relationships`. It reads core rolls on core chat messages only (`module/main.js`).
- **How it changes behavior.** Hooks only. It listens to `createChatMessage`, hides the card, plays the dice, then shows the card. It fires about 13 hooks, for example `diceSoNiceReady` and `diceSoNiceRollComplete`. Other packages add dice sets in `diceSoNiceReady`. The Dice Oracles module does this.
- **How it avoids clashes.** Another package sets the message flag `skip` to opt out of one roll. Before it decides to animate, it fires `diceSoNiceMessagePreProcess` with a mutable decision object. Then it fires `diceSoNiceMessageProcessed` for observers only. When a listener changes the decision in the second hook, it logs a compatibility warning (`module/main.js`).
- **Content import.** None.

### SimpleFog (`simplefog`, maintained fork)

- **What it adds.** 6 settings and 1 menu under `simplefog`. A canvas layer in `CONFIG.Canvas.layers.simplefog`, with its own scene controls and 6 keybindings. The brush history of each scene sits in scene flags under `simplefog` (`src/module/layers/MaskLayer.js`).
- **Relation to systems.** It works with any system. The manifest has no `relationships`. It reads only whether a controlled token has a player owner (`src/module/settings.js`).
- **How it changes behavior.** Hooks and a new canvas layer. No patches.
- **How it avoids clashes.** It does not touch core fog of war. It draws a separate mask layer above the map, and a setting sets the layer's z-index. Every client reads the mask from the scene flags, so no socket message is needed.
- **Content import.** None.

### Quick Insert (`quick-insert` 3.8.0)

- **What it adds.** A search window with a keybinding. 25 settings under `quick-insert`, client scope by default, which one helper registers from a table (`src/module/store/SettingsRegistry.ts`, `src/module/settings.ts`). A global `QuickInsert` object. A hook `QuickInsert:IndexCompleted`. Editor plugins for TinyMCE and ProseMirror. No flags and no packs.
- **Relation to systems.** It works with any system and bundles six system adapters (`src/systems/`): dnd5e, swade, wfrp4e, sfrpg, demonlord and pf2e. A switch on `game.system.id` loads one of them (`src/module/systemIntegration.ts`). An adapter adds document actions, for example "cast" for a pf2e spell. It also adds default search filters for each system sheet. The manifest names no system.
- **How it changes behavior.** Hooks only. It keeps its index current from core create, update and delete hooks. It adds a button to system sheets through render hooks with system sheet names, for example `renderActorSheet5eCharacter`.
- **How it avoids clashes.** It changes no shared data. It only reads documents and opens them.
- **Content import.** None. It indexes compendium entries by name and opens them.

### Speak As (`speak-as` 2.0.5)

- **What it adds.** A drop-down in the chat log to pick the speaker. One client setting `checked`. No flags, no packs and no API (`index.js`).
- **Relation to systems.** It works with any system. The manifest has no `relationships`. It reads core actors and tokens by name only.
- **How it changes behavior.** Hooks only. In the core `chatMessage` hook, it changes the speaker of the message before core sends it.
- **How it avoids clashes.** Nothing explicit. Any other listener of `chatMessage` can change the same speaker object, and the order of registration decides the result (inference from [#119](https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/research/foundry-core-seams/docs/research/2026-12-04-foundry-core-seams.md), section 4).
- **Content import.** None.

### Token Action HUD core (`token-action-hud-core` 2.1.0)

- **What it adds.** A HUD of actions for the selected token. 27 settings and 2 menus under `token-action-hud-core`. User flags for the HUD layout. A socketlib socket. 15 hooks named `tokenActionHudCore<Name>`, plus `tokenActionHudReady` and `forceUpdateTokenActionHud`.
- **Relation to systems.** It works with any system through a separate adapter package. Its manifest sets `library: true`, lists no system and requires socketlib. Alone, it shows nothing.
- **The adapter handshake.** Core fires `tokenActionHudCoreApiReady` with a base `SystemManager` class. The adapter subclasses it and sets its own `api` with `requiredCoreModuleVersion`. Then the adapter fires `tokenActionHudSystemReady`. Core refuses an adapter whose required version does not match (`module/main.mjs`, `module/core/utils.mjs`).
- **The adapter contract.** `SystemManager` has methods to override: `getActionHandler`, `getRollHandler`, `getAvailableRollHandlers`, `registerSettings`, `registerDefaults` and `registerStyles` (`module/managers/system-manager.mjs`). Other Foundry modules add "extenders" to the action and roll handlers through `callAll` hooks.
- **How it avoids clashes.** The world setting `rollHandler` names the one package that runs a roll from the HUD. Its choices are `core` plus the active Foundry modules that the adapter offers. When the named Foundry module is not active, core logs an error, falls back to `core` and saves the setting again (`getRollHandlerCore` in `system-manager.mjs`).
- **Content import.** None.

### Token Action HUD Pathfinder 2e (`token-action-hud-pf2e`)

- **What it adds.** About 10 world settings under `token-action-hud-pf2e`, for example `splitStrikes`. Default HUD groups. No socket (`"socket": false`).
- **Relation to systems.** An add-on for one system and an adapter for a library. `relationships.systems` names pf2e 8.x. `relationships.requires` names `token-action-hud-core` 2.1.x.
- **How it changes behavior.** It subclasses the core `SystemManager`. Its action handler reads pf2e actor data and calls pf2e functions such as `game.pf2e.rollItemMacro` (`scripts/action-handler.js`, `scripts/roll-handler.js`). Its roll handler list has one entry, `core`.
- **How it avoids clashes.** It adds a hero actions group only when `pf2e-hero-actions` is active (`scripts/system-manager.js`).
- **Content import.** None.

### Pf2E Modifiers Matter (`pf2e-modifiers-matter` 1.16.9)

- **What it adds.** 6 settings under `pf2e-modifiers-matter`. Highlights in the flavor text of a roll message. A hook `modifiersMatter` with the roll, the target and the modifiers that changed the outcome.
- **Relation to systems.** An add-on for pf2e and sf2e, named in `relationships.systems`. It reads the pf2e roll context in `flags.pf2e` of a chat message: the modifiers, the DC, the actor and the target.
- **How it changes behavior.** Hooks only. In `preCreateChatMessage`, it computes which modifiers changed the outcome and rewrites the message flavor with `updateSource`. It always lets the message go ahead (`scripts/pf2e-modifiers-matter.mjs`).
- **How it avoids clashes.** It changes only the flavor text of one message and never cancels it. It writes no flags.
- **Content import.** None.

### PF2e Workbench (`xdy-pf2e-workbench` 7.7.5)

- **What it adds.** More than 60 world and client settings under `xdy-pf2e-workbench`. Most boolean settings are off by default. Flags under its id on chat messages and tokens. Socket messages. 6 keybindings. Packs of macros, items and roll tables for pf2e and sf2e. Hooks `xdy-pf2e-workbench.moduleReady` and `xdy-pf2e-workbench.tokenCreateMystification`.
- **Relation to systems.** An add-on for pf2e and sf2e, named in `relationships.systems`. Its manifest also declares homebrew traits under `flags.xdy-pf2e-workbench.pf2e-homebrew`. The pf2e system reads that block from every active Foundry module and adds the traits (`src/module/system/settings/homebrew/helpers.ts` in `foundryvtt/pf2e`).
- **How it changes behavior.** Hooks only. A table maps each hook to a handler and a condition on the settings. A handler is registered only while its feature setting is on. A settings change turns handlers on or off with `Hooks.on` and `Hooks.off`, and a socket message tells the other clients (`src/module/xdy-pf2e-workbench.ts`). It listens to pf2e hooks such as `pf2e.startTurn`, `pf2e.endTurn` and `pf2e.reroll`, and to `pf2e-toolbelt.rollSave`.
- **How it avoids clashes.** Each feature is opt-in. It reads and writes flags of the `pf2e-toolbelt` Foundry module to work with it.
- **Content import.** None. It ships its own packs.

### PDF to Foundry (`pdftofoundry` 5.1.0, no readable source)

- **What it adds.** An "Import PDF" button in the settings sidebar and an import window. Five settings under `pdftofoundry`, for example `basePath` and `alwaysCreateScenes`. Flags under `pdftofoundry`. It uploads images through `FilePicker.upload` (setting and API names from the bundle).
- **Relation to systems.** An add-on for pf2e, named in `relationships.systems`. Its manifest also maps compendium art for pf2e in `flags.compendiumArtMappings`.
- **How it changes behavior.** No patches or hooks beyond `init` and two settings render hooks were visible in the bundle.
- **How it avoids clashes.** Not visible.
- **Content import.** The user picks a PDF that they own. The module accepts only the adventures that it lists, and it refuses a modified or pirated PDF (README). The import creates actors, items, scenes and journal entries in the world (package page). For each supported adventure, the module ships per-map JSON files (for example `aoa/aoa1-map3.json`). The changelog says these files hold the scene data. The note did not open them. The book text and the images come from the user's PDF.
- **Compared with the Books screen.** See [Content import](#content-import-pdf-to-foundry-and-the-books-screen).

## Foundry modules for contrast

### Monk's Enhanced Journal (`monks-enhanced-journal` 14.02)

- **What it adds.** 55 settings and 2 menus. Thirteen JournalEntryPage sub-types in `documentTypes`, for example `quest`, `shop`, `loot`, `person` and `encounter`. Core prefixes them, and the sheets register for `monks-enhanced-journal.<type>` (`registerSheetClasses` in `monks-enhanced-journal.js`). Many flags under its id. Two roll table packs of names. One socket.
- **Relation to systems.** It works with any system, with a bundled table of item paths. A switch on `game.system.id` sets the price, quantity and currency field names for nine systems (`monks-enhanced-journal.js`, around the `init` code). Shop and loot pages read item prices through those names. The manifest names no system.
- **How it changes behavior.** 18 libWrapper patches on core journal sheets, notes, tokens and scenes. Two are `OVERRIDE`. Many core hooks. It also fires core hook names itself, for example `renderJournalSheet`, so that other Foundry modules see its sheets.
- **How it avoids clashes.** When a journal entry has `flags.forien-quest-log`, it does not open its own sheet and leaves the entry to Forien's Quest Log. It checks about 15 other Foundry modules by id, for example `item-piles` and `polyglot`.
- **Content import.** None. It reacts to `updateWorldTime` to move a day and night display.

### Forien's Quest Log (`forien-quest-log` 0.9.0)

- **What it adds.** 18 settings. A quest is a core JournalEntry. The quest data is one JSON value in `flags.forien-quest-log.json` (`src/model/Quest.js`). A quest log window, a quest tracker, scene controls and keybindings. Typed socket messages on `module.forien-quest-log`, for example `questRewardDrop` (`src/control/Socket.js`). A public API on the module object. Hooks named `ForienQuestLog.<Area>.<name>`.
- **Relation to systems.** It works with any system. The manifest names no system. A reward of type `item` keeps a copy of the item data. The player drags it onto a sheet, and core and the system handle the drop.
- **How it changes behavior.** Hooks only. No patches.
- **How it avoids clashes.** It stores all its data under its own flag and reads no system data.
- **Content import.** None. It ships macro packs.

### Better Roll Tables (`better-rolltables` 14.0.0, maintained fork)

- **What it adds.** 22 settings. Table types (loot, story, harvest, better) as a flag `table-type` under its id. Four roll table sheets that the user can pick. Chat cards for results. Its own socket service on the core query registry, with the same calls as socketlib. It refuses a query name that is already registered (`src/scripts/socket/module-socket.js`). An API at `game.modules.get("better-rolltables").api`. Hooks `better-rolltables.ready`, `better-rolltables.preGrantRollTables` and `better-rolltables.grantRollTables`.
- **Relation to systems.** It works with any system through a broker Foundry module. `relationships.requires` names `item-piles`. It reads and changes item quantity and currency through `game.itempiles.API` (for example `addCurrencies` and `QUANTITY`). It also keeps folders for dnd5e, pf1, pf2e, sfrpg and sw5e beside a generic one (`src/rolltables/systems/`). Two of its packs are for dnd5e only.
- **How it changes behavior.** Its own table class calls the core table draw with a marker. It registers no libWrapper patch today. The patch list is empty and the old `RollTable.prototype.draw` patch is commented out (`src/scripts/wrappers.js`, `src/rolltables/hooks/init.js`).
- **How it avoids clashes.** Its sheets are not the default. The user picks a BRT sheet for each table. It leaves item and currency rules to Item Piles and its adapter for the active system.
- **Content import.** None.

### socketlib (`socketlib` 1.1.3)

- **What it adds.** A function call between clients. A package calls `socketlib.registerModule(id)` or `registerSystem(id)` in the `socketlib.ready` hook. Then it registers named functions and calls them with `executeAsGM`, `executeAsUser` or `executeForEveryone` (`README.md`, `src/socketlib.js`).
- **Relation to systems.** A library for any package. `library: true` in the manifest. The Foundry KB says that a library Foundry module loads before other packages and has no user features ([KB-MOD]).
- **How it changes behavior.** It listens on the core socket channel `module.<id>` or `system.<id>` of the package that registers.
- **How it avoids clashes.** A second `registerModule` with the same id returns the first socket. A second function with the same name is ignored with a warning, and the first one stays. Exactly one client runs an `executeAsGM` call: the core `game.users.activeGM`. With no GM connected, the call fails with an error.
- **Content import.** None.

### Ginger Tea Solo Variations (`jd-gtsv`)

- **What it adds.** An oracle panel, a quick oracle button and keybindings. Three world settings: the current chaos factor, the last odds and the panel position. Core rolls with chat messages (`src/oracle.mjs`, `src/uipanel.mjs`).
- **Relation to systems.** It works with any system. It reads no system data.
- **How it changes behavior.** Hooks only (`init`, `i18nInit`, `ready`, settings hooks).
- **How it avoids clashes.** Its chaos factor is its own setting. Mythic GME Tools keeps a separate chaos factor in its own setting ([#120](https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/research/foundry-systems-and-modules/docs/research/2026-12-04-foundry-systems-and-modules.md)). Nothing links the two values.
- **Content import.** None. The oracle numbers are in the code.

### Dice Oracles (`dice-oracles`)

- **What it adds.** A scene control, a keybinding, two settings and chat messages for yes or no answers (`scripts/DiceOracles.js`).
- **Relation to systems.** It works with any system. `relationships.systems` is an empty list. One branch reshapes the chat card for the `shadowdark` system.
- **How it changes behavior.** Hooks only. It adds its own dice colors to Dice So Nice in `diceSoNiceReady`, when Dice So Nice is active.
- **How it avoids clashes.** Nothing explicit.
- **Content import.** None.

### Inspiration Oracles (`inspiration-oracles`, Foundry 0.7.9, last change 2021)

- **What it adds.** One roll table pack. Its script file has seven lines with empty `init` and `ready` handlers.
- **Relation to systems.** Any system. A pure content pack.
- **Content import.** None. The note did not open the pack.

## Content import: PDF to Foundry and the Books screen

| Question | PDF to Foundry | Harness Books screen and `solo-ose-import` |
|---|---|---|
| Input | One PDF of a supported Paizo adventure | The OSE booklet PDFs, or a folder of them |
| Recognition | A list of supported adventures. Refuses modified PDFs | Page count, cover title and front-page text. Refuses tomes and other printings |
| What the tool ships | Code, plus per-map scene JSON for each adventure | Code and the rule index only. No book data |
| Output | Documents in the world: actors, items, scenes, journals. Images in the user data folder | Markdown in the rules library, outside the campaign |
| Fixes | New release of the Foundry module | `overrides.json` that each import applies again |
| Where it runs | Inside one world, from the settings sidebar | The Books screen of the harness, for every campaign |
| System scope | pf2e only | One importer row for each book family (`builtin_importers`) |

Both tools need the user's own book. PDF to Foundry ships authored layout data for each map, and the harness ships none. The per-map JSON is the nearest Foundry match to a per-module conversion script that writes against `docs/dungeon-schema.md`.

## Kinds of Foundry module in this survey

The Foundry KB names four kinds: content, interface, functionality and translation ([KB-MOD]). The code shows a second axis: what the Foundry module needs from the system.

| Kind | Foundry modules | How it reaches system data | Harness plugin kind |
|---|---|---|---|
| Any system, core data only | Dice So Nice, SimpleFog, Speak As, Forien's Quest Log | None | None. These are web app features or records |
| Any system, oracle or table | Ginger Tea, Dice Oracles, Mythic GME Tools ([#120](https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/research/foundry-systems-and-modules/docs/research/2026-12-04-foundry-systems-and-modules.md)) | None | Generator |
| Any system, bundled adapters | Quick Insert, Monk's Enhanced Journal | Switch on `game.system.id` in the Foundry module | None for the UI. Generator for the shop and loot pages |
| Any system, broker | Better Roll Tables | Item Piles and its system adapter | Generator, with a ruleset adapter |
| Any system, adapter packages | Token Action HUD core | A separate adapter registers a subclass | None |
| Adapter for one system | Token Action HUD pf2e | System data and functions | None |
| Add-on for one system | Midi-QOL, Modifiers Matter, PF2e Workbench | System data, system hooks, patches | None |
| Library | socketlib, libWrapper ([#120](https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/research/foundry-systems-and-modules/docs/research/2026-12-04-foundry-systems-and-modules.md)), Token Action HUD core | Not applicable | None |
| Content pack | Inspiration Oracles, the owner's adventure packs | Packs for one system or none | Module, when the pack is an adventure |
| Content importer for one system | PDF to Foundry | Writes system documents | None. The harness uses a book importer |

### Where a Foundry kind fits no harness plugin kind

- **Add-on for one system.** The harness has one ruleset for each campaign and no plugin that extends it. Midi-QOL, Modifiers Matter and Workbench change how one Foundry system rolls, reports or automates. In the harness, that work goes in the ruleset itself or in a campaign setting of the ruleset.
- **Adapter package.** The harness has no plugin whose only job is to fit one generator to one ruleset. Token Action HUD pf2e and the Item Piles adapters are this kind.
- **Library.** The harness runs in one process, and the engine is the only writer of state (ADR 0001). It needs no socket library or patch broker.
- **Interface and table tools.** Dice So Nice, SimpleFog, Speak As and Quick Insert change the table, not the game. In the harness, these are web app features or table preferences.
- **Journal and quest tools.** Monk's Enhanced Journal and Forien's Quest Log keep story data. In the harness, records in the vault do this job.
- **Content importer.** The harness has a `BookImporter` seam (`harness/books.py`), not a plugin kind.

## What this means for Phase 3

These are observations, not decisions.

### #129 Generator contract

- The Foundry modules that work with any system read only core data: rolls, chat messages, roll tables, settings and their own flags. The oracle modules (Ginger Tea, Dice Oracles, Mythic GME Tools) need nothing from the system.
- A Foundry module that needs system data uses an adapter. Quick Insert and Monk's Enhanced Journal bundle the adapter. Better Roll Tables gets it from a broker, Item Piles. Token Action HUD gets it from a separate package. The bundled table of field names in Monk's Enhanced Journal duplicates the Item Piles adapters.
- A Foundry system can also read data that a Foundry module declares in its own manifest. pf2e reads `flags.<id>.pf2e-homebrew` from each active Foundry module, and dnd5e does the same ([#120](https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/research/foundry-systems-and-modules/docs/research/2026-12-04-foundry-systems-and-modules.md)). The data goes from the add-on to the system, and the system owns the merge.
- An oracle Foundry module keeps its state, for example a chaos factor, in a world setting under its id. Two oracles keep two separate values.
- **Ironsworn check.** An oracle generator reads no item or coin field, so it works with an Ironsworn ruleset unchanged. A loot generator like Better Roll Tables needs the ruleset's item record and currency. With Ironsworn, the ruleset declares no currency, and the generator gives only item records.

### #124 Event vocabulary and the one-responder rule

- Foundry modules add many events, and they use both dispatch modes. Workbench and Midi-QOL listen to system events (`pf2e.startTurn`, `dnd5e.preApplyDamage`). Midi-QOL and Monk's Enhanced Journal also fire events with system or core names.
- Dice So Nice splits one decision into two events: a decide event with a mutable answer, then an observe event. It warns when an observer changes the answer.
- Modifiers Matter and Speak As change a message in a pre-create event. When two Foundry modules change one field, the order of registration decides the result.
- Workbench registers a handler only while its feature setting is on. With the feature off, the handler does not exist, so it cannot answer.
- Token Action HUD lets Foundry modules add "extenders" through `callAll` events. All extenders run. Only the roll handler has one responder, and a setting picks it.
- **Ironsworn check.** An Ironsworn ruleset fires its own events, for example a move result. A generator listens to them by name. No engine change is needed when the event names carry the plugin prefix.

### #125 Provider setting

- Token Action HUD `rollHandler` is a provider setting. Its choices are `core` plus the active Foundry modules that can answer. When the chosen Foundry module is not active, it falls back to `core` and saves the setting again.
- Midi-QOL uses a list in place of a setting. It names the Foundry modules that do its job and reports them as incompatible.
- Monk's Enhanced Journal yields to a data marker. An entry with Forien's Quest Log flags goes to that Foundry module.
- Dice So Nice gives each message a `skip` flag, so another package opts out one roll at a time.
- socketlib picks one GM client (`game.users.activeGM`) for a GM call, and fails when no GM is connected.
- Better Roll Tables does not choose a provider for items. It requires one broker, Item Piles, and Item Piles picks the adapter by `game.system.id`.
- **Ironsworn check.** A provider setting names a plugin for each question, for example "who answers a yes or no question". With Ironsworn, the setting lists the Ironsworn oracle generator and Mythic GME, and the player picks one.

### #126 Name rule

- Core forces the package id for settings, flags, socket channels and module sub-types. Every Foundry module in this survey follows it. Midi-QOL sub-types and Monk's Enhanced Journal sub-types get the core prefix (`monks-enhanced-journal.quest`).
- Hook names are free text. This survey found these forms:

  | Foundry module | Package id | Hook form |
  |---|---|---|
  | Midi-QOL | `midi-qol` | `midi-qol.<Name>` |
  | Dice So Nice | `dice-so-nice` | `diceSoNice<Name>`, and one `dice-so-nice.<name>` |
  | Token Action HUD core | `token-action-hud-core` | `tokenActionHudCore<Name>` |
  | Quick Insert | `quick-insert` | `QuickInsert:<Name>` |
  | Forien's Quest Log | `forien-quest-log` | `ForienQuestLog.<Area>.<name>` |
  | Better Roll Tables | `better-rolltables` | `better-rolltables.<name>` |
  | PF2e Workbench | `xdy-pf2e-workbench` | `xdy-pf2e-workbench.<name>` |
  | Modifiers Matter | `pf2e-modifiers-matter` | `modifiersMatter`, no prefix |
  | socketlib | `socketlib` | `socketlib.ready` |

- Foundry modules write other packages' flags. Midi-QOL writes `flags.dnd5e`, and Workbench writes `flags.pf2e-toolbelt`. Core does not stop this.
- socketlib keeps the first function of a name and ignores the second with a warning. The harness registry raises `PluginError` for a second command of one name (`registry.py`). The harness is stricter than Foundry here.
- **Ironsworn check.** The Ironsworn ruleset uses short names, because a campaign has one ruleset. An Ironsworn oracle generator uses its plugin name as the prefix, so its names cannot clash with Mythic GME names.

## Not confirmed

- What core does with `relationships.systems` at run time, for example whether a Foundry module that names pf2e loads in a dnd5e world. The KB example shows the field but does not state the effect.
- Token Action HUD core uses `relationships.optional` and `relationships.flags.optional`. The KB documents neither field.
- What Token Action HUD core does when two adapter packages are active. Each adapter fires `tokenActionHudSystemReady`, and the code shows no guard. The note did not run it.
- PDF to Foundry behavior comes from its README, changelog, package page, manifest and the names in its bundle. Its code is obfuscated.
- The PDF to Foundry claim that the per-map JSON holds scene data comes from its changelog only.
- Midi-QOL has GitHub license detection "NOASSERTION". Its `LICENSE` file is the MIT text.
- The setting counts come from a text search of the source. A helper that registers settings in a loop can hide some (Workbench, Quick Insert).

## Sources

| Tag | Foundry module | Repo, commit | License |
|---|---|---|---|
| MIDI | Midi-QOL 14.6.15 | [tposney/midi-qol](https://github.com/tposney/midi-qol) `9ee546da` | MIT (`LICENSE`) |
| DSN | Dice So Nice 6.4.5 | [riccisi/foundryvtt-dice-so-nice](https://gitlab.com/riccisi/foundryvtt-dice-so-nice) `b365efc7` | AGPL-3.0 |
| FOG | SimpleFog | [mclemente/simplefog](https://github.com/mclemente/simplefog) `9020f8dd`, fork of [VanceCole/simplefog](https://github.com/VanceCole/simplefog) | MIT |
| QI | Quick Insert 3.8.0 | [fvtt-modules-lab/quick-insert](https://gitlab.com/fvtt-modules-lab/quick-insert) `c153c395` | Foundry VTT limited license for module development |
| SPEAK | Speak As 2.0.5 | [hktrpg/foundryVTT-speak-as](https://github.com/hktrpg/foundryVTT-speak-as) `f6dec4f9` | GPL-3.0 |
| TAHC | Token Action HUD Core 2.1.0 | [Larkinabout/fvtt-token-action-hud-core](https://github.com/Larkinabout/fvtt-token-action-hud-core) `ec6457e9` | CC BY 4.0 (README) |
| TAHP | Token Action HUD Pathfinder 2e | [Larkinabout/fvtt-token-action-hud-pf2e](https://github.com/Larkinabout/fvtt-token-action-hud-pf2e) `d23b71ad` | CC BY 4.0 (`package.json`) |
| MM | Pf2E Modifiers Matter 1.16.9 | [shemetz/pf2e-modifiers-matter](https://github.com/shemetz/pf2e-modifiers-matter) `c153caf9` | MIT |
| WB | PF2e Workbench 7.7.5 | [xdy/xdy-pf2e-workbench](https://github.com/xdy/xdy-pf2e-workbench) `019d8adc` | Apache-2.0 (code). Packs and assets under other terms |
| P2F | PDF to Foundry 5.1.0 | [fryguy1013/pdftofoundry](https://github.com/fryguy1013/pdftofoundry) `0da3473b`, [package page](https://foundryvtt.com/packages/pdftofoundry), [site](https://pdftofoundry.burntpopcorn.net/) | CC BY-ND 4.0, all rights reserved. Obfuscated build |
| MEJ | Monk's Enhanced Journal 14.02 | [ironmonk108/monks-enhanced-journal](https://github.com/ironmonk108/monks-enhanced-journal) `c9c4e25b` | GPL-3.0 |
| FQL | Forien's Quest Log 0.9.0 | [Forien/foundryvtt-forien-quest-log](https://github.com/Forien/foundryvtt-forien-quest-log) `cf80921c` | MIT |
| BRT | Better Roll Tables 14.0.0 | [p4535992/foundryvtt-better-rolltables](https://github.com/p4535992/foundryvtt-better-rolltables) `82d5af93`, fork of [ultrakorne/better-rolltables](https://github.com/ultrakorne/better-rolltables) | MIT |
| SOCK | socketlib 1.1.3 | [farling42/foundryvtt-socketlib](https://github.com/farling42/foundryvtt-socketlib) `0bfc1dfc` | MIT |
| GTSV | Ginger Tea Solo Variations | [DC23/jd-gtsv](https://github.com/DC23/jd-gtsv) `7b9237d8` | MIT |
| DO | Dice Oracles | [luizrcb/dice-oracles](https://github.com/luizrcb/dice-oracles) `3d4f42be` | MIT |
| IO | Inspiration Oracles | [Swimminschrage/foundryvtt-oracles](https://github.com/Swimminschrage/foundryvtt-oracles) `6d00c1b9` | MIT |
| PF2E | pf2e homebrew reader | [foundryvtt/pf2e](https://github.com/foundryvtt/pf2e) `src/module/system/settings/homebrew/helpers.ts` | Apache-2.0 |
| KB-MOD | Foundry KB, Introduction to Module Development | https://foundryvtt.com/article/module-development/ | Foundry docs |
