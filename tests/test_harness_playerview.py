"""Tests for `playerview.player_state` on the maps: what of the maps the browser may see (ADR 0006)."""
import pytest
from harness_fixtures import make_campaign, open_engine

from solo_roll.harness import mapstate
from solo_roll.harness.campaign import CampaignPaths, load_json, write_json
from solo_roll.harness.playerview import player_state


def _engine(tmp_path, change=None):
    """An engine on the hand-made map, with `change(state)` applied to the saved state first."""
    root = make_campaign(tmp_path)
    paths = CampaignPaths(root)
    state = load_json(paths.state)
    if change:
        change(state)
    write_json(paths.state, state)
    return open_engine(root)


def test_the_player_view_has_no_hidden_map(tmp_path):
    def add_maps(state):
        mapstate.add_map(state, "below", {"name": "Below", "areas": {"pit": {"name": "Pit"}}})
        mapstate.add_map(state, "town", {"name": "Town", "fog": "known", "areas": {}})

    seen = player_state(_engine(tmp_path, add_maps).state())

    assert set(seen["maps"]) == {"level-1", "town"}


def test_the_player_view_has_no_hidden_area(tmp_path):
    def know_the_crypt(state):
        state["maps"]["level-1"]["areas"]["crypt"]["fog"] = "known"

    seen = player_state(_engine(tmp_path, know_the_crypt).state())

    assert {k: a["fog"] for k, a in seen["maps"]["level-1"]["areas"].items()} == {"gate": "explored", "crypt": "known"}


def test_the_player_view_has_the_description_of_an_explored_area_only(tmp_path):
    def describe(state):
        state["maps"]["level-1"]["areas"]["gate"]["description"] = "Arrow slits."
        state["maps"]["level-1"]["areas"]["crypt"].update(fog="known", description="A ghoul sleeps in the third niche.")

    areas = player_state(_engine(tmp_path, describe).state())["maps"]["level-1"]["areas"]

    assert areas["gate"]["description"] == "Arrow slits."
    assert "description" not in areas["crypt"]


def test_a_connection_from_an_explored_area_to_a_hidden_area_is_in_the_player_view(tmp_path):
    seen = player_state(_engine(tmp_path).state())

    assert [c["id"] for c in seen["maps"]["level-1"]["connections"]] == ["gate-hall"]
    assert "hall" not in seen["maps"]["level-1"]["areas"]


def test_a_connection_with_no_explored_area_is_not_in_the_player_view(tmp_path):
    def know_hall_and_crypt(state):
        for area_id in ("hall", "crypt"):
            state["maps"]["level-1"]["areas"][area_id]["fog"] = "known"

    seen = player_state(_engine(tmp_path, know_hall_and_crypt).state())

    assert [c["id"] for c in seen["maps"]["level-1"]["connections"]] == ["gate-hall"]


def test_a_move_puts_the_connections_of_the_new_area_in_the_player_view(tmp_path):
    engine = _engine(tmp_path)

    engine.act({"type": "move", "to": "hall"})

    seen = player_state(engine.state())
    assert [c["id"] for c in seen["maps"]["level-1"]["connections"]] == ["gate-hall", "hall-crypt"]


def test_plugin_only_map_data_is_not_in_the_player_view(tmp_path):
    def add_plugin_data(state):
        state["maps"]["level-1"]["plugins"] = {"flextale": {"kinds": {"gate": "hall"}}}

    engine = _engine(tmp_path, add_plugin_data)
    seen = player_state(engine.state())

    assert "plugins" not in seen["maps"]["level-1"]
    assert engine.state()["maps"]["level-1"]["plugins"]["flextale"]["kinds"]


def _with_links(state):
    mapstate.add_map(state, "below", {"name": "Below", "areas": {"pit": {"name": "Pit"}}})
    mapstate.add_map(state, "town", {"name": "Town", "fog": "known", "areas": {
        "square": {"name": "Square", "fog": "explored"}, "inn": {"name": "Inn"}}})
    state["maps"]["level-1"]["links"] = [
        {"id": "down", "area": "gate", "label": "stairs down", "target": {"map": "below", "area": "pit"}},
        {"id": "out", "area": "gate", "label": "road", "target": {"map": "town", "area": "square"}},
        {"id": "back", "area": "gate", "label": "back door", "target": {"map": "town", "area": "inn"}},
        {"id": "dig", "area": "gate", "label": "fresh tunnel", "target": None},
        {"id": "deep", "area": "crypt", "label": "deep stair", "target": None},
    ]


def test_a_link_in_a_shown_area_is_in_the_player_view_and_a_link_to_a_hidden_map_shows_only_its_label(tmp_path):
    seen = player_state(_engine(tmp_path, _with_links).state())

    assert seen["maps"]["level-1"]["links"] == [
        {"id": "down", "area": "gate", "label": "stairs down"},
        {"id": "out", "area": "gate", "label": "road", "target": {"map": "town", "area": "square"}},
        {"id": "back", "area": "gate", "label": "back door", "target": {"map": "town"}},
        {"id": "dig", "area": "gate", "label": "fresh tunnel"},
    ]


