"""Tests for `playerview.player_state` on the maps: what of the maps the browser may see (ADR 0006)."""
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
        state["maps"]["level-1"]["plugins"] = {"flextale": {"open_exits": [{"id": "x", "area": "gate"}]}}

    engine = _engine(tmp_path, add_plugin_data)
    seen = player_state(engine.state())

    assert "plugins" not in seen["maps"]["level-1"]
    assert engine.state()["maps"]["level-1"]["plugins"]["flextale"]["open_exits"]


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
