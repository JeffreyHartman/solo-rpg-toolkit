"""Tests for the FlexTale generator plugin: exploring an open exit through the engine."""
import json
from pathlib import Path

import pytest
from harness_fixtures import BUILTIN_PLUGINS

from solo_roll import OSE_DATA_DIR
from solo_roll.harness.campaign import create_campaign
from solo_roll.harness.engine import open_campaign
from solo_roll.harness.errors import FlextaleDataError, IllegalActionError
from solo_roll.harness.plugins import builtin_plugins
from solo_roll.harness.plugins.ose import OsePlugin
from solo_roll.harness.plugins.flextale import FlextalePlugin, open_exits
from solo_roll.rng import ScriptedDice
from solo_roll.harness.mapstate import area, area_bounds, areas, exits, fog, party_area

TABLE = "quickstart/map-generator-a"
FAKE_RESULT = "A fake chamber with a fake fountain"

MAP = {
    "name": "Fake dungeon",
    "areas": {"start": {"name": "Start", "shape": [{"rect": [0, 0, 40, 30]}]}},
    "connections": [],
    "plugins": {"flextale": {"open_exits": [
        {"id": "e1", "area": "start", "side": "e", "label": "east door"},
        {"id": "e2", "area": "start", "side": "s", "label": "south door"},
    ]}},
}


def write_fake_table(data_dir: Path) -> None:
    path = data_dir / "tables" / "quickstart" / "map-generator-a.json"
    path.parent.mkdir(parents=True)
    (path.parent / "chamber-encounter-a.json").write_text(
        json.dumps({"name": "quickstart/chamber-encounter-a", "dice": "d20",
                    "ranges": [{"min": 1, "max": 20, "result": "No Encounter"}]})
    )
    path.write_text(
        json.dumps(
            {
                "name": TABLE,
                "dice": "d20",
                "ranges": [
                    {"min": 1, "max": 10, "result": "A fake corridor"},
                    {"min": 11, "max": 20, "result": FAKE_RESULT},
                ],
            }
        )
    )


def make_engine(tmp_path: Path, rolls: list[int], data_dir: Path | None = None):
    data = data_dir or tmp_path / "data"
    root = create_campaign(
        tmp_path / "campaign", ["ose", "flextale"], MAP, "start", [{"name": "Brannoc"}]
    )
    factories = {**BUILTIN_PLUGINS, "ose": lambda: OsePlugin(OSE_DATA_DIR, wandering=None), "flextale": lambda: FlextalePlugin(data)}
    return open_campaign(root, ScriptedDice(rolls), factories)


def explore_ids(engine):
    return [a["id"] for a in engine.available_actions() if a["command"]["type"] == "explore"]


def test_every_open_exit_of_the_current_area_is_an_explore_action(tmp_path):
    engine = make_engine(tmp_path, [])
    assert explore_ids(engine) == ["explore:e1", "explore:e2"]


def test_explore_places_a_connected_area_and_moves_the_party_in(tmp_path):
    write_fake_table(tmp_path / "data")
    engine = make_engine(tmp_path, [15, 1])
    engine.act({"type": "explore", "exit": "e1"})
    state = engine.state()
    new_id = party_area(state)
    assert new_id != "start"
    new = area(state, new_id)
    assert fog(state, new_id) == "explored"
    assert new["description"] == FAKE_RESULT
    [(connection, far)] = exits(state, "start")
    assert far == new_id and (connection["a"], connection["b"]) == ("start", new_id)
    assert connection["label"] == "east door"
    assert [e["id"] for e in open_exits(state, "start")] == ["e2"]


def test_new_area_sits_beside_the_exit_without_overlap(tmp_path):
    write_fake_table(tmp_path / "data")
    engine = make_engine(tmp_path, [15, 1, 15, 1])
    engine.act({"type": "explore", "exit": "e1"})
    first = party_area(engine.state())
    state = engine.state()
    a, s = area_bounds(area(state, first)), area_bounds(area(state, "start"))
    assert a[0] >= s[0] + s[2]
    engine.act({"type": "move", "to": "start"})
    engine.act({"type": "explore", "exit": "e2"})
    state = engine.state()
    rects = [area_bounds(r) for r in areas(state).values()]
    for i, p in enumerate(rects):
        for q in rects[i + 1 :]:
            assert p[0] + p[2] <= q[0] or q[0] + q[2] <= p[0] or p[1] + p[3] <= q[1] or q[1] + q[3] <= p[1]


def test_the_open_exits_are_plugin_only_data_of_the_map(tmp_path):
    engine = make_engine(tmp_path, [])

    [the_map] = engine.state()["maps"].values()

    assert [e["id"] for e in the_map["plugins"]["flextale"]["open_exits"]] == ["e1", "e2"]


def test_an_explore_action_names_the_area_and_side_of_its_exit_for_the_map_marker(tmp_path):
    engine = make_engine(tmp_path, [])

    action = next(a for a in engine.available_actions() if a["id"] == "explore:e1")

    assert action["marker"] == {"area": "start", "side": "e"}


def test_new_area_offers_exits_on_its_other_sides(tmp_path):
    write_fake_table(tmp_path / "data")
    engine = make_engine(tmp_path, [15, 1])
    engine.act({"type": "explore", "exit": "e1"})
    state = engine.state()
    here = party_area(state)
    sides = {e["side"] for e in open_exits(state, here)}
    assert "w" not in sides and sides


def test_explore_emits_a_mechanics_card_with_dice_outcome_and_source(tmp_path):
    write_fake_table(tmp_path / "data")
    engine = make_engine(tmp_path, [15, 1])
    events = engine.act({"type": "explore", "exit": "e1"})
    card = next(e for e in events if e["type"] == "mechanics")
    assert card["procedure"] == "map-generator"
    assert card["dice"] == "d20"
    assert card["rolls"] == [15]
    assert card["total"] == 15
    assert card["outcome"] == "chamber"
    assert card["text"].endswith(FAKE_RESULT)
    assert card["cite"]["rule"] == "flextale.map_generator"
    assert card["text"]
    assert [e["type"] for e in events][-2:] == ["area_revealed", "moved"] or "moved" in [
        e["type"] for e in events
    ]


def test_missing_data_raises_an_error_naming_the_import_command(tmp_path):
    engine = make_engine(tmp_path, [15, 1])
    with pytest.raises(FlextaleDataError, match="solo-flextale-import"):
        engine.act({"type": "explore", "exit": "e1"})
    assert party_area(engine.state()) == "start"


def test_explore_of_an_exit_elsewhere_is_illegal(tmp_path):
    write_fake_table(tmp_path / "data")
    engine = make_engine(tmp_path, [15, 1])
    with pytest.raises(IllegalActionError):
        engine.act({"type": "explore", "exit": "nope"})


def test_the_builtin_flextale_factory_makes_the_generator_plugin(tmp_path):
    plugin = builtin_plugins(tmp_path, OSE_DATA_DIR)["flextale"]()
    assert plugin.name == "flextale" and plugin.kind == "generator"
