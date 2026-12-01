"""Tests for the OSE `create_character` procedure through `Engine.act`."""
import pytest
from harness_fixtures import HAND_MADE_MAP, open_engine

from solo_roll.character import CLASS_HIT_DICE
from solo_roll.harness.campaign import CampaignPaths, create_campaign
from solo_roll.harness.errors import IllegalActionError
from solo_roll.rng import ScriptedDice

# STR 9, INT 12, WIS 7, DEX 14, CON 16, CHA 10: three dice each, then the d8 hit die.
FIGHTER_ROLLS = [3, 3, 3, 4, 4, 4, 2, 2, 3, 5, 5, 4, 6, 5, 5, 3, 3, 4, 5]


def empty_party_campaign(tmp_path):
    return create_campaign(
        tmp_path / "campaign", plugins=["ose"], map_data=HAND_MADE_MAP, start="gate", party=[]
    )


def create(name="Brannoc", character_class="Fighter", **extra):
    return {"type": "procedure", "name": "create_character",
            "inputs": {"class": character_class, "character_name": name, **extra}}


def test_creating_a_character_rolls_3d6_in_order_and_adds_a_party_member(tmp_path):
    engine = open_engine(empty_party_campaign(tmp_path), ScriptedDice(FIGHTER_ROLLS))

    events = engine.act(create(description="A scarred gate guard."))

    (member,) = engine.state()["party"]["members"]
    assert member["name"] == "Brannoc"
    assert member["class"] == "Fighter"
    assert member["description"] == "A scarred gate guard."
    assert member["abilities"] == {"STR": 9, "INT": 12, "WIS": 7, "DEX": 14, "CON": 16, "CHA": 10}
    assert member["hp"] == {"value": 7, "max": 7}  # d8 roll 5 + CON modifier 2
    assert [e["type"] for e in events] == ["mechanics", "character_created"]


def test_the_new_character_has_a_note_with_a_mechanical_block(tmp_path):
    root = empty_party_campaign(tmp_path)
    engine = open_engine(root, ScriptedDice(FIGHTER_ROLLS))

    engine.act(create())

    note = (CampaignPaths(root).vault / "Characters" / "Brannoc.md").read_text()
    assert "Class: Fighter" in note


@pytest.mark.parametrize("bad", [{"character_name": "  "}, {"class": "Wizard"}])
def test_a_nameless_character_or_unknown_class_is_refused_with_no_dice_used(tmp_path, bad):
    engine = open_engine(empty_party_campaign(tmp_path), ScriptedDice([]))

    with pytest.raises(IllegalActionError):
        engine.act(create() | {"inputs": create()["inputs"] | bad})

    assert engine.state()["party"]["members"] == []


LOW_INT_SCORES = [3, 3, 3, 1, 1, 1, 2, 2, 3, 5, 5, 4, 6, 5, 5, 3, 3, 4]  # INT 3, below the Elf minimum of 9


def test_a_roll_that_misses_the_class_is_kept_and_lists_the_classes_it_qualifies_for(tmp_path):
    engine = open_engine(empty_party_campaign(tmp_path), ScriptedDice(LOW_INT_SCORES))

    events = engine.act(create(character_class="Elf"))

    state = engine.state()
    assert state["party"]["members"] == []
    assert state["kept_roll"]["abilities"] == {"STR": 9, "INT": 3, "WIS": 7, "DEX": 14, "CON": 16, "CHA": 10}
    assert "Elf" not in state["kept_roll"]["qualifies_for"]
    assert "Fighter" in state["kept_roll"]["qualifies_for"]
    assert [e["type"] for e in events] == ["mechanics"]
    assert "INT" in events[0]["text"] and "Fighter" in events[0]["text"]


def test_a_second_command_uses_the_kept_scores_instead_of_rolling_again(tmp_path):
    dice = ScriptedDice([*LOW_INT_SCORES, 5])  # the one extra value is the Fighter hit die
    engine = open_engine(empty_party_campaign(tmp_path), dice)
    engine.act(create(character_class="Elf"))

    engine.act(create(character_class="Fighter"))

    (member,) = engine.state()["party"]["members"]
    assert member["abilities"]["INT"] == 3
    assert member["hp"]["max"] == 7
    assert engine.state()["kept_roll"] is None


def test_a_class_the_kept_scores_do_not_allow_is_refused_with_the_reason(tmp_path):
    engine = open_engine(empty_party_campaign(tmp_path), ScriptedDice(LOW_INT_SCORES))
    engine.act(create(character_class="Elf"))

    with pytest.raises(IllegalActionError, match=r"Elf needs INT 9.*INT 3.*Fighter"):
        engine.act(create(character_class="Elf"))

    assert engine.state()["kept_roll"]["abilities"]["INT"] == 3
    assert engine.state()["party"]["members"] == []


