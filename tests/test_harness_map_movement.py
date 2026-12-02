"""Tests for where a step puts the party token (`mapgeometry.inner_point`) and for a drop on the gap of an exit."""
import copy

import pytest
from flextale_fakes import make_engine

from solo_roll.harness.campaign import create_campaign
from solo_roll.harness.engine import open_campaign
from solo_roll.harness.errors import DropError
from solo_roll.harness.mapgeometry import box, in_shape, inner_point
from solo_roll.harness.mapstate import fog, party_area, party_token
from solo_roll.rng import ScriptedDice

# The FlexTale level 2 of a playtest save, with every area hidden. Area 3 is an L shaped hall whose box middle is rock.
LEVEL_2 = {
    "name": "The Warren Depths",
    "size": [120, 180],
    "ground": "rock",
    "areas": {
        "area-1": {"name": "Area 1", "shape": [
            {"rect": [10, 70, 40, 40]}, {"rect": [25, 60, 10, 10]}, {"rect": [50, 85, 10, 10]}, {"rect": [25, 110, 10, 10]},
        ]},
        "area-2": {"name": "Area 2", "shape": [{"rect": [10, 10, 40, 40]}, {"rect": [50, 25, 10, 10]}, {"rect": [25, 50, 10, 10]}]},
        "area-3": {"name": "Area 3", "shape": [{"poly": [
            [85, 85], [95, 85], [95, 95], [95, 120], [85, 120], [85, 95], [60, 95], [60, 85],
        ]}]},
        "area-4": {"name": "Area 4", "shape": [{"poly": [[85, 25], [95, 25], [95, 35], [85, 35], [60, 35], [60, 25]]}]},
        "area-5": {"name": "Area 5", "shape": [{"rect": [70, 130, 40, 40]}, {"rect": [85, 120, 10, 10]}]},
    },
    "connections": [
        {"id": "area-1-area-2", "a": "area-1", "b": "area-2", "label": "north door", "door": {"state": "open"}},
        {"id": "area-1-area-3", "a": "area-1", "b": "area-3", "label": "east passage"},
        {"id": "area-2-area-4", "a": "area-2", "b": "area-4", "label": "east passage"},
        {"id": "area-3-area-5", "a": "area-3", "b": "area-5", "label": "south door", "door": {"state": "open"}},
    ],
}


class BareRuleset:
    name = "bare"
    kind = "ruleset"

    def register(self, registry):
        pass


def level_2_engine(tmp_path, start="area-1"):
    campaign = create_campaign(
        tmp_path / "level-2", plugins=["bare"], map_data=copy.deepcopy(LEVEL_2), start=start, party=[{"name": "Brannoc"}]
    )
    return open_campaign(campaign, ScriptedDice([]), {"bare": BareRuleset})


def token_point(engine):
    token = party_token(engine.state())
    return token["x"], token["y"]


def test_inner_point_is_the_box_middle_when_that_lies_inside():
    assert inner_point([{"rect": [10, 70, 40, 40]}], 10) == [30, 90]


def test_inner_point_of_an_l_hall_lies_inside_the_hall():
    shape = LEVEL_2["areas"]["area-3"]["shape"]

    assert in_shape(shape, tuple(inner_point(shape, 10)))


def test_a_step_into_an_l_hall_puts_the_token_inside_its_shape(tmp_path):
    engine = level_2_engine(tmp_path)

    engine.act({"type": "move", "to": "area-3"})

    assert in_shape(LEVEL_2["areas"]["area-3"]["shape"], token_point(engine))


def test_a_step_into_a_turned_hall_of_a_made_dungeon_puts_the_token_inside_its_shape(tmp_path):
    engine = make_engine(tmp_path, [1, 5, 1, 1, 1, 1])  # straight hall, left turn hall, straight hall; no encounters
    engine.act({"type": "make_map", "source": "generator", "plugin": "flextale", "procedure": "dungeon",
                "map": "dungeon", "reason": "The party finds a way down.", "params": {"count": 3}}, actor="referee")
    engine.act({"type": "place_party", "map": "dungeon", "area": "area-1", "reason": "They climb down."}, actor="referee")
    shape = engine.state()["maps"]["dungeon"]["areas"]["area-2"]["shape"]
    x0, y0, x1, y1 = box(shape)
    assert not in_shape(shape, ((x0 + x1) / 2, (y0 + y1) / 2))

    engine.act({"type": "move", "to": "area-2"})

    assert in_shape(shape, token_point(engine))


@pytest.mark.parametrize("at, to", [([65, 90], "area-3"), ([62, 88], "area-3"), ([30, 55], "area-2")])
def test_a_drop_on_the_gap_toward_a_hidden_area_steps_through_it(tmp_path, at, to):
    engine = level_2_engine(tmp_path)

    events = engine.act({"type": "drop", "at": at})

    assert party_area(engine.state()) == to
    assert fog(engine.state(), to) == "explored"
    assert [e["type"] for e in events] == ["area_revealed", "wake", "moved"]
    assert in_shape(LEVEL_2["areas"][to]["shape"], token_point(engine))


@pytest.mark.parametrize("at", [[100, 10], [80, 100], [5, 140]])
def test_a_drop_on_rock_far_from_any_gap_is_still_refused(tmp_path, at):
    engine = level_2_engine(tmp_path)
    before = engine.state()

    with pytest.raises(DropError, match="the party knows of no area there"):
        engine.act({"type": "drop", "at": at})

    assert engine.state() == before


def test_a_drop_on_the_gap_of_an_exit_from_another_area_is_refused(tmp_path):
    engine = level_2_engine(tmp_path)

    with pytest.raises(DropError, match="the party knows of no area there"):
        engine.act({"type": "drop", "at": [55, 30]})  # the gap from Area 2 to Area 4
