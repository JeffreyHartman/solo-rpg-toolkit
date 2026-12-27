# The ruleset keeps each encounter

The stocker of a map rolls which monsters come (ADR 0015) and emits the `encounter` event. The ruleset answers it: it rolls everything else about the encounter and keeps the result as a record until the monsters are beaten or gone. We chose this so that the rolls have one place, whatever stocked the map. When the OSE wandering check rolled the distance, surprise and the reaction itself, an encounter that FlexTale rolled had none of them, and nothing kept the results.

## Considered options

- **Each stocker rolls the whole encounter.** Then FlexTale needs the distance, surprise and reaction rules of each ruleset, and each new stocker repeats them.
- **The engine keeps the record.** The distance, surprise and the reaction are OSE rules, and another ruleset has others. The engine would hold fields that only OSE reads.

## Consequences

- **The event.** `encounter` holds the cause, the monsters, the area and the outcome index of the stocker's roll. It holds no distance, surprise or reaction.
- **OSE.** The OSE encounter module (`plugins/ose/server/encounters.ts`) answers the event. For every cause it rolls the distance, the party's surprise, the monsters' surprise and the reaction, in that order, and shows them on one card.
- **The record.** It is OSE plugin data, `state.ose.encounters`, keyed by the id of the monster token. It goes when the token leaves the map, which the engine also does when the whole group is out of a fight.
- **Other rulesets.** A ruleset with other encounter rules, or none, answers the event in its own way. With no answer, the Referee is woken (ADR 0014).
