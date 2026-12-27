# The stocker of a map makes every encounter roll on it, and a provider setting picks one responder

ADR 0019 amends this decision: plugins are folders in the toolkit, with no stable API.

ADR 0022 narrows this decision: the stocker rolls which monsters come, and the ruleset rolls and keeps the rest of the encounter.

The stocker of a map (ADR 0006) makes every encounter roll on that map: the content of an area on first entry, a rest encounter, a backtrack encounter and the wandering monster check. The OSE wandering check is a stocking trigger of an OSE stocker, not a trigger on every map. We chose this because the OSE wandering check and the FlexTale rest encounter both rolled on a rest turn (leak L6 of the plugin neutrality check), and FlexTale's rolls are meant to replace the wandering check of the ruleset. The stocker already picks one plugin for each map, so the fix adds no new setting.

The provider setting is a campaign setting with one choice for each one-responder event (ADR 0014) that two or more plugins answer. The choices are each plugin that answers it and the Referee. In phase 3, no one-responder event has two responders: OSE answers `encounter`, `monster_decision` and `light_requested`, and FlexTale answers `monster_turn`.

## Considered options

- **Every trigger runs (phase 2).** On a FlexTale map, the party got an OSE wandering check every two dungeon turns and a FlexTale roll on each rest and backtrack, so about twice the encounters that either book intends.
- **A provider for each kind of question.** A campaign setting names the plugin for encounters, area content, monster actions and yes or no questions, and each trigger declares its kind. That is a second model beside the stocker, and phase 3 has only one clash for it to settle.
- **FlexTale switches off the OSE check.** A FlexTale `make` sets the OSE map fact `wandering_table` to null. Then FlexTale writes an OSE map fact and works only with OSE.
- **A shared yes or no event.** An engine one-responder event that the Mythic fate check or an Ironsworn oracle answers. We left it out because Mythic is the only phase 3 oracle, and its fate check works as a Mythic procedure.

## Consequences

- **Default stocker.** A map that a generator `make` procedure makes gets that generator as its stocker if it is a registered stocker, as ADR 0006 says. Any other map, from the Referee or from a module, gets the ruleset as its stocker if the ruleset is a registered stocker, else none. The Referee changes the stocker of any map with `set_map`, also to none.
- **No stocker.** On a map with no stocker, no plugin rolls an encounter. The Referee decides when monsters come.
- **Settlement.** A settlement (ADR 0006) has no stocker, and the engine refuses one.
- **OSE.** OSE registers a stocker. Its stocking trigger on `time_passed` makes the wandering check, with the wandering map facts of ADR 0006. The darkness trigger stays a trigger on every map. This changes the wandering trigger of ADR 0013.
- **Provider setting.** A new campaign saves the first responder of each such event, in the run order of ADR 0014: engine, ruleset, generators, module, then the campaign plugin list. The new-campaign form shows that choice, and the player changes it in the settings menu at any time. The Referee does not change it.
- **Two responders with no saved choice.** The campaign stops opening, as ADR 0014 says. Only a plugin added to a campaign after it was made can cause this, which needs plugin discovery (phase 6).
- **Target sources.** The name rule of phase 3 settles "the first target source wins" of leak L6. Each target source is for a procedure under the name of its own plugin, so two never clash.
- **Ironsworn.** An Ironsworn ruleset registers no stocker, so its maps have none and the Referee decides encounters with the oracles. No engine change.
- **ADR 0006 and ADR 0014.** This ADR adds the wandering check and the default for maps with no generator to the "Stocking" consequence of ADR 0006. It gives the default of the provider setting that ADR 0014 left open.
