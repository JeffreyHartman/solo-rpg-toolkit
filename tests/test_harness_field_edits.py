"""Tests for the `set_field` command of `Engine.act`: the player edits a field of the character sheet (ADR 0005, ADR 0009)."""
import pytest
from harness_fixtures import HAND_MADE_MAP

from solo_roll.harness.campaign import create_campaign
from solo_roll.harness.engine import open_campaign
from solo_roll.harness.errors import ActorError, DerivedFieldError, IllegalActionError
from solo_roll.harness.vault import character_note
from solo_roll.rng import ScriptedDice


class SheetRuleset:
    """A ruleset with one member field of each edit kind and type that the sheet edits."""

    name = "sheet"
    kind = "ruleset"

    def register(self, registry):
        registry.add_member_fields(self, {
            "name": {"type": "string", "label": "Name", "edit": "free"},
            "notes": {"type": "text", "label": "Notes", "edit": "free"},
            "level": {"type": "integer", "label": "Level", "edit": "correction"},
            "calling": {"type": "choice", "label": "Calling", "edit": "correction", "choices": ["Scout", "Sage"]},
            "scores": {"type": "group", "label": "Scores", "edit": "correction", "parts": {"STR": "Strength"}},
            "grit": {"type": "track", "label": "Grit", "edit": "correction", "min": -2},
            "luck": {"type": "track", "label": "Luck", "edit": "correction", "min": 0, "max_derived": True},
            "brave": {"type": "boolean", "label": "Brave", "edit": "free"},
            "speed": {"type": "integer", "label": "Speed", "edit": "derived"},
        })


WREN = {
    "name": "Wren", "notes": "", "level": 1, "calling": "Scout", "scores": {"STR": 9},
    "grit": {"value": 3, "max": 5}, "luck": {"value": 2, "max": 4}, "brave": False, "speed": 30,
}


def sheet_engine(tmp_path, party=None):
    campaign = create_campaign(
        tmp_path / "sheet", plugins=["sheet"], map_data=HAND_MADE_MAP, start="gate",
        party=party if party is not None else [dict(WREN)],
    )
    return open_campaign(campaign, ScriptedDice([]), {"sheet": SheetRuleset})


def wren(engine):
    return engine.state()["party"]["members"][0]


def test_a_free_edit_changes_the_state_and_the_mechanical_block_with_no_card(tmp_path):
    engine = sheet_engine(tmp_path)

    events = engine.act({"type": "set_field", "who": "Wren", "field": "notes", "value": "Owes the miller."})

    assert wren(engine)["notes"] == "Owes the miller."
    assert [e["type"] for e in events] == ["field_edited"]
    assert (events[0]["old"], events[0]["new"]) == ("", "Owes the miller.")
    assert "Notes: Owes the miller." in character_note(engine.paths, "Wren").read_text()


def test_a_correction_shows_a_player_edit_card_with_the_old_and_the_new_value_and_no_reason(tmp_path):
    engine = sheet_engine(tmp_path)

    [card] = engine.act({"type": "set_field", "who": "Wren", "field": "level", "value": 2})

    assert wren(engine)["level"] == 2
    assert card["type"] == "mechanics"
    assert card["outcome_label"] == "Player edit"
    assert card["cite"] == {"rule": "toolkit.set_field", "book": "Solo RPG Toolkit", "section": "Player edit", "pages": None}
    assert (card["field"], card["old"], card["new"]) == ("level", 1, 2)
    assert "reason" not in card
    assert card["text"] == "Player edit. Wren: Level 1 → 2"


def test_a_correction_of_a_group_part_shows_the_part_and_keeps_the_other_parts(tmp_path):
    engine = sheet_engine(tmp_path, party=[{**WREN, "scores": {"STR": 9, "WIT": 12}}])

    [card] = engine.act({"type": "set_field", "who": "Wren", "field": "scores", "part": "STR", "value": 11})

    assert wren(engine)["scores"] == {"STR": 11, "WIT": 12}
    assert card["text"] == "Player edit. Wren: Scores Strength 9 → 11"


def test_the_engine_refuses_an_edit_of_a_derived_field_and_changes_nothing(tmp_path):
    engine = sheet_engine(tmp_path)

    with pytest.raises(DerivedFieldError, match="Speed"):
        engine.act({"type": "set_field", "who": "Wren", "field": "speed", "value": 40})

    assert wren(engine)["speed"] == 30


def test_the_engine_refuses_an_edit_of_a_derived_track_maximum(tmp_path):
    engine = sheet_engine(tmp_path)

    with pytest.raises(DerivedFieldError, match="Luck"):
        engine.act({"type": "set_field", "who": "Wren", "field": "luck", "part": "max", "value": 9})


def test_a_track_value_edit_keeps_the_maximum(tmp_path):
    engine = sheet_engine(tmp_path)

    [card] = engine.act({"type": "set_field", "who": "Wren", "field": "grit", "part": "value", "value": -1})

    assert wren(engine)["grit"] == {"value": -1, "max": 5}
    assert card["text"] == "Player edit. Wren: Grit 3/5 → -1/5"


def test_the_engine_refuses_a_track_value_below_the_spec_minimum(tmp_path):
    engine = sheet_engine(tmp_path)

    with pytest.raises(IllegalActionError, match="at least -2"):
        engine.act({"type": "set_field", "who": "Wren", "field": "grit", "part": "value", "value": -3})

    assert wren(engine)["grit"] == {"value": 3, "max": 5}


