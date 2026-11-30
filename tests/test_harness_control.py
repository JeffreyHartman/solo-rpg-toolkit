"""Tests for the control seam through `Engine.act`: the actor, procedure starters, and wakes."""
import pytest
from harness_fixtures import HAND_MADE_MAP, NO_WANDERING_PLUGINS, make_campaign, open_engine

from solo_roll.harness.campaign import create_campaign
from solo_roll.harness.engine import open_campaign
from solo_roll.harness.errors import ActorError
from solo_roll.harness.registry import PLAYER, REFEREE
from solo_roll.rng import ScriptedDice


class LairPlugin:
    """A fake ruleset with one procedure for each set of starters."""

    name = "lair"
    kind = "ruleset"

    def register(self, registry):
        for name, starters in (("roar", (REFEREE,)), ("hide", (PLAYER,)), ("wait", (PLAYER, REFEREE))):
            registry.add_procedure(name, _done(name), label=name.title(), starters=starters)
        registry.add_command("collapse", _done("collapse"), starters=(REFEREE,))


def _done(name):
    return lambda state, command, ctx: [{"type": name, "text": f"{name.title()}."}]


def lair_engine(tmp_path):
    campaign = create_campaign(
        tmp_path / "lair", plugins=["lair"], map_data=HAND_MADE_MAP, start="gate", party=[{"name": "Brannoc"}]
    )
    return open_campaign(campaign, ScriptedDice([]), {"lair": LairPlugin})


def wakes(events):
    return [e for e in events if e["type"] == "wake"]


def test_a_move_into_an_area_the_party_has_not_seen_wakes_the_referee_with_a_reason(tmp_path):
    engine = open_engine(make_campaign(tmp_path))

    events = engine.act({"type": "move", "to": "hall"}, actor="player")

    [wake] = wakes(events)
    assert "Long Hall" in wake["reason"]


def test_a_move_to_an_explored_area_raises_no_wake(tmp_path):
    engine = open_engine(make_campaign(tmp_path))
    engine.act({"type": "move", "to": "hall"}, actor="player")

    events = engine.act({"type": "move", "to": "gate"}, actor="player")

    assert [e["type"] for e in events] == ["moved", "turn"]


def test_a_player_command_for_a_procedure_only_the_referee_starts_is_refused_and_changes_nothing(tmp_path):
    engine = lair_engine(tmp_path)
    before = engine.state()

    with pytest.raises(ActorError):
        engine.act({"type": "procedure", "name": "roar"}, actor="player")

    assert engine.state() == before


def test_the_referee_can_run_a_procedure_only_it_starts(tmp_path):
    engine = lair_engine(tmp_path)

    events = engine.act({"type": "propose", "procedure": "roar", "reason": "the lair wakes"}, actor="referee")

    assert [e["type"] for e in events] == ["roar"]


def test_the_referee_cannot_start_a_procedure_only_the_player_starts(tmp_path):
    engine = lair_engine(tmp_path)

    with pytest.raises(ActorError):
        engine.act({"type": "procedure", "name": "hide"}, actor="referee")
    with pytest.raises(ActorError):
        engine.act({"type": "propose", "procedure": "hide", "reason": "x"}, actor="referee")


def test_a_procedure_starts_for_both_actors_by_default(tmp_path):
    engine = lair_engine(tmp_path)

    assert engine.act({"type": "procedure", "name": "wait"}, actor="player")[0]["type"] == "wait"
    assert engine.act({"type": "procedure", "name": "wait"}, actor="referee")[0]["type"] == "wait"
    assert {p["name"]: p["starters"] for p in engine.procedures()} == {
        "roar": ["referee"], "hide": ["player"], "wait": ["player", "referee"],
    }


def test_a_plugin_command_only_the_referee_starts_is_refused_for_the_player(tmp_path):
    engine = lair_engine(tmp_path)

    with pytest.raises(ActorError):
        engine.act({"type": "collapse"}, actor="player")
    assert engine.act({"type": "collapse"}, actor="referee")[0]["type"] == "collapse"


@pytest.mark.parametrize("command", [
    {"type": "propose", "procedure": "wait", "reason": "x"},
    {"type": "judgment", "category": "rules", "question": "q", "suggestion": "yes", "reason": "r"},
])
def test_the_player_cannot_propose_or_raise_a_judgment_call(tmp_path, command):
    engine = lair_engine(tmp_path)

    with pytest.raises(ActorError):
        engine.act(command, actor="player")


@pytest.mark.parametrize("command", [
    {"type": "answer_proposal", "id": "p1", "answer": "confirm"},
    {"type": "answer_judgment", "id": "j1", "answer": "yes"},
])
def test_the_referee_cannot_answer_for_the_player(tmp_path, command):
    engine = lair_engine(tmp_path)

    with pytest.raises(ActorError):
        engine.act(command, actor="referee")


def test_the_player_cannot_edit_a_monster(tmp_path):
    engine = open_engine(make_campaign(tmp_path))
    state = engine.state()
    state["combat"] = {"area": "gate", "outcome": None, "round": 1, "phase": "party", "first": "party",
                       "acted": [], "monsters": [{"id": "m1", "name": "Goblin", "hp": 4, "max_hp": 4, "ac": 6,
                                                  "thac0": 19, "damage": "1d6", "status": "alive"}]}
    engine._state = state

    with pytest.raises(ActorError):
        engine.act({"type": "edit", "who": "m1", "change": "hp", "value": "-1", "reason": "x"}, actor="player")
    engine.act({"type": "edit", "who": "Brannoc", "change": "condition", "value": "tired", "reason": "x"}, actor="player")


def test_the_shipped_monster_procedures_and_commands_are_for_the_referee_only(tmp_path):
    campaign = create_campaign(
        tmp_path / "c", plugins=["ose", "flextale"], map_data=HAND_MADE_MAP, start="gate", party=[{"name": "B"}]
    )
    engine = open_campaign(campaign, ScriptedDice([]), NO_WANDERING_PLUGINS)

    starters = {p["name"]: p["starters"] for p in engine.procedures()}
    assert starters["simple_ai"] == ["referee"]
    assert starters["initiative"] == ["referee"]
    with pytest.raises(ActorError):
        engine.act({"type": "procedure", "name": "simple_ai", "inputs": {"monster": "m1"}}, actor="player")
    with pytest.raises(ActorError):
        engine.act({"type": "monster_action", "monster": "m1", "kind": "flee", "reason": "x"}, actor="player")
