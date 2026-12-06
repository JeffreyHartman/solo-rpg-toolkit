# How Foundry v14 lets systems and modules change the client

Date: 2026-12-06

Ticket: [Research: how Foundry v14 lets systems and modules change the client (#147)](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/147)

Map: [Phase 3 map: Plugin system, on the Foundry split (#118)](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/118)

Feeds: [Decide how much a plugin can change, and which parts are a stable API (#148)](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/148)

Question: how does Foundry VTT v14 let a package change the client (the browser half of Foundry), and what breaks when Foundry updates?

## Method and limits

- The note reads the owner's Foundry install, version `14.371.0`. Paths that start with `app/` are under `~/foundryvtt/resources/app/`. Paths that start with `systems/` are under `~/foundrydata/Data/systems/`.
- `app/client/` and `app/common/` are readable source. `app/dist/` is the server, and it is minified onto one line per file. A citation into `dist/` names the file and the function, not a line.
- The system code is the `ose`, `pf2e`, `cairn` and `a5e` bundles. The note read code and manifests only. It read no compendium pack and no content module.
- `~/foundrydata/Data/modules/` holds only content modules. It has no libWrapper copy. Question 6 uses the libWrapper README on GitHub.
- Question 7 also uses the v14 API docs and the versioning article on foundryvtt.com.
- The note copies no Foundry code. It names classes, methods, hooks and manifest fields.
- "(inference)" marks a claim that follows from two or more read facts and that no test run confirmed.

## Words

Foundry words appear only where the note talks about Foundry. The harness words follow `GLOSSARY.md` and the word table of the map.

| Foundry word | Meaning in Foundry | Harness word |
|---|---|---|
| package | A system, a module or a world, with a manifest | plugin (for system and module) |
| system | The package that defines the game rules and data | ruleset |
| module | An optional package that adds to a system or to core | generator or module |
| manifest | `system.json` or `module.json`: the package's declaration file | plugin manifest |
| hook | A named event that core fires. Code subscribes with `Hooks.on` | engine event |
| hook handler | A function that runs on a hook | trigger |
| document | A stored record, for example an Actor, an Item or a ChatMessage | record |
| Scene | A battle map with tokens | map |
| `CONFIG` | A global object of classes and settings that core reads at run time | (none yet) |
| sheet | The window that shows and edits one document | character sheet, party sheet |
| `ApplicationV2` | The v13 and v14 base class of every window and sheet | widget, panel |
| generation, build | Foundry versions are `generation.build`, for example `14.371` | (none) |
| monkey patch | Code that replaces a method on a class that another package owns | (none) |

## Summary

1. **The manifest declares code, styles, sub-types, dependencies and a compatibility range.** Core sorts each package into an availability code. A package outside its `minimum` and `maximum` does not load. A package with an old `verified` loads with a warning, but core turns it off once when the world first launches on a new generation.
2. **The server writes one `<script>` tag per file, in fixed buckets:** core, library modules, the system, other modules, the world. All package code runs before the page is ready. Then core fires `init`, `i18nInit`, `setup` and `ready`, in that order, once per page load.
3. **Hooks run in registration order.** `Hooks.call` stops at the first handler that returns `false`. `Hooks.callAll` runs every handler. Document `pre` hooks use `call`, so a handler can cancel a create, update or delete, and it can edit the pending change. Window hooks use `callAll`, so no handler stops a render. A render handler edits the HTML after core builds it.
4. **A system registers through `CONFIG` and `DocumentSheetConfig`.** It puts its document classes, data models and singleton windows into `CONFIG` during `init`. It registers sheets with `registerSheet`. Each `CONFIG` slot holds one class, so the last writer wins.
5. **`ApplicationV2` gives an owner class options, actions, parts and life-cycle methods.** A package changes a window that it does not own through hooks, through a subclass in a `CONFIG` slot, or through a monkey patch.
6. **libWrapper chains monkey patches.** It gives each patch a type and a priority, it finds conflicts between packages, and it names the guilty package. Core has no such tool.
7. **Foundry states a public API in its docs.** Hooks in the hook list, documented methods, and the `@public` and `@protected` members are public. `@private`, `@internal` and `#` members are not. Core logs a deprecation warning for two generations before it removes a public API. A monkey patch or a DOM edit has no such warning.

## 1. Manifests

### What a manifest declares

Every package shares one base schema, `BasePackage.defineSchema` (`app/common/packages/base-package.mjs:326-401`):

- **Identity and metadata:** `id`, `title`, `description`, `authors`, `url`, `license`, `readme`, `bugs`, `changelog`, `media`, `flags`.
- **Version:** `version` and `compatibility` with `minimum`, `verified` and `maximum` (`base-package.mjs:26-37`).
- **Code and look:** `scripts` (classic scripts), `esmodules` (ES modules), and `styles`. Each style is an object with `src` and an optional CSS `layer` (`base-package.mjs:361-366`).
- **Content:** `languages`, `packs` (compendium packs) and `packFolders`.
- **Relationships:** `relationships` with `systems`, `requires`, `recommends` and `conflicts` (`base-package.mjs:45-56`). Each entry has an `id`, a `type`, an optional `manifest` URL, an optional `compatibility` range and a `reason` (`base-package.mjs:77-89`).
- **Network:** `socket`. With `socket: true`, the server relays messages on a channel named `system.<id>` or `module.<id>` (`app/dist/packages/package.mjs`, `registerCustomSocket`). pf2e listens on `system.pf2e` (`systems/pf2e/pf2e.mjs:123781`).
- **Distribution:** `manifest`, `download`, `protected`, `exclusive`, `persistentStorage`.

A system adds `documentTypes`, `background`, `initiative`, `grid`, `primaryTokenAttribute` and `secondaryTokenAttribute` (`app/common/packages/base-system.mjs:17-33`).

A module adds `coreTranslation`, `library`, `documentTypes` and `quickstart` (`app/common/packages/base-module.mjs:17-35`). `library: true` puts the module's code before the system's code (section 2).

`documentTypes` lists the sub-types that the package adds to a document, for example `Actor` sub-types. Core rejects a document that has no sub-types, and it rejects a sub-type that reuses a core type name (`app/common/packages/sub-types.mjs:21-51`). Core gives a module's sub-type the name `<module id>.<type>` (`app/common/abstract/type-data.mjs:14-45`).

Core reports a key it does not know as a package warning. It maps old keys, for example `minimumCoreVersion`, onto the new fields (`base-package.mjs:267-274` and `419-426`, and `fromManifestPath` in `app/dist/packages/package.mjs`).

The four systems use these fields:

| System | `compatibility` | Code | Other |
|---|---|---|---|
| ose 3.5.0 | minimum 13, verified 14 | `esmodules: dist/ose.js` | `documentTypes` for Item, `recommends` two modules |
| pf2e 8.7.2 | minimum 14.371, verified 14.371, maximum 14 | two `scripts`, two `esmodules` | `socket: true` |
| cairn 0.28 | minimum 14, verified 14 | `esmodules: main.mjs` | `documentTypes` for Actor and Item |
| a5e 1.5.3 | minimum 14, verified 14, maximum 14 | `esmodules: a5e.js` | `socket: true`, `documentTypes` for four documents |

### How core checks compatibility

`BasePackage.testAvailability` gives each package one availability code (`base-package.mjs:441-476`). The codes are in `PACKAGE_AVAILABILITY_CODES` (`app/common/constants.mjs:861-923`).

1. A `minimum` newer than core gives a "requires core upgrade" code.
2. A `maximum` older than core gives `REQUIRES_CORE_DOWNGRADE`. A `maximum` of a bare generation, such as `14`, compares the generation only.
3. A `verified` equal to or newer than core gives `VERIFIED`. An older `verified` in the same generation gives `UNVERIFIED_BUILD`. An older generation gives `UNVERIFIED_GENERATION`.
4. No range gives `UNKNOWN`.

A package is "unavailable" when its code is above `UNVERIFIED_GENERATION` (`base-package.mjs:288-290`). `UNKNOWN` is code 0, so a package with no range is not unavailable. `testAvailability` does not check dependencies. A `FIXME` comment in core says so (`base-package.mjs:469-472`).

### What core does with an old package

- **Setup screen.** The package list shows a badge per code (`app/client/packages/client-package.mjs:60-140`). `UNKNOWN` and the core upgrade and downgrade codes show an error badge. `UNVERIFIED_GENERATION` shows a warning. `UNVERIFIED_BUILD` shows a neutral badge.
- **World launch.** The world's module list comes from `Module.getPackages` with `enforceCompatibility` on. It drops each package that needs a core upgrade or downgrade (`app/dist/packages/world.mjs`, `_initialize`, and `getPackages` in `app/dist/packages/package.mjs`). The server writes a script tag only for a module that is on in the `core.moduleConfiguration` setting (`app/dist/server/views/view.mjs`, `_getStaticContent`).
- **First launch on a new generation.** Core tests whether the world's `verified` belongs to an older generation (`world.mjs`, `isGenerationalChange`). If so, it turns off every active module except those with `VERIFIED` or `UNVERIFIED_BUILD`, and except those that the system or the world requires (`world.mjs`, the method that the launch calls with `newGeneration`). The user can turn a module on again.
- **Safe mode.** A world launch in safe mode turns off every module that the system or world does not require (same method, `safeMode`).
- **A system warns too.** pf2e shows a warning for each active code module whose `verified` is older than 13 (`systems/pf2e/pf2e.mjs:123832`).

### Dependencies

- When the user turns a module on, a dialog offers to turn on its `requires` and `recommends` modules (`app/client/applications/settings/dependency-resolution.mjs:329`, `368-373`).
- `conflicts` is in the schema, but no code in `client/`, `common/` or `dist/` reads it. Core does nothing with a declared conflict.

## 2. Loading

### Order of the code

The server builds the page in `View._getStaticContent` (`app/dist/server/views/view.mjs`). It sorts each file into a priority bucket, from first to last:

1. core scripts, then core ES modules, then `vendor.mjs` and `foundry.mjs` (the client)
2. library module scripts, then library module ES modules
3. system scripts, then system ES modules
4. other module scripts, then other module ES modules
5. world scripts, then world ES modules

Styles follow a similar order: library modules, core, system, modules, world. Each style goes into a CSS layer, `system` or `modules` by default.

The page template writes a classic script with `defer` and an ES module with `type="module"` (`app/templates/views/layouts/main.hbs:27-28`). The browser runs both kinds in document order before `DOMContentLoaded`. So every package's top-level code runs before the game starts. A package uses that moment to register its hook handlers.

Core has no dependency order between two modules in the same bucket. The sort key is only the bucket (inference from `_getStaticContent`). A module that must run first sets `library: true`.

### Start-up and the once-per-load hooks

On `DOMContentLoaded`, `app/client/client.mjs:688-701` creates the `Game` object, which connects the socket and fetches the world data. Then it calls `game.initialize`.

`Game#initialize` (`app/client/game.mjs:650-684`):

1. registers a few core settings that `init` code can read
2. fires **`init`** (`game.mjs:658`)
3. registers all core settings
4. loads translations and fires **`i18nInit`** (`app/client/helpers/localization.mjs:104`)
5. registers tours and listeners, then calls `setupGame`

`Game#setupGame` (`game.mjs:723-786`):

1. syncs world time and reads `CONFIG`
2. builds compendium packs and world documents from the classes in `CONFIG` (`game.mjs:894-910`)
3. fires **`setup`** (`game.mjs:745`)
4. starts audio, video chat, mouse, gamepad and keyboard input, token rings and combat settings
5. starts the canvas in parallel, then creates the UI windows from `CONFIG.ui` (`game.mjs:1025-1058`)
6. applies the queued sheet registrations (`game.mjs:770`)
7. waits for the canvas, sets `game.ready`, opens the socket listeners, and fires **`ready`** (`game.mjs:784`)

The hook docs list the full once-per-load order: `init`, `i18nInit`, `setup`, `initializeDynamicTokenRingConfig`, `initializeCombatConfiguration`, `canvasConfig`, `ready` (`app/client/hooks.mjs:12-23`).

What each step allows:

- In `init`, no world document exists yet. A package replaces classes and registers settings here, because core builds the documents from `CONFIG` before `setup`.
- In `setup`, documents exist but the UI does not.
- In `ready`, the world, the UI and the canvas exist. The OSE system registers everything in one `init` handler (`systems/ose/dist/ose.js:20404-20460`).

## 3. Hooks on the client

### The hook bus

`Hooks` lives in `app/client/helpers/hooks.mjs`.

- `Hooks.on` and `Hooks.once` add a handler. `Hooks.off` removes one.
- `Hooks.callAll` runs every handler in registration order. A return value has no effect (`hooks.mjs:114-123`).
- `Hooks.call` runs handlers in registration order and stops at the first one that returns exactly `false` (`hooks.mjs:138-149`).
- A handler that throws gets logged. The other handlers still run (`hooks.mjs:158-169`).
- Core never awaits a handler. An async handler returns a Promise, not `false`, so it cannot cancel anything (`app/client/hooks.mjs:41-44`).

### Hooks around document changes

The client database backend fires these in `app/client/data/client-backend.mjs`:

| Hook | Line | Kind | Where it runs |
|---|---|---|---|
| `preCreate<Document>` | 104 | `call` | the client that asks |
| `preUpdate<Document>` | 239 | `call` | the client that asks |
| `preDelete<Document>` | 405 | `call` | the client that asks |
| `create<Document>` | 164 | `callAll` | every client that gets the result |
| `update<Document>` | 337 | `callAll` | every client that gets the result |
| `delete<Document>` | 465 | `callAll` | every client that gets the result |

- A `pre` handler gets the pending document, the data or the changes, the options and the user id.
- A `pre` handler can stop the change: it returns `false`. The document's own `_preCreate`, `_preUpdate` or `_preDelete` runs first and can stop it too.
- A `pre` handler can edit the data and the options in place. Core cleans the changes again after the hooks (`client-backend.mjs:241-256`) and copies the options back onto the operation (`client-backend.mjs:115`).
- A post handler sees a change that the server already saved. It cannot undo it. It reacts only.

### Hooks around windows

`ApplicationV2` fires its hooks in `_doEvent` and `#callHooks` (`app/client/applications/api/application.mjs:1684-1742`). For each class in the inheritance chain, it fires one hook with the class name in it. The chain stops at `BASE_APPLICATION`, which is `ApplicationV2` by default (`application.mjs:48-54`, `416-423`). So a render of an actor sheet fires a hook for the sheet class, then for each parent class, down to `renderApplicationV2`.

| Hook | Arguments after the app | When |
|---|---|---|
| `preRender<Class>` | context, options | after `_prepareContext`, before the HTML (`application.mjs:545-548`) |
| `render<Class>` | element, context, options | after the HTML is in the page (`application.mjs:590-593`) |
| `close<Class>` | options | after the window closes (`application.mjs:1038`) |
| `getHeaderControls<Class>` | the list of header controls | when the header menu builds (`application.mjs:761-765`) |
| `get<Class>ContextOptions` | the list of menu entries | when a context menu builds (`application.mjs:2260-2263`) |
| `getSceneControlButtons` | the record of canvas tool groups | when the scene controls build (`app/client/applications/ui/scene-controls.mjs:392`) |

What a handler can change:

- **The data.** A `preRender` handler gets the context object before the templates use it. An edit to the context reaches the HTML (inference: the parts render after the hook, `application.mjs:538-561`).
- **The HTML.** A `render` handler gets the live element. The hook docs say a handler can change that HTML and add listeners (`app/client/hooks.mjs:306-319`). Cairn adds a character generator button to the actor directory this way (`systems/cairn/main.mjs`, and its own source file `main.mjs` inside `systems/cairn/main.mjs.map`).
- **The result of a builder.** The `get...` hooks pass the list that the owner built. A handler adds, removes or edits entries in place.

Can a handler stop a render? No. Every window hook uses `callAll`. Only the owner class can refuse a render, through its `_canRender` method (`application.mjs:520-526`).

## 4. Registration

### Document classes and data models

- Core reads a document class through `CONFIG.<Document>.documentClass` (`app/client/utils/helpers.mjs:264-266`). It builds the world documents from that slot before `setup` (`game.mjs:894-910`). So a system writes its own class into the slot during `init`.
- All four systems do this: OSE (`ose.js:20443`), pf2e (`pf2e.mjs:123466`), a5e (`a5e.js:62190`), and cairn through a helper library (below).
- pf2e also replaces `CONFIG.DatabaseBackend`, the object that sends every document change to the server (`pf2e.mjs:123466`).
- The schema of a sub-type is a `TypeDataModel` subclass in `CONFIG.<Document>.dataModels`, keyed by sub-type name (`app/common/abstract/type-data.mjs:14-45`).
- A `CONFIG` slot holds one class. A module that extends a system's Actor class reads the slot, subclasses it, and writes the subclass back. Two modules that both write without reading lose one of the two (inference from `helpers.mjs:264-266`).

### Sheets

- `DocumentSheetConfig.registerSheet(documentClass, scope, sheetClass, options)` registers a sheet (`app/client/applications/apps/document-sheet-config.mjs:410-419`). Options include `types`, `label`, `makeDefault` and `themes`. The collections `Actors` and `Items` have a short form (`ose.js:20449-20460`).
- Before `ready`, core queues the call. `initializeSheets` applies the queue after `setup` (`document-sheet-config.mjs:379-399`, called at `game.mjs:770`).
- The sheet id is the scope, a dot, and the JavaScript class name (`document-sheet-config.mjs:412`). The world stores that id as the user's default sheet in `core.sheetClasses`. A bundler that renames the class changes the id. Cairn's helper library takes an explicit id for this reason (a comment in its `main.mjs` source, inside `systems/cairn/main.mjs.map`).
- `unregisterSheet` removes a sheet, for example a core sheet (`document-sheet-config.mjs:470-479`).

### Singleton windows

- `initializeUI` creates one instance for each entry in `CONFIG.ui`, for example the chat log and the combat tracker (`game.mjs:1035-1038`, the defaults in `app/client/config.mjs:2960`).
- A system replaces an entry with its own subclass. pf2e replaces the actor and item directories, the chat log, the combat tracker and the compendium directory (`pf2e.mjs:119488`). OSE replaces the combat tracker (`ose.js:20426`).
- Each slot holds one class. The last writer wins.

### How a module adds a new window or control

- **A new window.** The module subclasses `ApplicationV2` and calls `render`. Core keeps no list of package windows. The module decides when to open it.
- **A button on the canvas toolbar.** A `getSceneControlButtons` handler adds a tool group or a tool (`scene-controls.mjs:392`).
- **A button in a window header.** A `getHeaderControls<Class>` handler adds an entry.
- **A context menu entry.** A `get<Class>ContextOptions` handler adds an entry, for example on chat messages or directory rows.
- **A button inside an existing window.** A `render<Class>` handler inserts HTML, as cairn does.
- **A settings window.** `game.settings.registerMenu(namespace, key, data)` adds a button to the settings screen that opens a window class of the package (`app/client/helpers/client-settings.mjs:185`). `game.settings.register` keys each setting as `<namespace>.<key>` (`client-settings.mjs:125-131`).

## 5. ApplicationV2

### Extension points for the owner class

- **`DEFAULT_OPTIONS`** (`application.mjs:60-97`). Core merges it along the class chain: arrays join, objects merge, other values replace (`application.mjs:430-450`). It holds the id, CSS classes, window settings, header `controls`, `actions`, `form` and `position`.
- **`actions`.** A map from a `data-action` name in the HTML to a handler. A click on an element with `data-action` runs the handler (`application.mjs:1954-1990`). An action with no handler goes to `_onClickAction` (`application.mjs:2016`).
- **`PARTS`.** `HandlebarsApplicationMixin` adds a static `PARTS` record. Each part is one template with an id, CSS classes and scroll selectors (`app/client/applications/api/handlebars-application.mjs:12-27`, `51`). A render can name a subset of parts. Core deep-copies `PARTS` per instance in `_configureRenderParts` (`handlebars-application.mjs:88-92`).
- **`TABS`.** A static record of tab groups (`application.mjs:104`).
- **Life-cycle methods**, each one a method that a subclass overrides: `_canRender`, `_prepareContext` (`application.mjs:690`), `_preparePartContext` (`handlebars-application.mjs:153`), `_preFirstRender`, `_preRender`, `_renderHTML` and `_replaceHTML`, `_onFirstRender`, `_onRender`, `_attachPartListeners`, `_postRender`, `_getHeaderControls` (`application.mjs:748`), `_preClose` and `_onClose`.

All of these serve the class that owns the window, or a subclass of it.

### How a module changes a window that it does not own

1. **Hooks.** `preRender<Class>` edits the context, `render<Class>` edits the HTML, `getHeaderControls<Class>` and `get<Class>ContextOptions` edit the lists (section 3). The hook names hold the JavaScript class name.
2. **A subclass in a `CONFIG` slot.** This works for windows that core builds from `CONFIG`: `CONFIG.ui` singletons and registered sheets. One class wins each slot.
3. **An edit to the class's static data.** `PARTS` and `DEFAULT_OPTIONS` are plain objects that core reads at each new instance. A module can add a part or an action to them during `init` (inference from `handlebars-application.mjs:88-92` and `application.mjs:430-450`).
4. **A monkey patch.** The module replaces a method on the class's prototype. pf2e replaces three methods of `ProseMirrorMenu`, the rich text menu (`pf2e.mjs:123414`). a5e replaces initiative methods on `Combatant` and `Combat` and two handlers on `CombatTracker` (`a5e.js:62276`). Methods with a `#` name are private to JavaScript. No patch reaches them, for example the private `#render` step of `ApplicationV2` or `DocumentSheetConfig.#registerSheet`.

## 6. Patches and libWrapper

Core offers no tool to patch a method. A plain monkey patch saves the old method and puts a new one in its place. Two modules that patch the same method in the wrong way drop each other's change. An error in a patch shows no package name.

libWrapper is a library module that manages patches ([libWrapper README](https://github.com/ruipin/fvtt-lib-wrapper), sections 1.1 and 1.3):

- A module registers a wrapper on a target path, for example a method on a class prototype. libWrapper builds one call chain from all wrappers on that target.
- Each wrapper has a type. `LISTENER` runs first and cannot change arguments or the result. `WRAPPER` must call the next function in the chain. libWrapper removes a `WRAPPER` that does not. `MIXED`, the default, can choose to call it or not. `OVERRIDE` replaces the original, runs last, and only one package can hold it.
- The game master sets package priorities, which change the order of the chain.
- libWrapper detects conflicts, for example two `OVERRIDE` wrappers, and names the packages in the report. It throws typed errors.
- A shim file lets a module use the same calls without a hard dependency on libWrapper. With the shim, a patch has none of the checks.

The README does not describe what happens when a target path no longer exists after a Foundry update. It does not say that it can wrap `#` methods. None of the four systems uses libWrapper (a search of the four bundles finds no `libWrapper`).

Modules use libWrapper because a patch reaches code that no hook covers, and libWrapper lets many modules patch the same method with a known order and a named culprit.

## 7. What breaks

### What Foundry states as public

The [v14 API docs](https://foundryvtt.com/api/) ("Public vs Private API") split the API in two:

- **Public API.** Foundry supports it, and it gives deprecation periods for breaking changes "when possible". It makes breaking changes only in certain release phases of a version.
- **Private API.** Foundry does not support it. It changes at any time, also in a Stable release, with no deprecation and no compatibility layer.
- **Tags.** `@public` members are callable from outside. `@protected` members are for the class and its subclasses, and a subclass overrides them. `@private` members are for the defining class only. `@internal` members are for core only.

The source carries these tags: `@protected` 1,272 times, `@internal` 379 times, `@private` 7 times (a count over `app/client` and `app/common`). JavaScript `#` members are private by the language.

The [versioning article](https://foundryvtt.com/article/versioning/) names four release phases: Prototype, Development, Testing and Stable. A generation goes through all four.

### Mechanism by mechanism

| Mechanism | Status | How a change reaches packages |
|---|---|---|
| Manifest fields | public | Core maps old keys and warns on unknown keys (`base-package.mjs:267-274`, `419-426`) |
| `init`, `setup`, `ready` and the hook list in `app/client/hooks.mjs` | public | The hook docs list the core hooks. `Hooks.on` accepts any name, so a handler on a removed hook never runs and gets no warning (`app/client/helpers/hooks.mjs:49-60`) |
| Window hook names | public pattern, name from the class | The name changes when core renames or re-parents a class |
| Document `pre` and post hooks | public | The hook docs list them. The arguments are documented per hook |
| `CONFIG.<Document>.documentClass`, `dataModels`, `CONFIG.ui` | public | The core class that a package subclasses changes under it |
| `DocumentSheetConfig.registerSheet` | public | Stable call. The id depends on the class name |
| `ApplicationV2` `@protected` methods, `PARTS`, `actions` | public for subclasses | A deprecation warning when the method moves |
| Context shape in `_prepareContext` and the HTML of core windows | not documented as API | No warning. A `render` handler that reads the DOM breaks silently |
| Monkey patch of `@private`, `@internal` or undocumented methods | private | No warning. Breaks at any build |
| `#` methods | not reachable | Cannot be patched at all |

### How Foundry warns a package

- **Deprecation warnings.** `foundry.utils.logCompatibilityWarning(message, {since, until, ...})` writes "Deprecated since Version X" and "support will be removed in Version Y" to the console (`app/common/utils/logging.mjs:19-58`).
- **The mode.** `CONFIG.compatibility.mode` picks `SILENT`, `WARNING` (the default), `ERROR` or `FAILURE`, which throws. Include and exclude patterns filter the messages by stack trace (`app/client/config.mjs:103-107`, `app/common/constants.mjs:280`).
- **The window.** v14 calls the logger 280 times in 99 files. The `since` and `until` pairs show the policy: 149 calls say since 14, until 16. 111 calls say since 13, until 15. So a deprecated public API stays for the rest of its generation and one more generation, and core removes it in the generation after that (count over `app/client` and `app/common`).
- **The manifest range.** `compatibility.verified` and `maximum` let core turn off an old package on a new generation (section 1).
- **Release notes.** Foundry publishes release notes and migration guides per version ([API docs](https://foundryvtt.com/api/), [versioning](https://foundryvtt.com/article/versioning/)).

### What the four systems do about it

- OSE runs on 13 and 14 and branches on `game.release.generation`. Its v14 code writes Active Effect changes under `system.changes`, and its v13 code writes them under `changes` (`systems/ose/dist/ose.js:1596` and the effect builders).
- pf2e pins itself to one build: minimum and verified `14.371`, maximum `14`. a5e sets maximum `14`. Each new generation needs a new release of each system.
- pf2e and a5e monkey patch core classes (section 5). These patches have no deprecation warning.
- Cairn builds on `@vttforge/core` 0.15.1, a third-party library inside its bundle (`systems/cairn/main.mjs.map`, first source). The library wraps the registration calls: data models, document classes, sheets with fixed ids, settings, text enrichers and a migration runner. It checks its input and throws its own numbered errors. It is a typed, stable layer that a package author put above Foundry's API.

## What this means for the harness

Facts and options only. [Decide how much a plugin can change, and which parts are a stable API (#148)](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/148) makes the decision.

### Which mechanisms give Foundry packages their power

- Package code runs in the same page as core, before core starts, with full access to every global.
- Replaceable classes in `CONFIG`: document classes, the database backend, the singleton windows.
- Registration calls: sheets, settings, settings menus, data models, sub-types.
- Hooks with mutable arguments: a `pre` handler edits or cancels a document change, a `preRender` handler edits the context, a `render` handler edits the HTML, a `get...` handler edits a list.
- Monkey patches, plain or through libWrapper, which reach any method that is not a `#` method.

### Which of them break on Foundry updates

- Monkey patches of private, internal or undocumented methods. They get no warning.
- `render` handlers that read or change the HTML of a core window. The HTML is not API.
- Subclasses of core windows and documents. A change in the parent class changes the subclass.
- Hook names that hold a class name. A rename or a new parent class moves the hook.
- Sheet ids that hold a class name. A bundler rename loses the user's default sheet.
- `CONFIG` slots with one winner. Two packages in one slot clash, and Foundry does not report it.
- Packages with an old `verified`. Core turns them off once on a new generation, even when the code still works.

### What a typed TypeScript plugin API can keep stable

These are options for #148, each one a Foundry mechanism in a typed form:

- **A typed manifest** with a schema version, the same compatibility range, and `requires` that the loader checks. Foundry declares `conflicts` but never reads it. A harness loader can read it.
- **A fixed load order** with explicit dependencies, in place of Foundry's buckets.
- **Named, typed engine events** with a declared payload type per event, in place of hook names built from class names. A `before` event with a typed result (allow, deny, or changed data) in place of a `false` return. The engine can await an async trigger, which Foundry does not.
- **Registration calls** with explicit ids: rulesets, generators, widgets, panels, sheet sections, toolbar buttons, menu entries. No id comes from a class name.
- **Extension points per widget** in place of DOM edits: named slots or parts that a plugin fills, and a typed context that a plugin can extend. Foundry's `PARTS`, `actions` and `getHeaderControls` are close models.
- **One owner per slot, with a reported clash**, where Foundry lets the last writer win in silence. The one-responder rule of the event vocabulary already points this way.
- **A deprecation window** that matches Foundry's: a warning with `since` and `until`, kept for a set number of versions, and a mode that turns warnings into errors in tests.
- **No monkey patch surface.** Plugin code runs against the typed API only. This gives up the power that libWrapper users have. Cairn's VTTForge layer shows that package authors build such a layer themselves when core lacks one.

## Sources

Foundry install, version 14.371.0. Each path is under `~/foundryvtt/resources/`:

- `app/common/packages/base-package.mjs`, `base-system.mjs`, `base-module.mjs`, `sub-types.mjs`
- `app/common/constants.mjs` (availability codes, compatibility modes)
- `app/common/utils/logging.mjs` (`logCompatibilityWarning`)
- `app/common/abstract/type-data.mjs`
- `app/client/client.mjs`, `app/client/game.mjs`, `app/client/config.mjs`, `app/client/hooks.mjs`
- `app/client/helpers/hooks.mjs`, `app/client/helpers/localization.mjs`, `app/client/helpers/client-settings.mjs`
- `app/client/utils/helpers.mjs`
- `app/client/data/client-backend.mjs`
- `app/client/applications/api/application.mjs`, `app/client/applications/api/handlebars-application.mjs`
- `app/client/applications/apps/document-sheet-config.mjs`
- `app/client/applications/ui/scene-controls.mjs`
- `app/client/applications/settings/dependency-resolution.mjs`
- `app/client/packages/client-package.mjs`
- `app/templates/views/layouts/main.hbs`
- `app/dist/server/views/view.mjs`, `app/dist/server/views/game.mjs`, `app/dist/packages/package.mjs`, `app/dist/packages/world.mjs` (minified)

Systems (`~/foundrydata/Data/systems/`): `ose/system.json`, `ose/dist/ose.js`, `pf2e/system.json`, `pf2e/pf2e.mjs`, `cairn/system.json`, `cairn/main.mjs`, `cairn/main.mjs.map`, `a5e/system.json`, `a5e/a5e.js`.

Web:

- [Foundry VTT API documentation, version 14](https://foundryvtt.com/api/): "Public vs Private API"
- [Foundry VTT versioning article](https://foundryvtt.com/article/versioning/)
- [Foundry VTT module development article](https://foundryvtt.com/article/module-development/): `library`, `compatibility`, `relationships`
- [libWrapper README](https://github.com/ruipin/fvtt-lib-wrapper)
