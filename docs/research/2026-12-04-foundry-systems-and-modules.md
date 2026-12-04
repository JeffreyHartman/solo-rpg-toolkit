# What Foundry systems and modules define on top of core

Date: 2026-12-04

Ticket: [Research: what Foundry systems and modules define on top of core (#120)](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/120)

Map: [Phase 3 map: Engine seams, on the Foundry split (#118)](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/118)

Question: for items, currency, time, events and names, what do real Foundry systems and
modules define? What does that show about the line between the engine and a plugin?

## Method and limits

- The note reads code and data schemas only. It copies no code and no book text. It
  quotes field names, setting keys and hook names as facts about each schema.
- Installed systems: OSE 3.5.0, pf2e 8.7.2 and Cairn 0.28, in `~/foundrydata/Data/systems/`.
  The OSE and Cairn bundles ship source maps. The note reads the original source files
  from those maps. The pf2e bundle has no source map. The note reads its public repo
  (`foundryvtt/pf2e`, branch `v14-dev`) and checks hook names against the installed bundle.
- Public repos, read through the GitHub API on 2026-12-04, are these: `foundryvtt/dnd5e` (6.1.2),
  `ben/foundry-ironsworn` (1.28.5), `fantasycalendar/FoundryVTT-ItemPiles` (100.0.0),
  `vigoren/foundryvtt-simple-calendar` (2.4.18), `rayners/fvtt-seasons-and-stars`
  (0.26.0), `Sayshal/Calendaria`, `saif-ellafi/foundryvtt-mythic-gme` (2.13.0) and
  `ruipin/fvtt-lib-wrapper` (1.13.5.1). The [Sources](#sources) list gives each license.
- Simple Calendar stops at Foundry v12. Its last push is May 2025. For v13 and v14 the
  note reads two successors: Seasons & Stars (v13) and Calendaria (v14).
- The note does not read the installed content modules (`classicfantasycompendium`,
  `ose-advancedfantasytome`) or any compendium pack.
- No claim needs a running Foundry world. Each claim comes from source code.
- Foundry core belongs to the parallel ticket #119. This note names a core feature only
  where a system or module uses it.
- Words: "Foundry module" means a Foundry package. "Module" alone means the harness
  plugin kind from `GLOSSARY.md`. "Scene" means the Foundry document, and "Mythic scene"
  means the Mythic unit.

## Summary

1. **Every system defines its own item types and fields. Core gives only the container.**
   OSE, pf2e, dnd5e and Cairn all store quantity, weight and price under different paths
   and names. No two systems agree on one path. Item Piles needs a per-system adapter to
   find them.
2. **A system decides where coins live, and the four systems choose three places.** OSE
   and pf2e store coins as items. dnd5e stores a map of denominations on the actor and
   on containers. Cairn stores one `gold` number on the actor. Ironsworn has no coins.
3. **Shared party gear is a system choice.** dnd5e and pf2e add a group or party actor
   that owns items. Cairn adds a container actor. Ironsworn adds a `shared` actor with a
   supply meter. OSE has no shared holder. Its party is only a flag on each character.
4. **Core counts seconds. Systems and Foundry modules give the seconds a meaning.** dnd5e
   turns a time change into counts of midnights, sunrises and sunsets. It recovers
   item uses from those counts. pf2e expires effects and syncs darkness. OSE and Ironsworn read no
   world time at all. They count rounds in combat only, or progress on tracks.
5. **"One responder" is solved by a slot or a setting, not by a rule.** Simple Calendar
   asks the GM to pick who owns world time. dnd5e lets a Foundry module replace or clear
   one config slot for its calendar. libWrapper orders and reports clashes between
   patches. Two v14 calendars both write the core calendar slot, and I found no check
   between them.
6. **Package ids prefix almost everything, but hook names vary.** Settings and flags
   always use the package id. Hook names use the id with a dot, a colon, a dash, or a
   camel-case join. One package can mix two forms.

## Systems

### OSE (installed, `~/foundrydata/Data/systems/ose`)

- **Items.** Item types are `item`, `weapon`, `armor`, `spell`, `ability` and
  `container` (`template.json`), plus `class` and `race`
  (`system.json`, `src/module/item/data-models.ts`). A physical item has `quantity.value`,
  `quantity.max`, `weight`, `cost`, `itemslots` and `containerId`
  (`src/module/item/data-model-item.ts`). A container lists `itemIds`, and its contents
  are the actor's items whose `containerId` names it (`data-model-container.ts`). Only an
  actor carries an item. Five encumbrance rules exist as data model classes, and a world
  setting picks one (`encumbranceOption` in `src/module/settings.ts`).
- **Party.** The party is the set of `character` actors with the flag `party` set to true
  under the system id (`src/module/party/party.js`). No actor holds shared gear.
- **Currency.** Coins are items. An item counts as coins or gems when `treasure` is true
  and a tag or its name matches a coin (`isCoinsOrGems` in `data-model-item.ts`). OSE
  registers gold as an item currency with Item Piles (`src/module/fvttModuleAPIs.js`).
- **Time.** OSE reads no world time. It extends core combat with group and individual
  initiative, and re-rolls at each new round (`src/module/combat/combat.ts`). No code
  counts dungeon turns.
- **Events.** OSE listens to core hooks for chat, sheets, combat and actor updates
  (`src/ose.js`). It adds four hooks: `ose-setup-encumbrance` (Foundry modules add
  encumbrance rules), `ose.preSpendSpell` (a false answer cancels), `ose.preApplyStartingHp`
  and `OSE.Party.showSheet`. It listens to `item-piles-ready` to register itself.
- **Names.** Settings use `game.system.id`. The flag is `flags.ose.party`. Hook names mix
  three forms: `ose-...`, `ose.<name>` and `OSE.<Area>.<name>`.

### pf2e (installed, `~/foundrydata/Data/systems/pf2e`, and `foundryvtt/pf2e`)

- **Items.** `template.json` lists 25 item types. The physical template has `quantity`,
  `bulk.value`, `price.value` (a map of coins), `equipped.carryType`, `containerId`,
  `size`, `hp`, `hardness` and `identification`. Carry types include `worn`, `held`,
  `stowed` and `dropped`. The system computes bulk, not weight
  (`src/module/item/physical/data.ts`).
- **Party.** A `party` actor lists members by UUID in `details.members`
  (`src/module/actor/party/data.ts`). It owns physical items only, and any member's
  owner can update it (`allowedItemTypes` and `canUserModify` in
  `src/module/actor/party/document.ts`). A world setting `activeParty` names the active
  party. A `loot` actor type holds loose treasure.
- **Currency.** Coins are `treasure` items with `category` `coin`
  (`src/module/item/treasure/data.ts`). A helper class sums them by denomination
  (`src/module/item/physical/coins.ts`).
- **Time.** pf2e ships a world clock app. It stores an epoch, `worldCreatedOn`, in the
  setting `worldClock`, and adds core world seconds to it
  (`src/module/apps/world-clock/app.ts`). On `updateWorldTime` it refreshes effect
  durations and syncs scene darkness (installed `pf2e.mjs`). Combat has its own turns.
- **Events.** pf2e adds `pf2e.systemReady`, `pf2e.startTurn`, `pf2e.endTurn`,
  `pf2e.restForTheNight`, `pf2e.damageRoll`, `pf2e.preReroll` and `pf2e.reroll`
  (installed `pf2e.mjs`).
- **Names.** Settings use `SYSTEM_ID` (`pf2e`) and group keys with dots, for example
  `automation.actorsDeadAtZero` (`src/module/system/settings/index.ts`). Flags sit under
  `flags.pf2e`. Hooks use `pf2e.<name>`.

### dnd5e (`foundryvtt/dnd5e`)

- **Items.** `system.json` lists 15 item types under `documentTypes`. The physical template
  has `container` (a reference to another item), `quantity`, `weight.value`,
  `weight.units`, `price.value` and `price.denomination`
  (`module/data/item/templates/physical-item.mjs`). A `container` item has `capacity`
  (count, volume, weight) and finds its contents by that reference, at any depth
  (`module/data/item/container.mjs`).
- **Party.** A `group` actor lists `members` as actor references and holds items and
  currency (`module/data/actor/group.mjs`, `templates/group.mjs`). It also has a travel
  pace and a `primaryVehicle`. An `encounter` actor type exists too.
- **Currency.** A `currency` map of denominations to numbers sits on the actor, the group
  and every container (`module/data/shared/currency.mjs`). The config lists the
  denominations. A setting `currencyWeight` makes coins count toward weight.
- **Time.** dnd5e uses core world time. When time changes, it adds counts of `midnights`,
  `middays`, `sunrises` and `sunsets` to the hook options under `options.dnd5e.deltas`
  (`module/data/calendar/calendar-data.mjs`). A second handler, added late at `ready`,
  maps those counts to recovery periods and restores item uses (`dnd5e.mjs`,
  `calendarDeltasRecoveryMapping` in `module/config.mjs`). The late order lets Foundry
  modules add their own counts first. A rest can advance the clock by its duration
  (`module/documents/actor/actor.mjs`). A `timePassed` chat message type records it.
  dnd5e ships calendar data for three settings worlds and a calendar HUD.
- **Events.** dnd5e calls 56 `dnd5e.*` hooks with `callAll` and 22 `dnd5e.pre*` hooks with
  `call`, where a false answer cancels the action. Examples: `dnd5e.preRollAttack`,
  `dnd5e.postRollAttack`, `dnd5e.groupRestCompleted`.
- **Names.** Settings, flags and hooks all use `dnd5e`. Region behaviors use
  `dnd5e.<name>` as sub-type names. A Foundry module can declare data for the system in
  its own manifest under `flags.dnd5e`: factions, source books and spell lists. dnd5e
  reads it at start (`module/module-registration.mjs`).

### Cairn (installed, contrast)

- **Items.** Item types are `item`, `weapon`, `armor`, `spellbook` and `object`. Each item
  has `quantity`, `cost`, `uses`, and the flags `bulky`, `weightless` and `equipped`
  (`scripts/data/item/templates.mjs`). Slots replace weight: a bulky item takes two
  slots (`scripts/data/actor/inventory.mjs`).
- **Party and containers.** A container is an actor, not an item. The `container` actor
  has `slots`, `keeper`, `cost` and `gold` (`scripts/data/actor/container-data.mjs`). A
  character lists the UUIDs of its containers in `containers`. A pack mule or a bank
  vault fits this shape. No party actor exists.
- **Currency.** One integer `gold` on the character and on the container. A setting turns
  gold into slots at a threshold.
- **Time, events, names.** No world time. Cairn adds no hooks. Settings use the id
  `cairn` and dashed keys, for example `use-gold-threshold`.

### foundry-ironsworn (`ben/foundry-ironsworn`)

- **Items.** Item types are `asset`, `progress`, `ledger-entry`, `bondset`, `sfmove`,
  `delve-theme` and `delve-domain` (`system/template.json`). No item has quantity,
  weight or price. An asset has `category`, `abilities`, `conditions`, `fields` and an
  optional condition meter `track` (`src/module/item/subtypes/asset.ts`). An asset sits
  on the character like any item.
- **Actors.** Actor types are `character`, `shared`, `treasury`, `foe`, `site`,
  `starship` and `location`. The `shared` actor has `supply` and `hold` meters
  (`src/module/actor/subtypes/shared.ts`).
- **Currency.** None. See [Ironsworn in detail](#ironsworn-in-detail).
- **Time.** No world time. Progress items carry a progress track and an optional clock
  of 4 to 12 segments (`src/module/item/subtypes/progress.ts`).
- **Events.** It adds `ironswornAssets` and `ironswornOracles`, which let a Foundry module
  change the asset and oracle lists, and `ironswornOracleTreesReady`
  (`src/module/features/customassets.ts`, `customoracles.ts`).
- **Names.** Settings and flags use `foundry-ironsworn`, with dashed keys such as
  `shared-supply`. Hooks use a camel-case `ironsworn` prefix, not the package id.

## Foundry modules

### Item Piles (`fantasycalendar/FoundryVTT-ItemPiles`)

- **Items.** Item Piles defines no item type. A pile is an actor with its config in
  `flags.item-piles.data`. Item data sits in `flags.item-piles.item`
  (`src/constants/constants.js`). Pile types include merchants and vaults.
- **Per-system adapter.** Item Piles keeps adapter files for 39 systems, some with one
  file for each system version, in `systems/`. Each adapter names the actor type for new piles and the paths to
  item quantity and price. It also names the item types to hide, the fields that make
  two items stack, and the currencies (`src/systems.js`). A system can also register its own
  adapter with `addSystemIntegration` (`src/API/api.js`). OSE does this. The repo has no
  Ironsworn adapter.
- **Currency.** An adapter currency is either an `attribute` (a number on the actor) or an
  `item`. The dnd5e adapter uses attributes. The pf2e and OSE adapters use items
  (`systems/dnd5e-4.0.0.js`, `systems/pf2e.js`, `systems/ose.js`).
- **Time.** Merchants have opening times. A plugin reads Simple Calendar on
  `updateWorldTime` to check them (`src/plugins/simple-calendar.js`).
- **Events.** It adds 87 hooks named `item-piles-<name>`, for example
  `item-piles-preTransferEverything` (`src/constants/constants.js`). A `pre` hook that
  returns false cancels the action. It patches core methods through libWrapper
  (`src/libwrapper.js`) and requires `socketlib` and `lib-wrapper` (`module.json`).
- **Names.** The id `item-piles` prefixes flags, settings and hooks.

### Calendar modules

**Simple Calendar** (`vigoren/foundryvtt-simple-calendar`, Foundry v10 to v12):

- **Time.** It stores dates through core world seconds. A world setting picks one of four
  integration modes (`GameWorldTimeIntegrations` in `src/constants.ts`):
  - `none`: it does not touch world time.
  - `self`: it owns world time and ignores changes from other Foundry modules. Combat
    rounds still advance it.
  - `third-party`: it only shows the time. Another Foundry module changes it.
  - `mixed`: both it and others change world time.
- **One responder among GMs.** When several GMs connect, one becomes the "primary GM" by
  a socket exchange and a timeout. Only that client runs the clock
  (`src/classes/sockets/primary-socket.ts`).
- **Events and names.** It adds `simple-calendar-init`, `simple-calendar-ready`,
  `simple-calendar-date-time-change`, `simple-calendar-clock-start-stop` and
  `simple-calendar-primary-gm`. Notes are journal entries with data in
  `flags.foundryvtt-simple-calendar.noteData`.

**Seasons & Stars** (`rayners/fvtt-seasons-and-stars`, v13):

- It sets the core calendar class slot `CONFIG.time.worldCalendarClass` to its own class
  (`packages/core/src/core/foundry-calendar-integration.ts`). Time stays in core seconds.
- It calls `seasons-stars:registerCompatibility`, so a system or Foundry module can add
  adapters to its registry (`compatibility-manager.ts`). A pf2e pack reads the pf2e
  `worldCreatedOn` epoch so that both clocks agree (`packages/pf2e-pack/src/pf2e-pack.ts`).
- Calendar packs are separate Foundry modules with ids that start `seasons-and-stars-`.
- Hook names mix `seasons-and-stars.ready` and `seasons-stars:<name>`.

**Calendaria** (`Sayshal/Calendaria`, v14):

- It also sets `CONFIG.time.worldCalendarClass` (`scripts/calendar/calendar-manager.mjs`).
  It imports data from Simple Calendar, Seasons & Stars and Simple Timekeeping.
- Hooks use `calendaria.<name>` (`HOOKS` in `scripts/constants.mjs`).
- I found no code in Seasons & Stars or Calendaria that detects the other one. Both write
  the same core slot, so the last one to load wins.

### Mythic GME Tools (`saif-ellafi/foundryvtt-mythic-gme`)

- **State.** The chaos factor is a world setting, `currentChaos`, with `minChaos` and
  `maxChaos` beside it. Other settings name the roll tables to use.
- **Lists.** The threads list and the characters list are core roll tables. The module
  finds or makes them by name in a folder for Mythic lists
  (`src/logic/mgme-core-2e.js`, `src/utils/mgme-chat-journal.js`).
- **Time.** No world time and no Mythic scene count. A scene check is one roll against the
  chaos factor. Results go to chat messages, and an option copies them to a journal.
- **Events.** It listens only to `ready` and to Dice So Nice. It adds no hooks.
- **Names.** Settings and flags use `mythic-gme-tools`. Item, currency and party data do
  not apply.

### libWrapper (`ruipin/fvtt-lib-wrapper`)

- **What it does.** A Foundry module patches a core method with
  `libWrapper.register(package_id, target, fn, type)` (`README.md`, section 1.3.3.1).
- **Wrapper types.** `LISTENER` runs before the method and is not in the chain. `WRAPPER`
  always calls the next function. `MIXED` decides whether to call it. `OVERRIDE` never
  calls it. Wrappers run in that type order. A second `OVERRIDE` on one method throws an
  error, unless the GM gives that package priority (`README.md`, section 1.3.1).
- **Clash handling.** It detects most conflicts at launch and names the packages. The GM
  sets package priorities. It fires `libWrapper.ConflictDetected` and
  `libWrapper.OverrideLost`.
- **Names.** Every wrapper names its package id. Hooks use `libWrapper.<Name>`.

## Ironsworn in detail

- **No coins.** foundry-ironsworn has no currency field anywhere. Debt is an impact on
  the character, `indebted`, which is a checkbox (`character.ts`). The `treasury`
  actor from Sundered Isles holds a ship, a commander and an upkeep note. Its
  `ledger-entry` items hold rows of five value boxes (`treasury.ts`, `ledger-entry.ts`).
  These are tracks and notes, not coin counts.
- **Supply as a track.** `supply` is a condition meter on the character, with a range of
  0 to 5 by default (`MeterField` in `src/module/fields/MeterField.ts`). The world setting
  `shared-supply` is on by default. With it on, a change to supply writes the same value
  to every `character` and `shared` actor (`updateGlobalAttribute` in
  `src/module/helpers/settings.ts`). The party has one supply value, copied to each
  holder, not a shared pool on one actor.
- **Assets.** An asset is an item on the character. It has no quantity or weight. It has
  abilities to mark, an optional meter (for example a companion's health) and free
  fields.
- **Time.** Ironsworn reads no world time. A journey is a progress track on a `progress`
  item, and the progress type list names Journey, Vow, Combat, Delve, Scene Challenge
  and Bonds (`src/module/item/types.d.ts`). Clocks of 4 to 12 segments sit on progress
  items and on asset abilities. A Foundry scene is a map. It is not a story scene.
- **Item Piles.** Item Piles has no Ironsworn adapter, and Ironsworn registers none.

## How packages avoid both answering one question

| Question | Who answers | How the clash is avoided |
|---|---|---|
| Who changes world time | Simple Calendar or another Foundry module | GM picks an integration mode |
| Which client runs the clock | One GM | Primary GM election by socket |
| Which calendar class core uses | Last Foundry module to load | Nothing. Seasons & Stars and Calendaria both write the slot |
| Which calendar HUD dnd5e shows | `CONFIG.DND5E.calendar.application` | A Foundry module replaces or clears the slot. dnd5e then disables its own option (`applications/settings/calendar-settings.mjs`) |
| What happens on a time change in dnd5e | dnd5e, after Foundry modules | dnd5e adds its handler late, so Foundry modules add counts first |
| Which encumbrance rule OSE uses | One world setting | Foundry modules add options at `ose-setup-encumbrance`, the GM picks one |
| Where Item Piles finds quantity and price | One adapter per system id | The adapter for `game.system.id`, or the one the system registers |
| Who patches one core method | All wrappers, in type order | libWrapper orders them, detects clashes, GM sets priority |
| Whether an action goes ahead | Any listener of a `pre` hook | A false answer cancels (`dnd5e.pre*`, `ose.preSpendSpell`, `item-piles-pre*`) |

No system or Foundry module in this set has a general rule for "one responder". Each one
solves its own question with a config slot, a setting, or an order of handlers.

## Names

| Package | Settings | Flags | Hooks it adds | Sub-types |
|---|---|---|---|---|
| OSE | `ose.<key>` | `flags.ose.*` | `ose-*`, `ose.*`, `OSE.*` | plain names |
| pf2e | `pf2e.<group>.<key>` | `flags.pf2e.*` | `pf2e.*` | plain names |
| dnd5e | `dnd5e.<key>` | `flags.dnd5e.*` | `dnd5e.*` | plain names, region behaviors `dnd5e.*` |
| Cairn | `cairn.<dashed-key>` | none found | none | plain names |
| foundry-ironsworn | `foundry-ironsworn.<dashed-key>` | `flags.foundry-ironsworn.*` | `ironsworn*` | plain names |
| Item Piles | `item-piles.<key>` | `flags.item-piles.*` | `item-piles-*` | not applicable |
| Simple Calendar | `foundryvtt-simple-calendar.<key>` | `flags.foundryvtt-simple-calendar.*` | `simple-calendar-*` | not applicable |
| Seasons & Stars | `seasons-and-stars.<key>` | `flags.seasons-and-stars.*` | `seasons-stars:*`, `seasons-and-stars.ready` | not applicable |
| Calendaria | `calendaria.<key>` | `flags.calendaria.*` | `calendaria.*` | not applicable |
| Mythic GME Tools | `mythic-gme-tools.<key>` | `flags.mythic-gme-tools.*` | none | not applicable |
| libWrapper | `lib-wrapper.<key>` | none | `libWrapper.*` | not applicable |

Every package in this set uses its package id for settings and flags. Hook names are
free text, so each package picks its own form. The actor and item sub-types of a system
carry no prefix, because only one system runs in a world. dnd5e prefixes its region
behavior sub-types with its id. Ticket #119 covers what core enforces.

## Who owns each job in practice

| Job | Owner in practice | Evidence |
|---|---|---|
| Store an item and its owner actor | Core | Every package uses core embedded items |
| Item types and fields (quantity, weight, price) | System | Different paths in OSE, pf2e, dnd5e, Cairn |
| Containers | System | Item with id list (OSE), item reference (pf2e, dnd5e), actor (Cairn) |
| Shared party gear | System | Group or party actor (dnd5e, pf2e), container actor (Cairn), shared actor (Ironsworn), none (OSE) |
| Encumbrance rule | System, with Foundry module options | OSE setting and hook, Cairn slots, pf2e bulk |
| Currency place and denominations | System | Items (OSE, pf2e), actor map (dnd5e), one number (Cairn), none (Ironsworn) |
| Trade and transfer between actors | Foundry module | Item Piles, through a per-system adapter |
| World time as seconds | Core | All time readers use core world seconds |
| Calendar (months, days, moons) | Foundry module, or the system | Simple Calendar, Seasons & Stars, Calendaria, dnd5e HUD, pf2e clock |
| Meaning of time passing (rest, recovery, expiry) | System | dnd5e recovery, pf2e effect expiry |
| Combat rounds and turns | Core, extended by the system | OSE initiative, pf2e turn hooks |
| Narrative time (journeys, Mythic scenes, clocks) | System or Foundry module, outside world time | Ironsworn progress tracks, Mythic chaos setting |
| Hook mechanism | Core | `Hooks.on`, `Hooks.call`, `Hooks.callAll` |
| Hook names for game actions | System or Foundry module | `dnd5e.*`, `pf2e.*`, `item-piles-*` |
| Patching core methods without clashes | Foundry module (libWrapper) | Wrapper types, priorities, conflict hooks |
| One responder for a shared question | No one owner | Settings, config slots and handler order, each ad hoc |
| Name prefix for settings and flags | Core API, used by every package | Package id is the first argument |
| Name prefix for hooks | Each package | Free text, mixed forms |

## What this means for the Phase 3 seams

These are observations, not decisions.

- **#122 Items.** In Foundry the system owns item fields, containers, party gear and the
  coin place. Core gives only the owner link. A carrier that is a member or the party
  matches dnd5e and pf2e, where a group actor owns items. The ruleset defines the coin
  names and whether coins are items or counts. Ironsworn check: assets are item records
  with no quantity, and supply is a track, so the ruleset declares no currency.
- **#123 Time.** Core keeps one number of seconds and one event when it changes. dnd5e
  shows a useful pattern: it adds named counts (midnights, sunrises) to the change, and
  other code reacts to the counts. No system in this set puts rounds, dungeon turns,
  journeys or Mythic scenes on world time. Those stay in system or Foundry module state.
  Ironsworn check: Ironsworn uses no clock time, so a ruleset with no time unit must
  work.
- **#124 Events and one-responder.** Foundry has no general one-responder rule. Packages
  use a GM setting (Simple Calendar), a single config slot (dnd5e calendar, core
  calendar class), handler order (dnd5e), or a priority list (libWrapper). The
  last-writer-wins clash of two v14 calendars shows the cost of no rule. A `pre` event
  that any listener can cancel is common in dnd5e, OSE and Item Piles.
- **#125 Provider setting.** Three Foundry patterns come closest. They are the Simple
  Calendar integration mode, the OSE encumbrance setting that Foundry modules extend,
  and the dnd5e calendar slot that a Foundry module fills or clears. In each, one world setting or one
  slot names the single provider, and the GM can change it.
- **#126 Names.** Every package uses its id for settings and flags, because the core API
  takes the id as its first argument. Hook names
  drift: OSE alone uses three forms, and Seasons & Stars uses two. Foundry has no
  check on event names. Ironsworn check: its hook prefix (`ironsworn`) differs from
  its package id (`foundry-ironsworn`), so a harness name rule must say which one
  counts.

## Not confirmed

- The OSE source comes from the source map in the installed bundle, not from a git
  checkout. The map holds full source text for every file the note cites.
- pf2e hook names come from the installed bundle. The note did not read every pf2e
  source file, so pf2e can add hooks that a text search of the bundle missed.
- The Calendaria version is not in its `module.json` in the repo. The note read the
  default branch on 2026-12-04.
- No claim needs a running world. Runtime behavior, for example what happens when two
  calendar modules both load, comes from reading code, not from a test.

## Sources

| Tag | Source | License |
|---|---|---|
| OSE | `~/foundrydata/Data/systems/ose` 3.5.0, source from `dist/ose.js.map`, upstream [NecroticGnome/ose-foundry-core](https://github.com/NecroticGnome/ose-foundry-core) | GPL (code), OGL and OSE third-party license (content) |
| PF2E | `~/foundrydata/Data/systems/pf2e` 8.7.2, and [foundryvtt/pf2e](https://github.com/foundryvtt/pf2e) `v14-dev` | Apache-2.0 (code), OGL and ORC (content) |
| DND5E | [foundryvtt/dnd5e](https://github.com/foundryvtt/dnd5e) 6.1.2 | MIT |
| CAIRN | `~/foundrydata/Data/systems/cairn` 0.28, source from `main.mjs.map` | MIT |
| IRON | [ben/foundry-ironsworn](https://github.com/ben/foundry-ironsworn) 1.28.5 | CC BY-NC-SA 4.0 (code) |
| PILES | [fantasycalendar/FoundryVTT-ItemPiles](https://github.com/fantasycalendar/FoundryVTT-ItemPiles) 100.0.0 | MIT |
| SC | [vigoren/foundryvtt-simple-calendar](https://github.com/vigoren/foundryvtt-simple-calendar) 2.4.18 | MIT |
| SNS | [rayners/fvtt-seasons-and-stars](https://github.com/rayners/fvtt-seasons-and-stars) 0.26.0 | MIT |
| CAL | [Sayshal/Calendaria](https://github.com/Sayshal/Calendaria) | MIT |
| MGME | [saif-ellafi/foundryvtt-mythic-gme](https://github.com/saif-ellafi/foundryvtt-mythic-gme) 2.13.0 | CC BY-NC 4.0, distributed with permission of the Mythic author |
| LIBW | [ruipin/fvtt-lib-wrapper](https://github.com/ruipin/fvtt-lib-wrapper) 1.13.5.1 | LGPL-3.0 |