def _gap(seen, connection_id):
    return next(c for c in seen["maps"]["level-1"]["connections"] if c["id"] == connection_id)["gap"]


def test_a_gap_to_a_shown_area_spans_the_narrowest_band_between_the_two_areas(tmp_path):
    def explore_the_hall(state):
        state["maps"]["level-1"]["areas"]["hall"]["fog"] = "explored"

    seen = player_state(_engine(tmp_path, explore_the_hall).state())

    assert _gap(seen, "gate-hall") == {"a": [40, 55], "b": [60, 55], "touching": False}


def test_a_gap_to_a_hidden_area_reaches_one_grid_space_from_the_explored_edge(tmp_path):
    seen = player_state(_engine(tmp_path).state())

    assert _gap(seen, "gate-hall") == {"a": [40, 55], "b": [50, 55], "touching": False}


def test_a_gap_from_a_hidden_area_ends_one_grid_space_from_the_explored_edge(tmp_path):
    def move_to_the_crypt(state):
        state["maps"]["level-1"]["areas"]["crypt"]["fog"] = "explored"
        state["maps"]["level-1"]["areas"]["gate"]["fog"] = "known"

    seen = player_state(_engine(tmp_path, move_to_the_crypt).state())

    assert _gap(seen, "hall-crypt") == {"a": [80, 40], "b": [80, 30], "touching": False}


def test_a_gap_between_touching_areas_straddles_the_middle_of_the_shared_edge(tmp_path):
    def add_a_yard(state):
        level = state["maps"]["level-1"]
        level["areas"]["yard"] = {"name": "Yard", "fog": "hidden", "shape": [{"poly": [[0, 70], [40, 70], [20, 100]]}]}
        level["connections"].append({"id": "gate-yard", "a": "gate", "b": "yard"})

    seen = player_state(_engine(tmp_path, add_a_yard).state())

    assert _gap(seen, "gate-yard") == {"a": [20, 65], "b": [20, 75], "touching": True}


def test_a_connection_to_an_area_with_no_shape_has_no_gap(tmp_path):
    def drop_the_hall_shape(state):
        del state["maps"]["level-1"]["areas"]["hall"]["shape"]

    seen = player_state(_engine(tmp_path, drop_the_hall_shape).state())

    assert "gap" not in seen["maps"]["level-1"]["connections"][0]


def test_the_gap_is_not_in_the_engine_state(tmp_path):
    engine = _engine(tmp_path)
    player_state(engine.state())

    assert "gap" not in engine.state()["maps"]["level-1"]["connections"][0]


def _door_on_gate_hall(door):
    def change(state):
        state["maps"]["level-1"]["connections"][0]["door"] = door

    return change


def test_the_player_view_shows_a_locked_door_as_closed_until_the_party_knows_of_the_lock(tmp_path):
    seen = player_state(_engine(tmp_path, _door_on_gate_hall({"state": "locked"})).state())

    assert seen["maps"]["level-1"]["connections"][0]["door"] == {"state": "closed"}


def test_the_player_view_shows_a_locked_door_once_the_party_knows_of_the_lock(tmp_path):
    seen = player_state(_engine(tmp_path, _door_on_gate_hall({"state": "locked", "lock_known": True})).state())

    assert seen["maps"]["level-1"]["connections"][0]["door"] == {"state": "locked"}


def test_the_player_view_keeps_a_connection_with_no_door_with_no_door(tmp_path):
    seen = player_state(_engine(tmp_path).state())

    assert "door" not in seen["maps"]["level-1"]["connections"][0]


def test_the_player_view_drops_a_connection_whose_secret_door_is_hidden(tmp_path):
    seen = player_state(_engine(tmp_path, _door_on_gate_hall({"state": "closed", "secret": "hidden"})).state())

    assert [c["id"] for c in seen["maps"]["level-1"]["connections"]] == []


def test_the_player_view_shows_a_found_secret_door_as_a_normal_door(tmp_path):
    seen = player_state(_engine(tmp_path, _door_on_gate_hall({"state": "closed", "secret": "found"})).state())

    assert seen["maps"]["level-1"]["connections"][0]["door"] == {"state": "closed"}


@pytest.mark.parametrize("trap_state", ["hidden", "spent"])
def test_the_player_view_shows_no_trap_that_is_hidden_or_spent(tmp_path, trap_state):
    door = {"state": "closed", "trap": {"state": trap_state, "text": "A needle in the latch."}}

    seen = player_state(_engine(tmp_path, _door_on_gate_hall(door)).state())

    assert seen["maps"]["level-1"]["connections"][0]["door"] == {"state": "closed"}


def test_the_player_view_shows_a_found_trap_with_its_text(tmp_path):
    door = {"state": "closed", "trap": {"state": "found", "text": "A needle in the latch.", "resets": True}}

    seen = player_state(_engine(tmp_path, _door_on_gate_hall(door)).state())

    assert seen["maps"]["level-1"]["connections"][0]["door"] == {
        "state": "closed", "trap": {"state": "found", "text": "A needle in the latch."},
    }
