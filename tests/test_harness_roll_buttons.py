"""Tests for roll buttons and the procedure menu: a field spec names a procedure, and the player starts it (ADR 0009)."""
import pytest

from solo_roll.harness.errors import PluginError
from solo_roll.harness.registry import PLAYER, REFEREE, Registry, build_registry


class Ruleset:
    name = "rules"
    kind = "ruleset"


SCORES = {
    "type": "group", "label": "Scores", "edit": "correction", "parts": {"STR": "Strength", "WIT": "Wit"},
    "roll": {"procedure": "test", "member": "who", "part": "score"},
}


def test_a_field_spec_names_its_roll_and_reads_it_as_json():
    registry = Registry()

    registry.add_member_fields(Ruleset(), {"scores": SCORES})

    [scores] = registry.member_fields
    assert scores.as_json()["roll"] == {"procedure": "test", "member": "who", "part": "score"}


@pytest.mark.parametrize("spec", [
    {**SCORES, "roll": {"member": "who", "part": "score"}},
    {**SCORES, "roll": {"procedure": "test", "member": "who"}},
    {**SCORES, "roll": {"procedure": "test", "part": "score", "dice": "d6"}},
    {"type": "integer", "label": "Luck", "edit": "free", "roll": {"procedure": "test", "part": "score"}},
], ids=["no procedure", "group with no part input", "unknown key", "part on a field that is not a group"])
def test_a_malformed_roll_is_refused(spec):
    with pytest.raises(PluginError, match="roll"):
        Registry().add_member_fields(Ruleset(), {"scores": spec})


def _plugin(fields, starters=(PLAYER, REFEREE), choices=("STR", "WIT")):
    class Plugin(Ruleset):
        def register(self, registry):
            registry.add_member_fields(self, fields)
            registry.add_procedure("test", lambda s, c, x: [], label="Test", starters=starters, inputs={
                "who": {"type": "string", "label": "Character"},
                "score": {"type": "string", "label": "Score", "choices": list(choices)},
            })
    return {"rules": Plugin}


@pytest.mark.parametrize(("roll", "problem"), [
    ({"procedure": "nothing", "member": "who", "part": "score"}, "no procedure"),
    ({"procedure": "test", "member": "whom", "part": "score"}, "no input 'whom'"),
    ({"procedure": "test", "member": "who", "part": "wits"}, "no input 'wits'"),
])
def test_a_roll_must_name_a_registered_procedure_and_its_inputs(roll, problem):
    with pytest.raises(PluginError, match=problem):
        build_registry(["rules"], _plugin({"scores": {**SCORES, "roll": roll}}))


def test_a_roll_must_name_a_procedure_the_player_can_start():
    with pytest.raises(PluginError, match="player"):
        build_registry(["rules"], _plugin({"scores": SCORES}, starters=(REFEREE,)))


def test_each_part_of_a_rolled_group_must_be_a_choice_of_its_input():
    with pytest.raises(PluginError, match="WIT"):
        build_registry(["rules"], _plugin({"scores": SCORES}, choices=("STR",)))


def test_a_valid_roll_builds():
    registry = build_registry(["rules"], _plugin({"scores": SCORES}))

    assert registry.member_fields[0].as_json()["roll"]["procedure"] == "test"


def test_the_menu_lists_each_procedure_the_player_can_start_and_none_only_the_referee_starts(tmp_path):
    from test_harness_control import lair_engine

    menu = lair_engine(tmp_path).procedure_menu()

    assert [p["name"] for p in menu] == ["hide", "wait", "sneak", "peek"]


def test_the_menu_gives_each_input_with_its_label_choices_and_default(tmp_path):
    from harness_fixtures import make_campaign, open_engine

    menu = {p["name"]: p for p in open_engine(make_campaign(tmp_path)).procedure_menu()}

    check = menu["ability_check"]
    assert (check["label"], check["target"]) == ("Ability check", True)
    assert check["inputs"] == [
        {"name": "member", "type": "string", "label": "Character", "required": True},
        {"name": "ability", "type": "string", "label": "Ability", "choices": ["STR", "INT", "WIS", "DEX", "CON", "CHA"],
         "required": True},
        {"name": "modifier", "type": "integer", "label": "Modifier added to the d20", "default": 0, "required": False},
    ]
    assert "initiative" not in menu


def test_ose_names_the_ability_check_and_the_saving_throw_in_its_field_specs():
    from harness_fixtures import BUILTIN_PLUGINS

    fields = {f.key: f.as_json() for f in build_registry(["ose"], BUILTIN_PLUGINS).member_fields}

    assert fields["abilities"]["roll"] == {"procedure": "ability_check", "member": "member", "part": "ability"}
    assert fields["saves"]["roll"] == {"procedure": "saving_throw", "member": "member", "part": "save"}


def test_the_fake_test_ruleset_names_its_roll_on_its_track():
    from harness_fixtures import BUILTIN_PLUGINS

    fields = {f.key: f.as_json() for f in build_registry(["fake"], BUILTIN_PLUGINS).member_fields}

    assert fields["grit"]["roll"] == {"procedure": "push", "member": "member"}


def test_a_check_the_player_starts_from_a_roll_button_shows_its_card_raises_no_wake_and_takes_one_digest_line(tmp_path):
    from harness_fixtures import HAND_MADE_MAP, open_engine

    from solo_roll.harness.campaign import create_campaign
    from solo_roll.rng import ScriptedDice

    campaign = create_campaign(
        tmp_path / "c", ["ose"], HAND_MADE_MAP, "gate", party=[{"name": "Brannoc", "abilities": {"STR": 14}}]
    )
    engine = open_engine(campaign, ScriptedDice([9]))
    engine.move_cursor()

    events = engine.act(
        {"type": "procedure", "name": "ability_check", "inputs": {"member": "Brannoc", "ability": "STR"}}, actor=PLAYER
    )

    assert [(e["type"], e["outcome"]) for e in events] == [("mechanics", "success")]
    assert engine.unseen_digest().referee.splitlines()[1:] == ["- Brannoc checks STR: rolled 9, needs 14 or less. Success."]
