# A plugin is a ruleset or a module

ADR 0019 amends this decision: plugins are folders in the toolkit, with no stable API.

A plugin has one of two kinds. The ruleset is exactly one plugin for each campaign, and a module is any other plugin, with any number in a campaign. This is the Foundry VTT split of one system and many modules. The earlier split of generator and module (authored content) had no kind for most Foundry modules, for example a quest log, 3D dice, or automation for one system. "Generator" and "adventure" now say what a module does, and a module can do both.

The plugin system has two tiers. The stable tier is the engine events, the engine commands, the registry methods, and the client slots that the decision on plugin power picks. That tier is typed and versioned, and it gets a warning before a change. The open tier is everything else that a plugin can reach, for example the plugin data of a different plugin. It has no promise, and a break turns off one part with a warning (ADR 0016). We chose two tiers because Foundry also has a documented public API beside full access, and most breaks in Foundry come from the part with no promise. The one hard rule is ADR 0001: every write to state goes through the engine, so the Referee sees each change in its digest and the raw log records it.

## Considered options

- **Three kinds: ruleset, generator and module (phase 2).** A plugin that makes no content from tables and holds no authored content had no kind.
- **A fourth kind for an add-on to one ruleset**, as PF2e Workbench is in Foundry. A module that declares its rulesets does the same job with no new kind.
- **A separate registry type for each kind.** The compiler then stops a module that sets the coins, but there are two interfaces, and most methods are on both.
- **Only a stable API.** A plugin can then do only what the harness predicted, and an add-on plugin cannot read the data of a popular module.
- **Full access with no stable part, as Foundry has in practice.** Each harness update can then break any plugin with no warning.
- **Zero or one module of authored content.** Two adventures, for example a town and a dungeon, could then not be in one campaign. ADR 0015 already decides which plugin answers when two can.

## Consequences

- **Kinds.** `Plugin.kind` is `ruleset` or `module`. The Main menu asks for one ruleset and any number of modules.
- **Ruleset slots.** All plugins use one `Registry`. The registry refuses these slots to a module with a `PluginError` when the campaign opens: member fields, party fields, combat fields, coins, time units, the creation procedure, light sources and the clock.
- **Rulesets of a module.** A module declares the rulesets that it works with, for example `rulesets: ['ose']`. An empty list means any ruleset. The Main menu offers a module only with a ruleset on its list. The plugin manifest decides where the field lives.
- **Plugin power.** The decision on how much a plugin can change uses the two tiers for the client half, and it decides how the harness enforces the write rule.
- **Words.** `GLOSSARY.md` defines Module, Generator and Adventure this way. Phase 6 of the roadmap plays an adventure.
- **Ironsworn.** An Ironsworn ruleset and an Ironsworn oracles module are two plugins, and the oracles module also works with any other ruleset.
