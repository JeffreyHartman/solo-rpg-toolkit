"""Tests for stockers: the engine runs the stocking triggers of the stocker that a map names, only on that map."""
import copy

import pytest

from flextale_fakes import enter, make_engine
from harness_fixtures import HAND_MADE_MAP

from solo_roll.harness.campaign import create_campaign
from solo_roll.harness.engine import open_campaign
from solo_roll.harness.errors import PluginError, StockerError
from solo_roll.harness.registry import Registry
from solo_roll.rng import ScriptedDice


def encounters(events):
    return [e for e in events if e["type"] == "encounter"]


def test_on_a_map_with_no_stocker_flextale_rolls_nothing_on_entry_rest_or_backtrack(tmp_path):
    engine = make_engine(tmp_path, [], stocker=None)  # ScriptedDice runs out if anything rolls

    events = enter(engine)
    events += engine.act({"type": "procedure", "name": "rest"})
    for to in ["start", "area-2"] * 4:
        events += engine.act({"type": "move", "to": to})

    assert encounters(events) == []
    assert engine.state()["encounter"]["current"] is None


TOWN = {
    "type": "make_map", "source": "referee", "map": "town", "name": "Town", "reason": "a market town",
    "size": [100, 40],
    "areas": [
        {"id": "square", "name": "Square", "shape": [{"rect": [0, 0, 30, 30]}]},
        {"id": "alley", "name": "Alley", "shape": [{"rect": [50, 0, 30, 30]}]},
    ],
    "connections": [{"id": "square-alley", "a": "square", "b": "alley"}],
}


def walk_into_the_town(engine):
    engine.act({"type": "place_party", "map": "town", "area": "square", "reason": "the party arrives"}, actor="referee")
    return engine.act({"type": "move", "to": "alley"})


def test_a_map_that_the_referee_made_with_flextale_as_its_stocker_rolls_flextale_encounters(tmp_path):
    engine = make_engine(tmp_path, [3])  # no encounter
    engine.act({**TOWN, "stocker": "flextale"}, actor="referee")

    [rolled] = encounters(walk_into_the_town(engine))

    assert rolled["area"] == "alley"
    assert engine.state()["encounter"]["current"]["table"] == "quickstart/hallway-encounter-a"


def test_a_map_that_the_referee_made_has_no_stocker_by_default(tmp_path):
    engine = make_engine(tmp_path, [])
    engine.act(TOWN, actor="referee")

    assert encounters(walk_into_the_town(engine)) == []
    assert engine.state()["maps"]["town"]["stocker"] is None


def test_set_map_changes_the_stocker_and_the_next_entry_follows_it(tmp_path):
    engine = make_engine(tmp_path, [3])  # one roll: no encounter

    engine.act({"type": "set_map", "map": "level-1", "change": "stocker", "stocker": None, "reason": "a quiet hall"},
               actor="referee")
    quiet = enter(engine, "chamber")
    engine.act({"type": "set_map", "change": "stocker", "stocker": "flextale", "reason": "it stirs"}, actor="referee")
    engine.act({"type": "move", "to": "start"})
    rolled = enter(engine, "area-2")

    assert encounters(quiet) == []
    assert [e["area"] for e in encounters(rolled)] == ["area-2"]


@pytest.mark.parametrize("command", [
    {**TOWN, "stocker": "nobody"},
    {"type": "make_map", "source": "generator", "plugin": "flextale", "procedure": "dungeon", "map": "dungeon",
     "reason": "a way down", "params": {"count": 1}, "stocker": "nobody"},
    {"type": "set_map", "change": "stocker", "stocker": "nobody", "reason": "x"},
])
def test_the_engine_refuses_a_stocker_that_is_not_registered_and_changes_nothing(tmp_path, command):
    engine = make_engine(tmp_path, [11])  # a make rolls one dead end
    before = engine.state()

    with pytest.raises(StockerError, match="nobody"):
        engine.act(command, actor="referee")

    assert engine.state() == before


def test_a_generator_map_has_its_generator_as_stocker_unless_the_referee_names_another(tmp_path):
    engine = make_engine(tmp_path, [11, 11])  # each make rolls one dead end
    make = {"type": "make_map", "source": "generator", "plugin": "flextale", "procedure": "dungeon",
            "reason": "a way down", "params": {"count": 1}}

    engine.act({**make, "map": "own"}, actor="referee")
    engine.act({**make, "map": "none", "stocker": None}, actor="referee")

    maps = engine.state()["maps"]
    assert (maps["own"]["stocker"], maps["none"]["stocker"]) == ("flextale", None)


class CountingStocker:
    """A fake ruleset that is a stocker: each move on a map that names it emits a `stocked` event."""

    name = "counter"
    kind = "ruleset"

    def register(self, registry):
        registry.add_stocker(self, {"moved": lambda state, event, ctx: [
            {"type": "stocked", "map": event["map"], "area": event["to"], "text": "Stocked."}
        ]})


def test_a_fake_stocker_runs_only_on_the_map_that_names_it(tmp_path):
    stairs = {"id": "down", "area": "hall", "label": "stairs down", "target": {"map": "below", "area": "gate"}}
    below = {**copy.deepcopy(HAND_MADE_MAP), "name": "Below"}
    campaign = create_campaign(
        tmp_path / "campaign", ["counter"], {**copy.deepcopy(HAND_MADE_MAP), "stocker": "counter", "links": [stairs]},
        "gate", [{"name": "Brannoc"}], extra_maps={"below": below},
    )
    engine = open_campaign(campaign, ScriptedDice([]), {"counter": CountingStocker})

    above = engine.act({"type": "move", "to": "hall"})
    down = engine.act({"type": "move", "link": "down"})
    there = engine.act({"type": "move", "to": "hall"})

    assert [e["area"] for e in above if e["type"] == "stocked"] == ["hall"]
    assert [e for e in down + there if e["type"] == "stocked"] == []


def test_a_plugin_registers_as_a_stocker_only_once():
    registry = Registry()
    registry.add_stocker(CountingStocker(), {})

    with pytest.raises(PluginError, match="counter"):
        registry.add_stocker(CountingStocker(), {})
