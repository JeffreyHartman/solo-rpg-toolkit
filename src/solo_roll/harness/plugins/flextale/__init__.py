"""The FlexTale generator plugin: its `dungeon` make procedure rolls a whole level, and as a stocker it rolls what an area holds.

The kind of each area of a FlexTale map lives in the plugin-only data of the map, `plugins["flextale"]["kinds"]`.
"""
from functools import partial
from pathlib import Path

from ...registry import Registry
from . import checks, encounters, layout, outcomes, simple_ai, treasure
from .rule_index import RULES
from .tabledata import CONTEXT_FACT, CONTEXTS

__all__ = ["FlextalePlugin"]


REFEREE_GUIDE = """## Generator: FlexTale

- Make a dungeon level with `make_map`, source `generator`, plugin `flextale`, procedure `dungeon`. It rolls the whole layout: `count` areas (default 12), and with `down` a "stairs down" link with no target in the area farthest from the entrance. The result names the entrance area.
- On a map whose stocker is `flextale` (the default for a map that FlexTale makes), the engine rolls what an area holds when the party first enters it, on a rest, and on every fourth backtrack. A map you make by hand has no stocker unless you name one. Read `encounter.current` in the state and describe exactly that: do not add traps, obstacles, secrets or monsters.
- A trap or obstacle with status `open` waits for a check. Propose `encounter_check` for the character; the engine sets the target number from the DC table.
- Monsters act through the engine's Simple AI. Never decide what a monster does or how much damage it deals.
- Treasure comes only from the `treasure` procedure, and the engine puts it into the party gear and coins.
"""


class FlextalePlugin:
    name = "flextale"
    kind = "generator"

    def __init__(self, data_dir: Path, ruleset: str = "osr"):
        """`data_dir` holds the imported tables. `ruleset` is the importer's suffix for per-ruleset tables."""
        self._data_dir = Path(data_dir)
        self._ruleset = ruleset

    def register(self, registry: Registry) -> None:
        registry.add_make_procedure(
            self, "dungeon", partial(layout.make_dungeon, self._data_dir), label="Roll a FlexTale dungeon level",
            params=layout.MAKE_PARAMS,
        )
        registry.add_referee_guide(REFEREE_GUIDE)
        registry.add_rules(RULES)
        outcomes.register(registry)
        checks.register(registry)
        treasure.register(registry, self._data_dir, self._ruleset)
        simple_ai.register(registry, self._data_dir)
        registry.add_state_default("encounter", encounters.initial_encounter)
        registry.add_setting("difficulty", "context", "Difficulty context", CONTEXTS, "A")
        registry.add_map_fact(
            self, CONTEXT_FACT, None, f"The FlexTale difficulty context of the map ({', '.join(CONTEXTS)}), or null for the campaign setting."
        )
        registry.add_stocker(self, {
            "area_revealed": encounters.reveal_trigger(self._data_dir, self._ruleset),
            "turn": encounters.rest_trigger(self._data_dir, self._ruleset),
            "moved": encounters.backtrack_trigger(self._data_dir, self._ruleset),
        })
