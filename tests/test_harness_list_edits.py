"""Tests for `set_field` on a `list` field: the player adds a row, removes a row, or changes a cell (ADR 0009)."""
import pytest
from harness_fixtures import HAND_MADE_MAP, open_engine

from solo_roll.harness.campaign import create_campaign
from solo_roll.harness.errors import IllegalActionError
from solo_roll.harness.vault import character_note

ROPE = {"name": "Rope", "count": 1, "wear": {"value": 0, "max": 3}}
WREN = {"name": "Wren", "grit": {"value": 3, "max": 3}, "pack": [dict(ROPE)]}


def fake_engine(tmp_path, member=None):
    campaign = create_campaign(tmp_path / "c", ["fake"], HAND_MADE_MAP, "gate", party=[member or WREN])
    return open_engine(campaign)


def pack(engine):
    return engine.state()["party"]["members"][0]["pack"]


def test_the_player_adds_a_row_and_gets_a_player_edit_card(tmp_path):
    engine = fake_engine(tmp_path)

    [card] = engine.act({"type": "set_field", "who": "Wren", "field": "pack", "op": "add",
                         "value": {"name": "Lantern", "count": 2}})

    assert pack(engine) == [ROPE, {"name": "Lantern", "count": 2, "wear": {"value": 0, "max": 0}}]
    assert card["cite"]["rule"] == "toolkit.set_field"
    assert "reason" not in card
    assert (card["op"], card["row"], card["old"]) == ("add", "Lantern", None)
    assert card["text"] == "Player edit. Wren: Pack + Lantern (Count 2, Wear 0/0)"


def test_the_player_removes_a_row_and_gets_a_player_edit_card(tmp_path):
    engine = fake_engine(tmp_path)

    [card] = engine.act({"type": "set_field", "who": "Wren", "field": "pack", "op": "remove", "row": "Rope"})

    assert pack(engine) == []
    assert (card["old"], card["new"]) == (ROPE, None)
    assert card["text"] == "Player edit. Wren: Pack − Rope (Count 1, Wear 0/3)"


def test_the_player_changes_a_cell_and_gets_a_player_edit_card(tmp_path):
    engine = fake_engine(tmp_path)

    [card] = engine.act({"type": "set_field", "who": "Wren", "field": "pack", "row": "Rope", "cell": "count", "value": 4})

    assert pack(engine)[0]["count"] == 4
    assert (card["row"], card["cell"], card["old"], card["new"]) == ("Rope", "count", 1, 4)
    assert card["text"] == "Player edit. Wren: Pack Rope Count 1 → 4"


def test_the_player_changes_the_value_of_a_track_cell(tmp_path):
    engine = fake_engine(tmp_path)

    [card] = engine.act({"type": "set_field", "who": "Wren", "field": "pack", "row": "Rope", "cell": "wear",
                         "part": "value", "value": 2})

    assert pack(engine)[0]["wear"] == {"value": 2, "max": 3}
    assert card["text"] == "Player edit. Wren: Pack Rope Wear 0/3 → 2/3"


@pytest.mark.parametrize(
    "command, problem",
    [
        ({"op": "add", "value": {"name": "Rope"}}, "already"),
        ({"op": "add", "value": {"name": "Lantern", "colour": "red"}}, "colour"),
        ({"op": "add", "value": {"name": " "}}, "needs"),
        ({"op": "add", "value": {"count": 1}}, "needs"),
        ({"op": "add", "value": {"name": "Lantern", "count": "many"}}, "whole number"),
        ({"op": "remove", "row": "Lantern"}, "no row"),
        ({"row": "Rope", "cell": "colour", "value": 1}, "colour"),
        ({"op": "swap", "row": "Rope"}, "swap"),
    ],
    ids=["second row with the same key", "unknown sub-field", "empty key", "no key", "bad cell type",
         "remove a missing row", "change an unknown sub-field", "unknown op"],
)
def test_the_engine_refuses_a_bad_row_edit_and_changes_nothing(tmp_path, command, problem):
    engine = fake_engine(tmp_path)

    with pytest.raises(IllegalActionError, match=problem):
        engine.act({"type": "set_field", "who": "Wren", "field": "pack", **command})

    assert pack(engine) == [ROPE]


def test_a_player_track_cell_above_its_maximum_raises_the_maximum(tmp_path):
    engine = fake_engine(tmp_path)

    engine.act({"type": "set_field", "who": "Wren", "field": "pack", "row": "Rope", "cell": "wear", "part": "value", "value": 9})

    assert pack(engine)[0]["wear"] == {"value": 9, "max": 9}


def test_the_engine_refuses_a_referee_track_cell_above_its_maximum(tmp_path):
    engine = fake_engine(tmp_path)
    command = {"type": "set_field", "who": "Wren", "field": "pack", "row": "Rope", "cell": "wear", "part": "value", "value": 9}

    with pytest.raises(IllegalActionError, match="at most"):
        engine.act(command, actor="referee")

    assert pack(engine) == [ROPE]


def test_the_engine_refuses_a_new_key_that_another_row_holds(tmp_path):
    engine = fake_engine(tmp_path, {**WREN, "pack": [dict(ROPE), {**ROPE, "name": "Torch"}]})

    with pytest.raises(IllegalActionError, match="already"):
        engine.act({"type": "set_field", "who": "Wren", "field": "pack", "row": "Torch", "cell": "name", "value": "Rope"})


def test_the_mechanical_block_prints_a_list_on_one_line(tmp_path):
    engine = fake_engine(tmp_path)

    engine.act({"type": "set_field", "who": "Wren", "field": "pack", "op": "add", "value": {"name": "Lantern"}})

    note = character_note(engine.paths, "Wren").read_text()
    assert "> - Pack: Rope (Count 1, Wear 0/3); Lantern (Count 0, Wear 0/0)\n" in note


def test_the_referee_edit_and_the_player_change_the_same_ose_item_list(tmp_path):
    brannoc = {"name": "Brannoc", "class": "Fighter", "level": 1, "hp": {"value": 6, "max": 6}}
    campaign = create_campaign(tmp_path / "c", ["ose"], HAND_MADE_MAP, "gate", party=[brannoc])
    engine = open_engine(campaign)

    engine.act({"type": "edit", "who": "Brannoc", "change": "add_item", "value": "rope", "reason": "found"}, actor="referee")
    [card] = engine.act({"type": "set_field", "who": "Brannoc", "field": "items", "row": "rope", "cell": "quantity", "value": 3})
    engine.act({"type": "edit", "who": "Brannoc", "change": "remove_item", "value": "rope", "reason": "used"}, actor="referee")

    assert card["cite"]["rule"] == "toolkit.set_field"
    assert engine.state()["party"]["members"][0]["items"] == [{"name": "rope", "quantity": 2}]
    note = character_note(engine.paths, "Brannoc").read_text()
    assert "> - Items: rope (Quantity 2)\n" in note


def test_a_new_ose_item_row_without_a_quantity_gets_quantity_one(tmp_path):
    brannoc = {"name": "Brannoc", "class": "Fighter", "level": 1, "hp": {"value": 6, "max": 6}}
    engine = open_engine(create_campaign(tmp_path / "c", ["ose"], HAND_MADE_MAP, "gate", party=[brannoc]))

    engine.act({"type": "set_field", "who": "Brannoc", "field": "items", "op": "add", "value": {"name": "Rope"}})

    assert engine.state()["party"]["members"][0]["items"] == [{"name": "Rope", "quantity": 1}]
