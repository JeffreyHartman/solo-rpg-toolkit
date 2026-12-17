# Engine events are declared, and some take exactly one responder

ADR 0019 amends this decision: plugins are folders in the toolkit, with no stable API.

Each engine event type has a declaration: a name, a kind, one line of documentation and a `zod` schema of its fields. A broadcast event tells what happened, and every trigger on it runs, as with Foundry VTT `Hooks.callAll`. A one-responder event asks for an answer, and exactly one trigger answers it. If no plugin answers, the Referee answers. We depart from Foundry for the one-answer case, for two reasons. Foundry `Hooks.call` lets the first handler in load order win, and Foundry `CONFIG` slots are function calls that the Referee cannot fill, because the Referee answers in a later turn.

## Considered options

- **Undeclared event names (phase 2).** Any string was an event type, and every trigger ran in plugin order. With OSE alone, no plugin answered `monster_turn`. With two monster AIs, each monster acted twice (leak L4 of the plugin neutrality check).
- **Foundry `Hooks.call`.** The first handler that returns `false` stops the others. Then the answer changes when the order of the campaign plugin list changes, and no message tells the player.
- **One-answer slots outside events, as Foundry `CONFIG` or the phase 2 stocker and closed-door procedure.** A slot returns at once, so the Referee cannot answer it, and the question does not go into the raw log.
- **"A plugin must answer" as a second fallback.** A campaign that lacks a plugin for an event did not open. We dropped it because the Referee can answer any question, as ADR 0004 permits, and a game that continues is better in solo play.
- **The Referee answers when a trigger crashes.** The crashed trigger can leave half of its change in the working state, and the bug stays hidden.

## Consequences

- **Engine events and plugin events.** The engine declares its events in one typed module, and only a harness release changes it. The contract events between plugin kinds are engine events, so a generator does not depend on one ruleset. A plugin declares its own events under its prefix. A plugin can trigger on any declared event, but only engine events are a stable API.
- **Checks.** A trigger or a responder on an undeclared event stops the campaign from opening with a `PluginError`. An event that is undeclared, or that does not match its schema, fails the command. These checks find plugin bugs in tests, not in play.
- **Registration.** `addTrigger` registers code on a broadcast event, and `addResponder` registers code on a one-responder event, so the registry counts the answers when the campaign opens.
- **Order.** The triggers of a broadcast event run in this order: engine, ruleset, generators, module. Within one kind, the order is the order of the campaign plugin list. There is no priority, and no trigger stops the triggers after it. The events of a trigger go into the raw log right after the event that fired it.
- **No answer.** The engine sends a wake (ADR 0005) whose reason names the event and says that no plugin answers it.
- **Two answers.** Two responders never both run. The provider setting picks one. Until a campaign sets it, two responders for one event stop the campaign from opening.
- **A crash.** A trigger or a responder that throws fails the command, and the state does not change. The player can then ask the Referee.
- **Phase 3 one-responder events.** `monster_turn`, `monster_decision`, `encounter` and `light_requested`. `encounter` replaces `combat_encounter` and `wandering_encounter`, with a field that tells the cause. All other engine events are broadcast events, for example `moved`, `area_revealed`, `time_passed` and `time_set` (ADR 0013).
- **Ironsworn.** An Ironsworn ruleset declares its own events under its prefix and triggers on engine events, with no engine change. With no monster AI, the Referee answers `monster_turn`.
- **Not decided here.** The form of the prefix follows the name rule of phase 3. The default of the provider setting, and whether the stocker of each map becomes a responder, follow the provider setting decision. Events in the web app follow the decision on how much a plugin can change.