def test_the_creation_form_offers_every_class_with_fighter_first_and_an_optional_description(tmp_path):
    form = open_engine(empty_party_campaign(tmp_path)).creation_form()

    assert form["procedure"] == "create_character"
    assert [(i["name"], i["type"], i["required"]) for i in form["inputs"]] == [
        ("class", "string", True), ("character_name", "string", True), ("description", "text", False),
    ]
    choices = form["inputs"][0]["choices"]
    assert choices[0] == "Fighter"
    assert sorted(choices) == sorted(CLASS_HIT_DICE)


def test_the_kept_roll_survives_a_restart(tmp_path):
    root = empty_party_campaign(tmp_path)
    open_engine(root, ScriptedDice(LOW_INT_SCORES)).act(create(character_class="Elf"))

    reopened = open_engine(root, ScriptedDice([]))

    assert reopened.state()["kept_roll"]["abilities"]["INT"] == 3


def test_the_first_character_carries_the_unclaimed_torch(tmp_path):
    engine = open_engine(empty_party_campaign(tmp_path), ScriptedDice(FIGHTER_ROLLS))

    engine.act(create())

    assert engine.state()["light"][0]["bearer"] == "Brannoc"


def test_the_referee_can_create_the_character_the_player_agreed_on(tmp_path):
    import asyncio

    from solo_roll.harness.referee import Call, ScriptedReferee

    root = empty_party_campaign(tmp_path)
    engine = open_engine(root, ScriptedDice(FIGHTER_ROLLS))
    args = {"inputs": {"class": "Fighter", "character_name": "Brannoc", "description": "A scarred gate guard."}}
    referee = ScriptedReferee(engine, CampaignPaths(root), turns=[[Call("mcp__engine__create_character", args)]])

    async def run():
        return [e async for e in referee.turn("Brannoc it is.")]

    result = next(e for e in asyncio.run(run()) if e["type"] == "tool_result")

    assert result["ok"]
    assert engine.state()["party"]["members"][0]["description"] == "A scarred gate guard."


def test_the_referee_tool_result_shows_the_classes_the_kept_scores_qualify_for(tmp_path):
    import asyncio

    from solo_roll.harness.referee import Call, ScriptedReferee

    root = empty_party_campaign(tmp_path)
    engine = open_engine(root, ScriptedDice(LOW_INT_SCORES))
    args = {"inputs": {"class": "Elf", "character_name": "Brannoc", "description": ""}}
    referee = ScriptedReferee(engine, CampaignPaths(root), turns=[[Call("mcp__engine__create_character", args)]])

    async def run():
        return [e async for e in referee.turn("An elf, please.")]

    result = next(e for e in asyncio.run(run()) if e["type"] == "tool_result")

    assert result["ok"]
    [card] = result["output"]["events"]
    qualifies = card["text"].split("choose one of: ")[1]
    assert "Fighter" in qualifies and "Elf" not in qualifies


def test_a_new_character_stores_class_saves_and_unarmored_armor_class(tmp_path):
    engine = open_engine(empty_party_campaign(tmp_path), ScriptedDice(FIGHTER_ROLLS))

    engine.act(create())

    (member,) = engine.state()["party"]["members"]
    assert member["saves"] == {"death": 12, "wands": 13, "paralysis": 14, "breath": 15, "spells": 16}
    assert member["ac"] == 9


def test_every_class_has_all_five_saves():
    from solo_roll.character import CLASS_SAVES, SAVES

    assert set(CLASS_SAVES) == set(CLASS_HIT_DICE)
    assert all(tuple(row) == SAVES for row in CLASS_SAVES.values())


def correct(engine, field, value):
    return engine.act({"type": "set_field", "who": "Brannoc", "field": field, "value": value})


def test_a_level_correction_recalculates_the_saves_from_the_class_table(tmp_path):
    engine = open_engine(empty_party_campaign(tmp_path), ScriptedDice(FIGHTER_ROLLS))
    engine.act(create())

    correct(engine, "level", 4)

    (member,) = engine.state()["party"]["members"]
    assert member["saves"] == {"death": 10, "wands": 11, "paralysis": 12, "breath": 13, "spells": 14}


def test_a_class_correction_recalculates_the_saves_and_the_hit_die(tmp_path):
    engine = open_engine(empty_party_campaign(tmp_path), ScriptedDice(FIGHTER_ROLLS))
    engine.act(create())

    correct(engine, "class", "Magic-User")

    (member,) = engine.state()["party"]["members"]
    assert member["saves"] == {"death": 13, "wands": 14, "paralysis": 13, "breath": 16, "spells": 15}
    assert member["hit_die"] == "d4"


def test_a_level_past_the_class_table_keeps_the_saves_of_its_last_row():
    from solo_roll.character import class_saves

    assert class_saves("Halfling", 8) == {"death": 4, "wands": 5, "paralysis": 6, "breath": 7, "spells": 8}
    assert class_saves("Halfling", 12) == class_saves("Halfling", 8)
