"""Tests for `harness.mapstate`, the one module that reads and writes the map and the party area."""
from harness_fixtures import HAND_MADE_MAP

from solo_roll.harness import mapstate


def _state() -> dict:
    state: dict = {"party": {"members": []}}
    mapstate.start_map(state, HAND_MADE_MAP, "gate")
    return state


def test_start_map_puts_the_party_in_the_start_area_and_knows_only_that_area():
    state = _state()

    assert mapstate.party_area(state) == "gate"
    assert [a for a in mapstate.areas(state) if mapstate.is_known(state, a)] == ["gate"]
    assert mapstate.area(state, "hall")["name"] == "Long Hall"
    assert mapstate.area(state, "nowhere") is None


def test_move_party_changes_the_party_area_and_nothing_on_the_map():
    state = _state()

    mapstate.move_party(state, "hall")

    assert mapstate.party_area(state) == "hall"
    assert not mapstate.is_known(state, "hall")


def test_reveal_makes_an_area_known_once():
    state = _state()

    assert mapstate.reveal(state, "hall") is True
    assert mapstate.is_known(state, "hall")
    assert mapstate.reveal(state, "hall") is False


def test_an_added_area_and_connection_become_a_way_out():
    state = _state()

    mapstate.add_area(state, "vault", {"name": "Vault", "x": 0, "y": 0, "w": 2, "h": 2, "known": True})
    mapstate.connect(state, {"id": "gate-vault", "a": "gate", "b": "vault", "label": "trapdoor"})

    assert mapstate.area(state, "vault")["name"] == "Vault"
    assert [far for _, far in mapstate.exits(state, "gate")] == ["hall", "vault"]


def test_open_exits_are_listed_by_area_and_closed_by_id():
    state = _state()
    mapstate.add_open_exit(state, {"id": "g-s", "area": "gate", "side": "s", "label": "south door"})
    mapstate.add_open_exit(state, {"id": "h-n", "area": "hall", "side": "n", "label": "north door"})

    mapstate.close_open_exit(state, "g-s")

    assert mapstate.open_exits(state, "gate") == []
    assert [e["id"] for e in mapstate.open_exits(state, "hall")] == ["h-n"]
