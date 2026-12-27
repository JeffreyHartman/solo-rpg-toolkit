# The ruleset keeps each encounter

The stocker of a map rolls which monsters come (ADR 0015) and emits the `encounter` event. The ruleset answers it: it rolls everything else about the encounter and keeps the result as a record until the monsters are beaten or gone. We chose this so that the rolls have one place, whatever stocked the map. When the OSE wandering check rolled the distance, surprise and the reaction itself, an encounter that FlexTale rolled had none of them, and nothing kept the results.

## Considered options

- **Each stocker rolls the whole encounter.** Then FlexTale needs the distance, surprise and reaction rules of each ruleset, and each new stocker repeats them.
- **The engine keeps the record.** The distance, surprise and the reaction are OSE rules, and another ruleset has others. The engine would hold fields that only OSE reads.

## Consequences

- **The event.** `encounter` holds the cause, the monsters, the area and the outcome index of the stocker's roll. It holds no distance, surprise or reaction.
- **OSE.** The OSE encounter module (`plugins/ose/server/encounters.ts`) answers the event. For every cause it rolls the distance, the party's surprise, the monsters' surprise and the reaction, in that order, and shows them on one card.
- **The start of a fight.** Only the reaction "Hostile" starts a fight by itself, or joins the fight that goes on. Any other group stands in the area with its token, and a wake asks the Referee to play it. From then on a fight starts by choice: the player attacks, or the Referee decides that the monsters do (ADR 0003). Both send `ose.start_fight`.
- **Surprise.** When exactly one side is surprised and no engine time has passed since the meeting, the other side has round 1 of the fight alone. The dungeon turn of the step into the area counts as time before the meeting, although the stocker rolls the encounter before that turn passes.
- **Walking away.** A step of the party out of an area where the monsters of an encounter stand wakes the Referee, who decides whether they follow.
- **The record.** It is OSE plugin data, `state.ose.encounters`, keyed by the id of the monster token, with the map and the area where the encounter began. It lasts while the token is on any map, so it stays when the Referee moves the token after the party through a link. It goes when the token is removed, which the engine also does when the whole group is out of a fight.
- **The end.** The ruleset emits the engine event `encounter_ended` when the record goes, with the result `won` when the whole group is out of a fight, and `parted` when the token was removed for another reason. The event carries the cause, the map and the area of the encounter, and the outcome index of the stocker's roll. A fight that ends with monsters left does not end their encounter.
- **The stocker follows the encounter, not the fight.** FlexTale keeps the combat outcome of its roll pending, and the treasure of the room locked, until `encounter_ended` names the map, the area and the index of that outcome. `combat_started` and `combat_joined` carry no `outcome`. This replaces the amendment of 2026-12-15 to ADR 0016.
- **A roll belongs to an area.** FlexTale keeps the roll of each area with something left in `state.flextale.encounter.rolls`, so a pending outcome lasts while the party is away and while other areas roll. The roll of the party's area is the current one: the trap check, the treasure and `State.md` read only that, so the treasure of a room is collected in that room. The next roll drops what play can no longer use, so that the state the Referee gets each turn stays small. An outcome is left while it waits for a check, for its monsters or to be collected, and an unfound secret is left too, because the Referee plays it when the party comes back. While monsters are pending in an area, no outcome there goes, so the outcome index in an encounter record stays true. The player view holds no roll, because one can change out of the party's sight.
- **Other rulesets.** A ruleset with other encounter rules, or none, answers the event in its own way. With no answer, the Referee is woken (ADR 0014).
