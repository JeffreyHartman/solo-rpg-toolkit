# A module asks the ruleset through contract events

ADR 0019 amends this decision: plugins are folders in the toolkit, with no stable API.

A module that works with any ruleset reads only engine state. When it needs a rule, it sends a one-responder contract event that the ruleset answers, and the Referee answers when no plugin does (ADR 0014). The first such event is a check: `check_requested` asks for a check with a difficulty, and `check_resolved` tells the outcome. We chose events over an adapter interface, as Token Action HUD uses in Foundry, because the Referee cannot fill a function call, each request goes into the raw log, and one event schema serves every ruleset. A module for named rulesets (ADR 0017) can also read the plugin data of those rulesets, in the open tier.

## Considered options

- **Direct reads (phase 2).** FlexTale read the OSE `abilities` and `saves` fields and rolled with OSE dice, so it worked with OSE only.
- **An adapter interface**, for example `ruleset.check(member, against, modifier)`. It is a direct call, but the Referee cannot answer it, and each new question adds a method.
- **The module's own number as the difficulty**, for example `{modifier: -2, scale: 'd20'}`. A ruleset with no d20, such as Ironsworn, must then guess.

## Consequences

- **What a module can add.** Under its plugin prefix (ADR 0016): procedures, make procedures, commands, judgment categories, tables, outcomes, chat cards, a rule index, a Referee guide, tracks, lists, campaign settings, plugin data, plugin events, triggers, responders, map facts, maps, and the stocker of a map. The module panel draws the tracks and lists of every module from data.
- **What a module must not do.** It fills no ruleset slot (ADR 0017). It changes items, coins, engine time, HP and the map only through engine commands and events. It changes the plugin data of a different plugin only through a plugin event of the owner (ADR 0016).
- **The check events.** `check_requested` is a one-responder engine event with a member, a difficulty, a reason and the source procedure. The ruleset answers with its own check, and the player picks the ability or save when the check needs one. `check_resolved` is a broadcast event with the request and the outcome. The phase 3 spec sets the fields.
- **The difficulty.** The engine defines five steps: easy, normal, hard, very hard and extreme. A module changes its own number to a step, and the ruleset changes the step to its own terms, for example a d20 modifier in OSE.
- **Items.** An item in `gear_found` can carry a kind and data, and the engine checks the data against the field specs of the ruleset kind. This changes the "Found treasure" consequence of ADR 0011. A module for named rulesets can add an item kind under its prefix, with field specs in the format of ADR 0009. A module can keep its own data under its prefix on any item, and only that module changes it. No phase 3 module needs a new kind or item data, so the spec decides when to build them. In phase 4, a module can add entries to the equipment list.
- **Referee tools.** Which module commands the Referee can call as tools is part of the decision on Referee tools for items and time.
- **FlexTale.** The trap check sends `check_requested`, and a trigger on `check_resolved` marks the trap resolved or sprung. `flextale.encounter_check` and its OSE code go away. The table family becomes the setting `flextale.table_family`, with the imported families as choices and `osr` as the default. Treasure still gives `gp`, and ADR 0011 makes it an item for a ruleset with no `gp`. Simple AI reads HP and combat rows, which are engine state, and answers `monster_turn` with `addResponder`.
- **Mythic GME.** The plugin is a module for any ruleset. Its chaos factor is a track, its threads and characters are lists, and it needs no ruleset fact.
- **Ironsworn.** An Ironsworn oracles module registers `ironsworn_oracles.ask_the_oracle` and its tables, reads no ruleset facts, and works with any ruleset. An Ironsworn ruleset answers `check_requested` with an action roll, and it changes the difficulty step to a challenge rank.
- **ADR 0014.** `check_requested` joins the phase 3 one-responder events.
