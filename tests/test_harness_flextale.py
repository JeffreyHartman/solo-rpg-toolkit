"""Tests for the FlexTale `make` procedure: a whole dungeon map rolled on synthetic tables, through `make_map`."""
import pytest

from flextale_fakes import DEFAULT_TABLES, make_engine

from solo_roll.harness.errors import FlextaleDataError, IllegalActionError
from solo_roll.harness.mapgeometry import box, touches

CELL = 60
"""The side of the square that one FlexTale piece fills, in map units."""


def make(engine, **params):
    facts = params.pop("facts", None)
    command = {"type": "make_map", "source": "generator", "plugin": "flextale", "procedure": "dungeon",
               "map": "dungeon", "reason": "The party finds a way down.", "params": params}
    if facts:
        command["facts"] = facts
    events = engine.act(command, actor="referee")
    return events[0], engine.state()["maps"]["dungeon"]


def between(a_map, a, b):
    return next(c for c in a_map["connections"] if {c["a"], c["b"]} == {a, b})


def square(a_map, area_id):
    """The column and row of the square of `CELL` map units that holds the area."""
    x0, y0, x1, y1 = box(a_map["areas"][area_id]["shape"])
    return int((x0 + x1) / 2 // CELL), int((y0 + y1) / 2 // CELL)


def test_make_rolls_the_asked_number_of_areas_from_an_entrance_with_doors(tmp_path):
    engine = make_engine(tmp_path, [1, 1, 3])  # straight hall, straight hall, straight chamber

    made, the_map = make(engine, count=3)

    assert made["entrance"] == "area-1"
    assert list(the_map["areas"]) == ["area-1", "area-2", "area-3"]
    assert [a["name"] for a in the_map["areas"].values()] == ["Area 1", "Area 2", "Area 3"]
    assert the_map["source"] == {"kind": "generator", "plugin": "flextale", "procedure": "dungeon"}
    assert "door" not in between(the_map, "area-1", "area-2")
    assert between(the_map, "area-2", "area-3")["door"] == {"state": "closed"}
    assert {a["fog"] for a in the_map["areas"].values()} == {"hidden"}


def test_the_kind_of_each_area_is_plugin_only_data_of_the_map(tmp_path):
    engine = make_engine(tmp_path, [1, 3, 11])  # hall, chamber, dead end

    _, the_map = make(engine, count=3)

    assert the_map["plugins"]["flextale"]["kinds"] == {"area-1": "hall", "area-2": "chamber", "area-3": "dead-end"}
    assert all("kind" not in a for a in the_map["areas"].values())


def test_at_the_count_each_open_way_out_becomes_a_wall(tmp_path):
    engine = make_engine(tmp_path, [13, 1])  # a 4-way entrance; only one more area fits

    _, the_map = make(engine, count=2)

    assert len(the_map["areas"]) == 2
    assert [(c["a"], c["b"]) for c in the_map["connections"]] == [("area-1", "area-2")]


def test_make_grows_breadth_first_from_the_entrance(tmp_path):
    engine = make_engine(tmp_path, [13, 1, 1, 1, 1])  # a 4-way entrance, then straight halls

    _, the_map = make(engine, count=5)

    x, y = square(the_map, "area-1")
    assert square(the_map, "area-2") == (x, y - 1)  # straight on, north
    assert square(the_map, "area-3") == (x - 1, y)  # left
    assert square(the_map, "area-4") == (x + 1, y)  # right
    assert square(the_map, "area-5") == (x, y - 2)  # the first branch grows on only after all three
    assert between(the_map, "area-2", "area-5")


def test_a_map_whose_branches_all_end_early_is_smaller_than_the_count(tmp_path):
    engine = make_engine(tmp_path, [1, 11])  # a straight hall, then a dead end

    made, the_map = make(engine)

    assert len(the_map["areas"]) == 2
    assert made["entrance"] == "area-1"


def test_a_way_into_a_space_that_an_area_fills_becomes_a_wall(tmp_path):
    engine = make_engine(tmp_path, [6, 5, 5, 5])  # right, then three left turns lead back to the entrance

    _, the_map = make(engine)

    assert len(the_map["areas"]) == 4
    assert len(the_map["connections"]) == 3


def test_connected_areas_touch_inside_the_map_bounds_and_others_do_not(tmp_path):
    engine = make_engine(tmp_path, [6, 5, 5, 5])

    _, the_map = make(engine)

    shapes = {k: a["shape"] for k, a in the_map["areas"].items()}
    linked = {frozenset((c["a"], c["b"])) for c in the_map["connections"]}
    for a in shapes:
        for b in shapes:
            if a < b:
                assert touches(shapes[a], shapes[b], 0.5) == (frozenset((a, b)) in linked), (a, b)
    width, height = the_map["size"]
    for shape in shapes.values():
        x0, y0, x1, y1 = box(shape)
        assert 0 <= x0 and 0 <= y0 and x1 <= width and y1 <= height


def test_a_piece_with_an_obstacle_rolls_the_obstacle_table_for_a_locked_door(tmp_path):
    engine = make_engine(tmp_path, [1, 15, 16, 6])  # hall; hall with obstacle: a reroll, then a locked door

    _, the_map = make(engine, count=2)

    assert between(the_map, "area-1", "area-2")["door"] == {"state": "locked"}


def test_a_trapped_and_locked_door_gets_a_hidden_trap(tmp_path):
    engine = make_engine(tmp_path, [1, 15, 11])

    _, the_map = make(engine, count=2)

    door = between(the_map, "area-1", "area-2")["door"]
    assert door["state"] == "locked"
    assert door["trap"]["state"] == "hidden"
    assert door["trap"]["resets"] is False


def test_an_obstacle_that_is_no_door_leaves_an_open_way(tmp_path):
    engine = make_engine(tmp_path, [1, 15, 1])  # rubble

    _, the_map = make(engine, count=2)

    assert "door" not in between(the_map, "area-1", "area-2")


def test_a_roll_again_result_rolls_the_piece_again(tmp_path):
    engine = make_engine(tmp_path, [17, 11])

    _, the_map = make(engine)

    assert the_map["plugins"]["flextale"]["kinds"] == {"area-1": "dead-end"}


def test_with_down_the_area_farthest_from_the_entrance_holds_a_stairs_down_link_with_no_target(tmp_path):
    engine = make_engine(tmp_path, [7, 1, 11, 1])  # fork left/right; the left hall goes on, the right is a dead end

    _, the_map = make(engine, count=4, down=True)

    assert the_map["links"] == [{"id": "stairs-down", "area": "area-4", "label": "stairs down", "target": None}]


def test_without_down_the_map_has_no_link(tmp_path):
    engine = make_engine(tmp_path, [1, 1])

    _, the_map = make(engine, count=2)

    assert the_map["links"] == []


def test_the_difficulty_context_fact_picks_the_map_table(tmp_path):
    tables = {**DEFAULT_TABLES, "map-generator-c": [(1, 20, "Dead end chamber")]}
    engine = make_engine(tmp_path, [1], tables=tables)

    _, the_map = make(engine, facts={"difficulty_context": "C"})

    assert the_map["plugins"]["flextale"]["kinds"] == {"area-1": "dead-end"}
    assert the_map["facts"] == {"difficulty_context": "C"}


def test_make_needs_a_count_of_one_or_more(tmp_path):
    engine = make_engine(tmp_path, [1])

    with pytest.raises(IllegalActionError, match="count"):
        make(engine, count=0)


def test_missing_tables_raise_an_error_naming_the_import_command(tmp_path):
    engine = make_engine(tmp_path, [1], drop=("map-generator-a",))

    with pytest.raises(FlextaleDataError, match="solo-flextale-import"):
        make(engine)
    assert "dungeon" not in engine.state()["maps"]


def test_the_party_enters_a_made_map_and_its_first_entry_rolls_the_encounter_of_the_area_kind(tmp_path):
    engine = make_engine(tmp_path, [1, 3, 3, 1])  # hall, chamber; the chamber's door is forced with a 3; no encounter
    make(engine, count=2)
    engine.act({"type": "place_party", "map": "dungeon", "area": "area-1", "reason": "They climb down."}, actor="referee")

    events = engine.act({"type": "move", "to": "area-2"})

    [encounter] = [e for e in events if e["type"] == "encounter"]
    assert (encounter["area"], encounter["source"]) == ("area-2", "new area")
    assert engine.state()["encounter"]["current"]["table"] == "quickstart/chamber-encounter-a"


def test_flextale_offers_no_explore_action_of_its_own(tmp_path):
    engine = make_engine(tmp_path, [])

    assert [a for a in engine.available_actions() if a["command"]["type"] == "explore"] == []
