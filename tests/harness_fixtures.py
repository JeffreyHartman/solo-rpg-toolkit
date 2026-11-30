"""A small hand-made map and a campaign built from it, for harness tests."""
from pathlib import Path

from solo_roll import OSE_DATA_DIR
from solo_roll.harness.campaign import create_campaign
from solo_roll.harness.engine import Engine, open_campaign
from solo_roll.harness.plugins import builtin_plugins
from solo_roll.harness.plugins.ose import OsePlugin
from solo_roll.rng import DiceSource, ScriptedDice

BUILTIN_PLUGINS = builtin_plugins(Path("/nonexistent/flextale-data"), OSE_DATA_DIR)
"""The shipped plugins, with a FlexTale data folder that does not exist. Tests that roll FlexTale tables replace it."""

HAND_MADE_MAP = {
    "name": "Hand-made keep",
    "areas": {
        "gate": {"name": "Gatehouse", "shape": [{"rect": [0, 40, 40, 30]}]},
        "hall": {"name": "Long Hall", "shape": [{"rect": [60, 40, 60, 30]}]},
        "crypt": {"name": "Crypt", "shape": [{"rect": [60, 0, 40, 30]}]},
    },
    "connections": [
        {"id": "gate-hall", "a": "gate", "b": "hall", "label": "east arch"},
        {"id": "hall-crypt", "a": "hall", "b": "crypt", "label": "north stair"},
    ],
}

TEST_RULES = {"test.rule": {"book": "Test Book", "section": "Test rule", "pages": "1", "file": "test.md", "heading": "Test rule"}}
"""A synthetic rule index entry for the cards of a plugin that a test defines."""

NO_WANDERING_PLUGINS = {**BUILTIN_PLUGINS, "ose": lambda: OsePlugin(OSE_DATA_DIR, wandering=None)}
"""The built-in plugins with no wandering checks, so a move consumes no dice."""


def make_campaign(root: Path) -> Path:
    return create_campaign(
        root / "campaign",
        plugins=["ose"],
        map_data=HAND_MADE_MAP,
        start="gate",
        party=[{"name": "Brannoc"}],
    )


def open_engine(campaign_dir: Path, dice: DiceSource | None = None) -> Engine:
    return open_campaign(campaign_dir, dice or ScriptedDice([]), NO_WANDERING_PLUGINS)


def goblin_fight(map_id: str, token: str | None = None) -> dict:
    """An OSE fight in the engine's combat frame against one goblin `m1`, before its first initiative roll."""
    return {
        "map": map_id, "round": 0, "phase_label": "party acts",
        "rows": [{"id": "m1", "name": "goblin", "token": token, "out": False, "hp": {"value": 4, "max": 4},
                  "status": "alive"}],
        "plugins": {"ose": {"phase": "party", "first": "party", "acted": [], "waiting": [], "outcomes": [],
                            "stats": {"m1": {"ac": 6, "thac0": 19, "damage": "1d6", "generic": False}}}},
    }


def turn_ends(message: dict) -> bool:
    """True for the `turn` message that says the last queued Referee turn ended."""
    return message.get("type") == "turn" and message.get("running") is False
