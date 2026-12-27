# Plugins are folders in the toolkit, with no stable API

A plugin is a folder `plugins/<id>/` in the toolkit, with a server part in `server/` and an optional web part in `web/`. It imports any engine, shared or web code that it needs. There is no plugin manifest, no load order, no versions and no promise of a stable API. Foundry VTT is a source of ideas for each seam, not a contract to match. We chose this because the owner is the only player and the only plugin author. The phase 3 plan for plugins from other authors (stable and open tiers, versions, write checks, typed client slots) took most of the phase and served no user.

## Considered options

- **A plugin system for other authors, as in Foundry**, with a stable tier and an open tier (ADR 0017) and the plugin power decision of "Decide how much a plugin can change, and which parts are a stable API" (#148). Dropped, because no other author exists. If one appears, a new ADR can add a stable part on top of this layout.
- **A generic generator panel that a plugin describes as data**, as ADR 0009 does for the sheet, which "Decide the Mythic GME plugin's feature list" (#121) chose. Dropped, because Mythic is the only plugin with a panel. Its own Svelte component is simpler and can do more.
- **One generic Referee tool for all plugin commands.** Dropped, because the model picks a tool better when each tool has its own description and input schema.

## Consequences

- **Layout.** `plugins/ose/`, `plugins/flextale/` and `plugins/mythic/`. `builtinPlugins` on the server and `pluginPanels` in the web app list the plugins by hand.
- **ADR 0014.** An event type is declared with a TypeScript type, not a `zod` schema. Events never cross a process boundary. The one-responder rule stays.
- **ADR 0015.** The stocker rule stays. The provider setting is not built. If two plugins answer one one-responder event, the campaign does not open, and the error names both plugins.
- **ADR 0016.** The prefix and the registry check against a duplicate name stay. "A plugin writes only its own plugin data" is a rule in `CODING_STANDARDS.md`, and no code checks it. A reference to a missing name throws when the campaign opens, because in this repo it is a bug. Optional references are gone.
- **ADR 0017.** The ruleset and module kinds stay, and the registry still refuses the ruleset slots to a module. The two tiers and the `rulesets` field of a module are gone. The Main menu offers every module with every ruleset.
- **ADR 0018.** Phase 3 builds only the contract events that FlexTale needs: `check_requested` and the item kind with data in `gear_found`. A new contract event comes when a module needs it.
- **Referee tools.** Each plugin command with the Referee in its starters is a Referee tool, generated from the registry, named with `-` for the dot (ADR 0016). Such a command must give a description and its inputs, and the registry throws when it registers without them.
- **Ironsworn.** An Ironsworn ruleset is one more folder. It declares no time units, so the Referee gets no time tools.

## Amendments

- Amended 2026-12-27: OSE has a panel too, the shop (`plugins/ose/web/ShopPanel.svelte`), so Mythic is no longer the only plugin with one. Each panel is still its own Svelte component, because the two share nothing that data could describe. An entry of `pluginPanels` now also says from the state when its panel is available: the Mythic panel in a campaign with Mythic, and the shop panel while a shop is open to the party.
