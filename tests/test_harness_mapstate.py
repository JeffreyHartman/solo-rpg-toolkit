"""Tests for `harness.mapstate`, the one module that reads and writes the maps and the party token."""
import copy

from harness_fixtures import HAND_MADE_MAP

from solo_roll.harness import mapstate


def _state() -> dict:
    state: dict = {"party": {"members": []}}
    mapstate.add_map(state, "keep", HAND_MADE_MAP)
    mapstate.place_party(state, "keep", "gate")
    return state


def test_place_party_makes_the_map_active_with_the_party_token_in_an_explored_area():
    state = _state()

    assert mapstate.active_map_id(state) == "keep"
    assert mapstate.party_area(state) == "gate"
    assert mapstate.fog(state, "gate") == "explored"
    assert mapstate.fog(state, "hall") == "hidden"
    assert mapstate.active_map(state)["fog"] == "known"
    assert mapstate.area(state, "hall")["name"] == "Long Hall"
    assert mapstate.area(state, "nowhere") is None


def test_the_party_token_is_the_one_store_of_the_party_position():
    state = _state()

    tokens = mapstate.active_map(state)["tokens"]
    assert tokens == [{"id": "party", "kind": "party", "ref": "party", "area": "gate", "x": 20, "y": 55}]
    assert "area" not in state["party"]


def test_add_map_stores_a_hidden_map_with_the_save_format_defaults():
    state = _state()

    mapstate.add_map(state, "town", {"name": "Town", "areas": {"square": {"name": "Square"}}})

    town = mapstate.maps(state)["town"]
    assert town["fog"] == "hidden"
    assert town["source"] == {"kind": "referee"}
    assert town["grid"] == {"type": "square", "size": 10, "distance": 10, "units": "ft", "snap": True}
    assert town["background"] == {"kind": "none"}
    assert town["facts"] == {} and town["plugins"] == {} and town["tokens"] == [] and town["connections"] == []
    assert town["areas"]["square"]["fog"] == "hidden"
    assert mapstate.active_map_id(state) == "keep"


def test_add_map_keeps_shape_terrain_features_and_ground():
    state: dict = {"party": {"members": []}}
    cave = {
        "name": "Cave",
        "ground": "rock",
        "grid": {"type": "none", "size": 5, "distance": 5, "units": "ft", "snap": False},
        "areas": {
            "pool": {
                "name": "Pool", "fog": "known", "terrain": "water",
                "shape": [{"poly": [[0, 0], [30, 0], [15, 20]]}, {"rect": [30, 0, 10, 10]}],
                "features": [{"label": "idol", "at": [10, 5], "kind": "statue"}],
            },
        },
    }

    mapstate.add_map(state, "cave", cave)

    stored = mapstate.maps(state)["cave"]
    assert stored["ground"] == "rock"
    assert stored["grid"]["type"] == "none"
    assert stored["areas"]["pool"] == {**cave["areas"]["pool"], "fog": "known"}


def test_move_party_moves_the_token_to_the_centre_of_the_area_and_changes_no_fog():
    state = _state()

    mapstate.move_party(state, "hall")

    assert mapstate.party_area(state) == "hall"
    assert mapstate.party_token(state)["x"] == 90 and mapstate.party_token(state)["y"] == 55
    assert mapstate.fog(state, "hall") == "hidden"


def test_explore_area_sets_an_area_explored_once():
    state = _state()

    assert mapstate.explore_area(state, "hall") is True
    assert mapstate.fog(state, "hall") == "explored"
    assert mapstate.explore_area(state, "hall") is False


def test_place_party_on_a_second_map_takes_the_token_off_the_first():
    state = _state()
    mapstate.add_map(state, "town", {"name": "Town", "areas": {"square": {"name": "Square", "shape": [{"rect": [0, 0, 10, 10]}]}}})
    keep_before = copy.deepcopy(mapstate.maps(state)["keep"])

    mapstate.place_party(state, "town", "square")

    assert mapstate.active_map_id(state) == "town"
    assert mapstate.party_area(state) == "square"
    assert mapstate.maps(state)["town"]["fog"] == "known"
    assert mapstate.maps(state)["keep"]["tokens"] == []
    assert {k: v for k, v in mapstate.maps(state)["keep"].items() if k != "tokens"} == {
        k: v for k, v in keep_before.items() if k != "tokens"
    }


def test_an_added_area_and_connection_become_a_way_out():
    state = _state()

    mapstate.add_area(state, "vault", {"name": "Vault", "shape": [{"rect": [0, 0, 20, 20]}], "fog": "explored"})
    mapstate.connect(state, {"id": "gate-vault", "a": "gate", "b": "vault", "label": "trapdoor"})

    assert mapstate.area(state, "vault")["name"] == "Vault"
    assert [far for _, far in mapstate.exits(state, "gate")] == ["hall", "vault"]


def test_plugin_data_is_kept_per_plugin_on_the_active_map():
    state = _state()

    mapstate.plugin_data(state, "flextale")["open_exits"] = [{"id": "g-s"}]

    assert mapstate.plugin_data(state, "flextale") == {"open_exits": [{"id": "g-s"}]}
    assert mapstate.plugin_data(state, "other") == {}
    assert mapstate.active_map(state)["plugins"]["flextale"] == {"open_exits": [{"id": "g-s"}]}


def test_area_bounds_covers_every_rectangle_and_polygon_of_the_shape():
    assert mapstate.area_bounds({"shape": [{"rect": [10, 10, 20, 5]}, {"poly": [[0, 12], [5, 40], [12, 30]]}]}) == (0, 10, 30, 30)
    assert mapstate.area_bounds({"name": "no shape"}) is None


def test_a_map_keeps_its_vault_record_and_the_player_sees_it():
    state: dict = {"party": {"members": []}}
    mapstate.add_map(state, "keep", {**HAND_MADE_MAP, "record": "Locations/Old Keep"})
    mapstate.place_party(state, "keep", "gate")
    shown = copy.deepcopy(state)
    mapstate.player_maps(shown)

    assert shown["maps"]["keep"]["record"] == "Locations/Old Keep"


def test_a_map_with_no_record_has_no_record_key():
    state: dict = {}
    mapstate.add_map(state, "keep", HAND_MADE_MAP)

    assert "record" not in state["maps"]["keep"]
