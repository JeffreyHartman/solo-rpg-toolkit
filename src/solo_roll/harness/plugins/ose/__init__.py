"""The OSE ruleset plugin: the dungeon turn, the turn cost of a step, ability checks, saving throws and stuck doors."""
from pathlib import Path
from typing import Any

from ...light import LIGHT, LIGHT_REQUESTED
from ...registry import Registry
from . import checks, combat, doors, dungeon_turn
from .rule_index import RULES
from .character import CREATE_CHARACTER_INPUTS, CREATE_CHARACTER_OUTCOMES, MEMBER_FIELDS, create_character, derive_member

__all__ = ["COINS", "OsePlugin"]

COINS = {"cp": "Copper", "sp": "Silver", "ep": "Electrum", "gp": "Gold", "pp": "Platinum"}

REFEREE_GUIDE = """## Ruleset: Old-School Essentials (OSE)

- Play in the spirit of OSE: a dangerous dungeon, scarce light, and choices with consequences.
- Move the party between areas only with the `move` engine tool, by area id, or through a link, such as a staircase, by link id.
- The dungeon level and the wandering check settings are map facts of each map: `dungeon_level`, `wandering_table`, `wandering_interval`, `wandering_die`, and `wandering_chance`.
- A step through a closed door rolls to force it on its own, so do not propose a roll for a stuck door. A door the party knows is locked needs your ruling.
- A successful Search finds the hidden secret doors and door traps of the party area on its own. A step through a door with a hidden trap springs it on its own, and you narrate the result.
- A rolled combat encounter starts a fight by itself. For monsters that you place with the token tool, call `start_fight` with their token ids when the fight begins, before you propose any attack. With no fight, the engine refuses `attack` and `special_action`.
- In combat, propose the owner's `attack` and `special_action` for the character the player describes. The engine rolls initiative and attacks and applies all damage. A plugin such as the FlexTale Simple AI runs the monsters; with none, the monsters in `combat.plugins.ose.waiting` wait for you to pick each action with `monster_action`. Read `combat` in the state (each foe is a row of `combat.rows`) and narrate its events; never invent damage or hit points.
- A torch or lantern the party lights goes into the light with `edit` and change `light`: a torch burns 6 turns, a lantern 24. Mention the light source only when it goes out next turn or goes out, not every turn.
- When the party is empty, help the player pick a class, a name and a short description. Then call `create_character` with the inputs `class`, `character_name` and `description`; the engine rolls the 3d6 abilities in order. Scores that miss the class minimums are kept, the card lists the classes they qualify for, and the next call uses those scores.
"""


class OsePlugin:
    name = "ose"
    kind = "ruleset"
    campaign_settings = {"ose": {rule: "on" for rule in combat.OPTIONAL_RULES}}
    """The settings a new campaign starts with: both optional rules, as `templates/ose/rules/combat.md` chooses."""

    def __init__(
        self,
        data_dir: Path,
        wandering: dict[str, Any] | None = dungeon_turn.DEFAULT_WANDERING,
    ):
        """`data_dir` holds `tables/ose/`. `wandering` gives the defaults of the wandering map facts, or None for no checks."""
        self._data_dir = Path(data_dir)
        self._wandering = wandering

    def register(self, registry: Registry) -> None:
        registry.add_referee_guide(REFEREE_GUIDE)
        registry.add_rules(RULES)
        registry.add_judgment_category("rules", "Rules the OSE book leaves open")
        registry.add_member_fields(self, MEMBER_FIELDS)
        registry.set_coins(self, COINS)
        registry.add_combat_fields(self, combat.COMBAT_FIELDS)
        registry.add_state_default("dungeon", dungeon_turn.initial_dungeon)
        registry.add_state_default(LIGHT, dungeon_turn.initial_light)
        registry.set_clock(self, dungeon_turn.clock)
        registry.set_light_sources(self, list(dungeon_turn.LIGHT_TURNS))
        for key, (default, description) in dungeon_turn.map_facts(self._wandering).items():
            registry.add_map_fact(self, key, default, description)
        registry.add_state_default("kept_roll", lambda _state: None)
        registry.add_procedure(
            "create_character", create_character, label="Create a character", inputs=CREATE_CHARACTER_INPUTS,
            outcomes=CREATE_CHARACTER_OUTCOMES, rule="ose.creating_a_character",
        )
        registry.set_creation_procedure(self, "create_character")
        registry.add_trigger("mechanics", derive_member)
        for name in ("search", "listen"):
            registry.add_procedure(
                name, dungeon_turn.ROLLS[name](self._data_dir), label=dungeon_turn.PROCEDURE_LABELS[name],
                outcomes=dungeon_turn.OUTCOMES[name], rule=dungeon_turn.RULES[name],
            )
        registry.add_outcomes("wandering_check", dungeon_turn.OUTCOMES["wandering_check"], rule="ose.wandering_check")
        registry.add_procedure("rest", dungeon_turn.rest, label=dungeon_turn.PROCEDURE_LABELS["rest"])
        registry.add_action_provider(dungeon_turn.dungeon_actions)
        registry.add_trigger("turn", dungeon_turn.darkness_trigger)
        registry.add_trigger("turn", dungeon_turn.wandering_trigger(self._data_dir))
        registry.add_trigger("moved", dungeon_turn.move_trigger)
        registry.add_trigger(LIGHT_REQUESTED, dungeon_turn.light_trigger)
        checks.register(registry)
        doors.register(registry, self)
        combat.register(registry, self._data_dir)

