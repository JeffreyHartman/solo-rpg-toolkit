"""Tests for the control seam through `Engine.act`: the actor, procedure starters, and wakes."""
import pytest
from harness_fixtures import HAND_MADE_MAP, NO_WANDERING_PLUGINS, make_campaign, open_engine

from solo_roll.harness.campaign import create_campaign
from solo_roll.harness.engine import open_campaign
from solo_roll.harness.errors import ActorError, RefereeTurnError
from solo_roll.harness.judgment import judgment_request
from solo_roll.harness.registry import CONFIRM, PLAYER, REFEREE
from solo_roll.rng import ScriptedDice


class LairPlugin:
    """A fake ruleset with one procedure for each set of starters."""

    name = "lair"
    kind = "ruleset"

    def register(self, registry):
        for name, starters in (("roar", (REFEREE,)), ("hide", (PLAYER,)), ("wait", (PLAYER, REFEREE))):
            registry.add_procedure(name, _done(name), label=name.title(), starters=starters)
        registry.add_command("collapse", _done("collapse"), starters=(REFEREE,))
        registry.add_procedure("sneak", _done("sneak"), CONFIRM, label="Sneak")
        registry.add_judgment_category("lair", "Lair questions")
        registry.add_procedure("peek", _peek, label="Peek", judgment_categories=("lair",))


def _peek(state, command, ctx):
    if "judgment" not in command:
        return [judgment_request("lair", "Is the lair empty?", suggestion="yes", reason="r", options=["yes", "no"])]
    return [{"type": "peeked", "text": f"Peeked: {command['judgment']['answer']}."}]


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
    starters = {p["name"]: p["starters"] for p in engine.procedures()}
    assert (starters["roar"], starters["hide"], starters["wait"]) == (["referee"], ["player"], ["player", "referee"])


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


@pytest.mark.parametrize("reply", ["confirm", "change", "reject"])
def test_an_answer_to_a_referee_proposal_wakes_the_referee(tmp_path, reply):
    engine = lair_engine(tmp_path)
    [proposed] = engine.act({"type": "propose", "procedure": "sneak", "reason": "quietly"}, actor="referee")

    events = engine.act(
        {"type": "answer_proposal", "id": proposed["proposal"]["id"], "answer": reply, "inputs": {}}, actor="player"
    )

    assert len(wakes(events)) == 1


def test_an_answer_to_a_judgment_call_the_referee_raised_wakes_the_referee(tmp_path):
    engine = lair_engine(tmp_path)
    [raised] = engine.act(
        {"type": "judgment", "category": "lair", "question": "Asleep?", "suggestion": "yes", "reason": "r"},
        actor="referee",
    )

    events = engine.act({"type": "answer_judgment", "id": raised["judgment"]["id"], "answer": "no"}, actor="player")

    assert len(wakes(events)) == 1


def test_a_judgment_call_raised_inside_a_referee_procedure_wakes_the_referee_when_answered(tmp_path):
    engine = lair_engine(tmp_path)
    [raised] = engine.act({"type": "propose", "procedure": "peek", "reason": "r"}, actor="referee")

    events = engine.act({"type": "answer_judgment", "id": raised["judgment"]["id"], "answer": "no"}, actor="player")

    assert [e["type"] for e in events] == ["judgment_answered", "peeked", "wake"]


def test_an_answer_to_a_judgment_call_from_a_procedure_the_player_started_raises_no_wake(tmp_path):
    engine = lair_engine(tmp_path)
    [raised] = engine.act({"type": "procedure", "name": "peek"}, actor="player")

    events = engine.act({"type": "answer_judgment", "id": raised["judgment"]["id"], "answer": "no"}, actor="player")

    assert wakes(events) == []


def test_a_confirmed_proposal_that_raises_a_judgment_call_wakes_the_referee_only_when_that_call_is_answered(tmp_path):
    engine = lair_engine(tmp_path)
    engine.change_setting("confirm", "peek", "confirm")
    [proposed] = engine.act({"type": "propose", "procedure": "peek", "reason": "r"}, actor="referee")

    confirmed = engine.act({"type": "answer_proposal", "id": proposed["proposal"]["id"], "answer": "confirm"})
    card = next(e["judgment"] for e in confirmed if e["type"] == "judgment_call")
    answered = engine.act({"type": "answer_judgment", "id": card["id"], "answer": "yes"})

    assert wakes(confirmed) == []
    assert len(wakes(answered)) == 1


def test_the_engine_refuses_a_player_command_while_a_referee_turn_runs(tmp_path):
    engine = lair_engine(tmp_path)
    engine.referee_turn_running = True

    with pytest.raises(RefereeTurnError):
        engine.act({"type": "procedure", "name": "wait"}, actor="player")
    assert engine.act({"type": "procedure", "name": "wait"}, actor="referee")[0]["type"] == "wait"

    engine.referee_turn_running = False
    assert engine.act({"type": "procedure", "name": "wait"}, actor="player")[0]["type"] == "wait"


def test_the_engine_refuses_an_unknown_actor(tmp_path):
    engine = lair_engine(tmp_path)

    with pytest.raises(ActorError):
        engine.act({"type": "procedure", "name": "wait"}, actor="goblin")
