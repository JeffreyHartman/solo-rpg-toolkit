# Every plugin name carries the plugin prefix

ADR 0019 amends this decision: plugins are folders in the toolkit, with no stable API.

Each name that a plugin registers has the form `<plugin>.<name>`, for example `mythic.fate_check`. This covers procedures, commands, card names, judgment categories, plugin events, map facts and setting sections. Engine names stay bare (`move`, `give`, `time_passed`), so a name with no dot belongs to the engine and is a stable API (ADR 0014). We chose this because two plugins that registered the same name, for example two `treasure` procedures, stopped the campaign from opening (leak L5 of the plugin neutrality check). Foundry VTT also puts each package name under the package id. Rule keys already had this form (ADR 0008).

Each plugin keeps its plugin data in one object, `state.<plugin>`, as Foundry keeps `flags.<package>`. A plugin reads engine state and the plugin data of any plugin, but it writes only its own. To change the data of a different plugin, it sends a plugin event that the owner declares and answers, so the owner checks each change.

## Considered options

- **A prefix only where a clash is possible.** The names are shorter, but a new plugin can then break a campaign that worked before.
- **`core.` on engine names**, as Foundry does for its core settings. It is longer, and no plugin name can be bare, so it adds nothing.
- **The registry adds the prefix.** A plugin writes `fate_check`, and the registry stores `mythic.fate_check`. A reference to a different plugin still needs the full name, so one name has two forms.
- **A short name for the Referee.** A short name brings back the clash, and the prefix tells the Referee which plugin owns a procedure.
- **Shared map facts.** Two plugins could declare one fact with the same default. No phase 3 fact is shared, so a shared fact is now an engine fact, which needs a harness release, as contract events do (ADR 0014).
- **Own plugin data only.** This blocks add-on plugins, which in Foundry read the data of a popular module.
- **Any plugin writes any plugin data**, as Foundry allows for flags. Then no owner checks a change, and two plugins can break the data of a third.
- **A broken reference stops the campaign.** A plugin update that removes one name then makes a saved campaign impossible to open. Foundry turns off a module with a missing dependency and still loads the world.

## Consequences

- **The check.** A plugin writes the full name in its code, and the registry refuses a name whose prefix is not the name of the plugin that registers it. Rule keys get the same check. A plugin name has lower-case letters, digits and `_`, and no dot or `-`.
- **Settings.** The section of a plugin setting is the plugin name, so FlexTale's `difficulty.context` becomes `flextale.difficulty_context`. The engine sections `confirm` and `judgment` stay bare, with full names as keys, for example `confirm["ose.attack"]`.
- **State keys.** `combat` and `light` are engine state, and the ruleset stops seeding them. `dungeon` moves into engine time (ADR 0013). `kept_roll` moves to `state.ose.kept_roll`, and `encounter` to `state.flextale.encounter`. The spec confirms this list.
- **Map facts.** `dungeon_level` becomes `ose.dungeon_level`, and the wandering facts and `difficulty_context` take their prefix too.
- **Target sources.** A target source is an option of `addProcedure`, from the plugin that owns the procedure, with at most one for each procedure. `addTargetSource` goes away, and "the first target source wins" of leak L6 cannot happen.
- **The Referee** sees the full names in the `state` tool and in `propose`. A Referee tool for a plugin command writes the dot as `-`, for example `ose-monster_action`, because the Claude API allows only letters, digits, `_` and `-` in a tool name. Which plugin commands are tools is not decided here.
- **The web app** shows labels, never names. The full names stay in the WebSocket messages.
- **Broken references.** When a campaign opens, the registry checks each reference to a name: a trigger on an event, a roll button, a card citation. If a name is missing, the harness turns off the part that holds the reference and shows the player a warning that names the plugin and the name. A ruleset that fails to load still stops the campaign. ADR 0015's stop for two responders with no saved choice stays. A plugin can mark a reference as optional in its manifest, which phase 3 has not specified yet.
- **Extension.** An author who wants other plugins to change its data declares plugin events for it. A read of the data of a different plugin is not a stable API, so an owner can change the shape of its data, and the part that reads it then turns off with a warning. How the harness enforces the write rule, and what an add-on plugin can change, belong to the decision on how much a plugin can change.
- **Ironsworn.** An Ironsworn ruleset registers `ironsworn.face_danger` and its settings under `ironsworn.`, keeps its momentum and progress tracks in `state.ironsworn`, and needs no engine change. An Ironsworn oracle generator under `ironsworn_oracles.` never clashes with Mythic.
- **ADR 0008, ADR 0014 and ADR 0015.** This ADR gives the prefix form that ADR 0014 left open, adds the prefix check to the rule keys of ADR 0008, and settles the target source note of ADR 0015.

## Amendments

- Amended 2026-12-15, replaced by ADR 0022 on 2026-12-27: `combat_started` and `combat_joined` carry the `outcome` index of the `encounter` that brought the fight, when it had one. A module that rolled the encounter, such as FlexTale, marks that outcome from the engine combat events, so the ruleset writes no data of the module and emits no event that the module must declare.