def test_a_player_track_value_above_the_maximum_raises_the_maximum(tmp_path):
    engine = sheet_engine(tmp_path)

    [card] = engine.act({"type": "set_field", "who": "Wren", "field": "grit", "part": "value", "value": 26})

    assert wren(engine)["grit"] == {"value": 26, "max": 26}
    assert card["text"] == "Player edit. Wren: Grit 3/5 → 26/26"


def test_the_engine_refuses_a_referee_track_value_above_the_maximum(tmp_path):
    engine = sheet_engine(tmp_path)

    with pytest.raises(IllegalActionError, match="at most 5"):
        engine.act({"type": "set_field", "who": "Wren", "field": "grit", "part": "value", "value": 6}, actor="referee")

    assert wren(engine)["grit"] == {"value": 3, "max": 5}


def test_the_engine_refuses_a_player_value_above_a_derived_track_maximum(tmp_path):
    engine = sheet_engine(tmp_path)

    with pytest.raises(IllegalActionError, match="at most 4"):
        engine.act({"type": "set_field", "who": "Wren", "field": "luck", "part": "value", "value": 9})


def test_a_lower_track_maximum_brings_the_value_down_with_it(tmp_path):
    engine = sheet_engine(tmp_path)

    [card] = engine.act({"type": "set_field", "who": "Wren", "field": "grit", "part": "max", "value": 2})

    assert wren(engine)["grit"] == {"value": 2, "max": 2}
    assert card["text"] == "Player edit. Wren: Grit 3/5 → 2/2"


def test_the_engine_refuses_a_track_maximum_below_the_minimum(tmp_path):
    engine = sheet_engine(tmp_path)

    with pytest.raises(IllegalActionError, match="at least -2"):
        engine.act({"type": "set_field", "who": "Wren", "field": "grit", "part": "max", "value": -3})


def test_the_engine_refuses_a_player_edit_of_anything_outside_the_party(tmp_path):
    engine = sheet_engine(tmp_path)

    with pytest.raises(ActorError, match="only a party member"):
        engine.act({"type": "set_field", "who": "goblin m1", "field": "level", "value": 3}, actor="player")


@pytest.mark.parametrize(("field", "value", "problem"), [
    ("level", "two", "whole number"),
    ("calling", "Bard", "one of Scout, Sage"),
    ("brave", "yes", "yes or no"),
    ("notes", 7, "is text"),
    ("scores", 12, "no part None"),
    ("level", None, "whole number"),
])
def test_the_engine_refuses_a_value_that_does_not_fit_the_field_type(tmp_path, field, value, problem):
    engine = sheet_engine(tmp_path)

    with pytest.raises(IllegalActionError, match=problem):
        engine.act({"type": "set_field", "who": "Wren", "field": field, "value": value})


def test_a_free_boolean_and_a_choice_correction_save(tmp_path):
    engine = sheet_engine(tmp_path)

    engine.act({"type": "set_field", "who": "Wren", "field": "brave", "value": True})
    [card] = engine.act({"type": "set_field", "who": "Wren", "field": "calling", "value": "Sage"})

    assert (wren(engine)["brave"], wren(engine)["calling"]) == (True, "Sage")
    assert card["text"] == "Player edit. Wren: Calling Scout → Sage"


def test_a_new_name_moves_the_character_note_and_its_index_link(tmp_path):
    engine = sheet_engine(tmp_path)
    old_note = character_note(engine.paths, "Wren")
    old_note.write_text(old_note.read_text() + "\nWren fears deep water.\n")

    event, _ = engine.act({"type": "set_field", "who": "Wren", "field": "name", "value": " Wren Ashby "})

    assert (event["type"], event["new"]) == ("field_edited", "Wren Ashby")
    assert wren(engine)["name"] == "Wren Ashby"
    assert not old_note.exists()
    assert "Wren fears deep water." in character_note(engine.paths, "Wren Ashby").read_text()
    index = (engine.paths.vault / "Characters" / "_index.md").read_text()
    assert "[[Wren Ashby]]" in index and "[[Wren]]" not in index


@pytest.mark.parametrize(("value", "problem"), [("  ", "needs a name"), ("Odo", "already has a member named Odo")])
def test_the_engine_refuses_an_empty_name_or_the_name_of_another_member(tmp_path, value, problem):
    engine = sheet_engine(tmp_path, party=[dict(WREN), {**WREN, "name": "Odo"}])

    with pytest.raises(IllegalActionError, match=problem):
        engine.act({"type": "set_field", "who": "Wren", "field": "name", "value": value})


def test_the_next_digest_has_one_line_for_each_edit(tmp_path):
    engine = sheet_engine(tmp_path)
    engine.move_cursor()

    engine.act({"type": "set_field", "who": "Wren", "field": "notes", "value": "Owes the miller."})
    engine.act({"type": "set_field", "who": "Wren", "field": "grit", "part": "value", "value": 1})

    assert engine.unseen_digest().referee.splitlines()[1:] == [
        "- Wren: Notes is now Owes the miller.",
        "- Player edit. Wren: Grit 3/5 → 1/5",
    ]
