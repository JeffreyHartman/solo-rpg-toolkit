# Foundry core seams: items, time, hooks and names

Date: 2026-12-04

Ticket: [Research: how Foundry core stores items, time, hooks and package names (#119)](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/119)

Map: [Phase 3 map: Engine seams, on the Foundry split (#118)](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/118)

Question: what does Foundry VTT core (v13, and v14 where it changed) own and decide for items, time, events and names? What does it leave to a game system or a module?

## Method and limits

- Sources are the Foundry API docs (v13 and v14), the knowledge base (KB) and the release notes at foundryvtt.com. Each claim has a source tag. The [Sources](#sources) list gives the links.
- Foundry core has no public source. This note uses only the public docs. It copies no code and no doc text except short phrases in quotes.
- Some facts are inferences from two or more doc facts. The note marks them "(inference)".
- The note did not open the owner's Foundry install. Ticket #120 covers what systems and modules define.
- Words: Foundry words appear only where the note talks about Foundry. Harness words follow `GLOSSARY.md` and the word table of the map (#118). In Foundry, "hook" is an event name. In this repo, a hook is an adventure lead.

## Summary

1. **Core stores the document shell. The system fills `system`.** An Item has `name`, `type`, `img`, `system`, `effects`, `folder`, `sort`, `ownership` and `flags` [API-ITEM]. Core has no quantity, weight, price or currency field on Item or Actor [API-ITEM] [API-ACTOR].
2. **Core knows one carrier relation only: an Actor embeds Items.** An embedded Item has the Actor as its parent [API-ITEMC]. An Item with no parent lives in the world Items directory [KB-ITEM]. A drag onto an Actor sheet makes an independent copy, not a move [KB-ITEM].
3. **Core keeps one world time in seconds, with a calendar on top.** `game.time.worldTime` is an integer count of seconds [API-TIME14]. v13 adds `CONFIG.time` with a world calendar, an Earth calendar, formatters, and `roundTime` and `turnTime` [API-CTIME] [REL-13.333].
4. **Core fires one event when world time changes.** `updateWorldTime` carries the new time, the delta, the options and the user [API-HUWT]. Combat round and turn changes advance world time by `roundTime` and `turnTime` [API-CTIME] [REL-13.335].
5. **Hooks run in registration order. `call` stops at the first `false`. `callAll` runs every handler.** Core gives no priority option [API-HOOKS] [API-HOOKS14]. Hooks are never awaited [API-HEV].
6. **Names stay apart through the package id.** Package ids are lower case and match their folder name [KB-MOD] [KB-SYS]. Settings register under a namespace [API-SET]. Flags use a package scope [API-ITEMC]. Core prefixes module sub-types with the module id [KB-SUB].

## 1. Documents and data models

### What core owns

- Core defines each document type and its base schema. Core fields on an Item are `_id`, `_stats`, `name`, `type`, `img`, `system`, `effects`, `folder`, `sort`, `ownership` and `flags` [API-ITEM].
- Core stores `system` as a `TypeDataField`. Its content is a `TypeDataModel` that a package gives [API-ITEM] [API-TDM].
- Core runs the document life cycle. `preCreate<Document>` fires on the client that asks for the change. A handler can change the pending document or return `false` to stop the create [API-HPRE].
- Core lists the allowed types of a document class in `Document.TYPES`. `Document.hasTypeData` tells if the class accepts sub-types [API-DOC].
- Core drops documents of an unknown sub-type as invalid. A package declares its sub-types in `documentTypes` in its manifest to prevent this [KB-SDM] [KB-SYS].

### What core leaves to the system

- The system declares its sub-types in `documentTypes` in `system.json` [KB-SYS].
- The system registers one `TypeDataModel` per sub-type in `CONFIG.<Document>.dataModels`, in the `init` hook [KB-SDM] [API-TDM].
- The model defines the fields (`defineSchema`), the base data, the derived data, and the migration of old data (`migrateData`) [API-TDM] [KB-SDM].
- Derived data reads the parent document through `this.parent`. The KB example derives encumbrance from the embedded items of an Actor [API-TDM].

### What core leaves to modules

- A module adds data to any document under `flags.<module id>` [API-ITEMC].
- A module can add its own sub-types through `documentTypes` in `module.json`. Core prefixes each name with the module id, for example `quest-pages.quest` [KB-SUB] [API-TDM].
- Module sub-types work only while the module is active. A deactivated module makes those documents invalid, and they disappear from view [KB-SUB].
- The KB tells module authors to prefer flags or a custom sheet over a new sub-type when the sub-type disrupts more. It also tells them to support one system for Actor and Item sub-types [KB-SUB].

## 2. Items

### What core owns

- The Item document and its base fields [API-ITEM]. The fields hold no quantity, weight, value or currency [API-ITEM].
- The Actor document embeds two collections: `items` and `effects` [API-ACTOR]. The Actor has no currency field [API-ACTOR].
- An embedded Item is an "Owned Item". `Item#actor` returns its parent Actor, or `null` [API-ITEMC] [KB-ITEM].
- An Item with no parent is a world Item in the Items directory. Folders organize world Items [KB-ITEM].
- Core gives no move operation. A drag of an Item onto an Actor sheet creates a copy as an Owned Item. A later change to one copy does not change the other [KB-ITEM].
- A move between two Actors is a create on one Actor plus a delete on the other. Core runs them as two document operations (inference from [KB-ITEM] and [API-DOC]).

### What core leaves to the system

- The item sub-types, for example weapon or spell, and all their fields [KB-SYS] [KB-ITEM].
- Quantity, weight, price and currency. Core defines none of them, so a system that needs them puts them in `system` (inference from [API-ITEM] and [API-ACTOR]).
- Encumbrance as derived data on the Actor [API-TDM].
- What a drop of one Item onto another Actor means, for example a move in place of a copy. Core only documents the copy (inference from [KB-ITEM]). Ticket #120 checks what systems do.

### What core leaves to modules

- Extra item data under `flags.<module id>` [API-ITEMC].
- Module item sub-types, with the warning that they suit one system only [KB-SUB].

## 3. Time

### What core owns

- One world time per world. `game.time.worldTime` is an integer count of seconds [API-TIME13] [API-TIME14].
- `game.time.advance(delta)` moves time forward, or back with a negative delta. `game.time.set(time)` sets it. Both take seconds or calendar components [API-TIME13].
- Both methods pass their options to `game.settings.set`. So world time is a world setting (inference from [API-TIME13]). The KB says that only an Assistant GM or a user with the Configure Settings permission changes world settings [KB-SET].
- The `updateWorldTime` hook fires when the official world time changes. Its arguments are `worldTime`, `dt`, `options` and `userId` [API-HUWT].
- Since v13, a calendar on top of the seconds. `CONFIG.time` holds `worldCalendarClass`, `worldCalendarConfig`, `earthCalendarClass`, `earthCalendarConfig` and `formatters` [API-CTIME] [API-CTIME14].
- `CalendarData` holds `years`, `months`, `days` and `seasons`. It converts seconds to components and back, adds components to a time, finds a difference, and formats a time [API-CAL] [REL-13.333].
- Combat rounds and turns. `CONFIG.time.roundTime` and `turnTime` are the seconds that pass at the end of a round or a turn [API-CTIME].
- Since v13, each skipped combatant also advances world time. Round 0 does not advance time [REL-13.335].
- Turn and round events (`_onStartTurn`, `_onEndTurn`, `_onStartRound`, `_onEndRound`) run on one designated GM client only. With no GM present, they do not run [API-COMBAT].
- Core documents the hooks `combatStart`, `combatRound`, `combatTurn` and `combatTurnChange` [API-HEV].
- v14 lets an Active Effect duration use units other than seconds: years, months, days, hours, minutes, seconds, rounds and turns [REL-14.353] [API-AED].
- v14 adds expiry events, for example the start or end of a combat, round or turn. A tracked registry ends expired effects [REL-14.353] [API-AED].

### What core leaves to the system

- The calendar. A system can replace `CONFIG.time.worldCalendarConfig` or the calendar class in `init` (inference from [API-CTIME] and [API-TIME13], `initializeCalendar`).
- The values of `roundTime` and `turnTime` (inference from [API-CTIME]).
- Custom expiry events for effects. The system announces each one to `ActiveEffect.registry` [REL-14.353].
- Core has no unit for a scene, a dungeon turn, a watch or a journey. A system that counts those keeps the count itself or maps it to seconds (inference: [API-CTIME], [API-CAL] and [API-AED] list no such unit).

### What core leaves to modules

- Calendar user interfaces and calendar sets. Several calendar modules are listed on the package site, for example Seasons and Stars [PKG-CAL]. This note did not read their docs.
- Actions on time change. A module listens to `updateWorldTime` [API-HUWT].

## 4. Hooks

### What core owns

- The `Hooks` registry. `Hooks.on(hook, fn)` registers a handler and returns an id. `Hooks.once` registers a handler for one call. `Hooks.off` removes a handler by function or id [API-HOOKS].
- `Hooks.call(hook, ...args)` runs handlers in registration order. It stops when a handler returns `false`, which means "the event is handled". It returns `true` only when no handler stopped it [API-HOOKS].
- `Hooks.callAll(hook, ...args)` runs every handler in registration order. A `false` return does not stop it [API-HOOKS].
- Core gives no priority option. Order comes from registration only. v14 has the same API [API-HOOKS14].
- Hooks are never awaited. An async handler returns a promise, not `false`, so it cannot stop a `call` [API-HEV].
- The list of documented hooks. It has the once-per-client start hooks in a fixed order: `init`, `i18nInit`, `setup`, and so on to `ready` [API-HEV].
- It also has game hooks (for example `updateWorldTime`, `pauseGame`), combat hooks, and the document hooks `preCreate`, `create`, `preUpdate`, `update`, `preDelete` and `delete` for each document type [API-HEV].
- A system or module adds its own hooks with `Hooks.call` or `Hooks.callAll` [API-HEV].

### What core leaves to the system

- New hook names for its own rules, fired with `call` or `callAll` (inference from [API-HEV]).
- Setup in `init`: data models, calendar and settings [KB-SYS] [KB-SDM].

### What core leaves to modules

- Handlers on core and system hooks.
- New hook names, the same as a system [API-HEV].

### Two packages on one hook

- With `callAll`, every handler runs. Core does not detect or report two answers [API-HOOKS].
- With `call`, the first handler that returns `false` wins. The others do not run [API-HOOKS].
- The order of handlers is the order in which packages registered them. A package loads its scripts in the order of its manifest [KB-SYS].
- The docs do not say in which order core loads the system and the modules. So the winner of a `call` between two packages is not documented (see [Not confirmed](#not-confirmed)).
- The docs do not say which core hooks use `call` and which use `callAll` [API-HEV]. The document says only that some hooks, for example `preCreateDocument`, stop on an explicit `false` [API-HEV] [API-HPRE].

## 5. Names

### What core owns

- The package id. It is lower case, with no special characters, and it matches the folder name exactly [KB-MOD] [KB-SYS].
- One folder holds one package, so two installed packages cannot share an id (inference from [KB-MOD] and [KB-SYS]).
- `BasePackage.validateId` rejects an id that is not allowed. The docs do not give the rules [API-PKG].
- Package relationships: `requires`, `recommends`, `systems` and `conflicts`. A module with a missing requirement cannot be enabled [KB-MOD].
- `relationships.conflicts` was added in v10 for future use. The docs show no behavior for it [REL-10.276].
- The reserved flag scope `core`, and the scope `world` for one world's own flags [API-ITEMC].

### What core leaves to the system

- The names of its document sub-types. The system declares them in `documentTypes` with no prefix [KB-SYS].
- Its settings, under its own namespace in `game.settings.register(namespace, key, data)` [API-SET].
- Its flags, under its id [API-ITEMC].

### What core leaves to modules

- Settings under the module's namespace [API-SET].
- Flags under the module id. The docs say that the scope keeps flags of two packages from a collision [API-ITEMC].
- Module sub-types. Core adds the module id prefix itself, so a module cannot take a system sub-type name [KB-SUB].

### Two packages with one name

- Two packages cannot share an id (inference above).
- A module sub-type cannot clash with a system sub-type or with another module, because core prefixes it (inference from [KB-SUB]).
- The docs do not say what `game.settings.register` does with a key that is registered twice [API-SET].
- The docs also do not say what it does with a namespace that is not a package id [API-SET].
- The docs do not say if core checks a flag scope against the active packages [API-DOC] [API-ITEMC].

## Not confirmed

These facts have no primary source in the public docs:

- The load order of the system and the modules, and so the order of their hook handlers.
- Which core hooks use `Hooks.call` and which use `Hooks.callAll`. Only `preCreateDocument` is named as one that stops on `false`.
- What happens when two packages register the same setting key, or a setting under a namespace that is not a package id.
- If core rejects a flag scope that is not an active package.
- The default values of `CONFIG.time.roundTime` and `turnTime`.
- If only a GM can advance world time. The note infers it from world settings, but no doc says it directly.
- What `relationships.conflicts` does at run time.

## What this means for the Phase 3 seams

Observations only. Each seam ticket makes the decision.

- **#122 items.** Foundry core stores an item shell (name, type, image, ruleset data, plugin data) and one carrier relation, the embedding Actor. It has no quantity, weight, value or currency. Core has no move. The default for the engine is the same shell, with quantity and coins in the ruleset part. The current `{name, quantity}` gear rows and `Registry.set_coins` put quantity and coins in the engine, which departs from Foundry. "Give to..." is a move, and Foundry core only copies, so the engine command needs its own definition.
- **#123 time.** Foundry core keeps one number for each world, in seconds, and one calendar converts it. Rounds and turns map to seconds. Core has no unit for a scene or a dungeon turn. A ruleset unit that is not a span of seconds (a Mythic scene, an Ironsworn journey) has no Foundry model. Foundry sends one event on any change, with the delta. Events for "a day ended" are the job of the listener, or of v14 expiry events.
- **#124 events and one-responder.** Foundry has two dispatch modes, `call` (first `false` stops the rest) and `callAll` (all run), with registration order and no priority. Neither mode is "exactly one responder". `call` lets the first answer win, and the winner depends on a load order that the docs do not state. No handler and two handlers are both silent in Foundry. Handlers are not awaited, so a stop decision is synchronous.
- **#125 provider setting.** Foundry core has no provider setting. The nearest tools are `call` with load order, and a module setting that turns a feature on or off. So a provider setting is a harness addition, and its decision records the departure from Foundry.
- **#126 names.** Foundry puts every package name under the package id: settings namespace, flags scope, module sub-types. It reserves `core` for itself. System sub-types have no prefix, because a world has one system. Module sub-types get a prefix from core. The same split fits the harness: engine commands with no prefix, the one ruleset with short names, and generators and modules under `<plugin>.<name>`. The docs show no clash check for settings, so Foundry relies on the id prefix, not on a refusal.

## Sources

Foundry VTT (commercial software, docs at foundryvtt.com):

- [API-ITEM] BaseItem (v13). https://foundryvtt.com/api/v13/classes/foundry.documents.BaseItem.html
- [API-ITEMC] Item (v13): `actor`, `isOwned`, `getFlag`, `setFlag`. https://foundryvtt.com/api/v13/classes/foundry.documents.Item.html
- [API-ACTOR] BaseActor (v13). https://foundryvtt.com/api/v13/classes/foundry.documents.BaseActor.html
- [API-DOC] Document (v13). https://foundryvtt.com/api/v13/classes/foundry.abstract.Document.html
- [API-TDM] TypeDataModel (v13). https://foundryvtt.com/api/v13/classes/foundry.abstract.TypeDataModel.html
- [API-TIME13] GameTime (v13). https://foundryvtt.com/api/v13/classes/foundry.helpers.GameTime.html
- [API-TIME14] GameTime (v14). https://foundryvtt.com/api/v14/classes/foundry.helpers.GameTime.html
- [API-CTIME] CONFIG.time (v13). https://foundryvtt.com/api/v13/variables/CONFIG.time.html
- [API-CTIME14] CONFIG.time (v14). https://foundryvtt.com/api/v14/variables/CONFIG.time.html
- [API-CAL] CalendarData (v13). https://foundryvtt.com/api/v13/classes/foundry.data.CalendarData.html
- [API-COMBAT] Combat (v13). https://foundryvtt.com/api/v13/classes/foundry.documents.Combat.html
- [API-AED] ActiveEffectDuration (v14). https://foundryvtt.com/api/interfaces/foundry.documents.types.ActiveEffectDuration.html
- [API-HOOKS] Hooks (v13). https://foundryvtt.com/api/v13/classes/foundry.helpers.Hooks.html
- [API-HOOKS14] Hooks (v14). https://foundryvtt.com/api/v14/classes/foundry.helpers.Hooks.html
- [API-HEV] hookEvents (v13). https://foundryvtt.com/api/v13/modules/hookEvents.html
- [API-HUWT] updateWorldTime (v13). https://foundryvtt.com/api/v13/functions/hookEvents.updateWorldTime.html
- [API-HPRE] preCreateDocument (v13). https://foundryvtt.com/api/v13/functions/hookEvents.preCreateDocument.html
- [API-SET] ClientSettings (v13). https://foundryvtt.com/api/v13/classes/foundry.helpers.ClientSettings.html
- [API-PKG] BasePackage (v13). https://foundryvtt.com/api/v13/classes/foundry.packages.BasePackage.html
- [KB-ITEM] Items. https://foundryvtt.com/article/items/
- [KB-SDM] System Data Models. https://foundryvtt.com/article/system-data-models/
- [KB-SUB] Module Sub-Types. https://foundryvtt.com/article/module-sub-types/
- [KB-SYS] Introduction to System Development. https://foundryvtt.com/article/system-development/
- [KB-MOD] Introduction to Module Development. https://foundryvtt.com/article/module-development/
- [KB-SET] Settings. https://foundryvtt.com/article/settings/
- [REL-10.276] Release 10.276, read through search results. https://foundryvtt.com/releases/10.276
- [REL-13.333] Release 13.333. https://foundryvtt.com/releases/13.333
- [REL-13.335] Release 13.335. https://foundryvtt.com/releases/13.335
- [REL-14.353] Release 14.353. https://foundryvtt.com/releases/14.353
- [PKG-CAL] Seasons and Stars package page, seen in search results only. https://foundryvtt.com/packages/seasons-and-stars
