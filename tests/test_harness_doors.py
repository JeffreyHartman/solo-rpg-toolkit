"""Tests for doors on connections: the step through a door, the `door` command, door actions and the player view."""
import copy

import pytest
from harness_fixtures import HAND_MADE_MAP, TEST_RULES

from solo_roll.harness.campaign import (
    CampaignPaths,
    create_campaign,
    load_json,
    write_json,
)
from solo_roll.harness.doors import carrier_key
from solo_roll.harness.engine import open_campaign
from solo_roll.harness.mapstate import party_area
from solo_roll.rng import ScriptedDice


class BareRuleset:
    """A fake ruleset with no door procedure."""

    name = "bare"
    kind = "ruleset"

    def register(self, registry):
        pass


def door_engine(tmp_path, door, plugin=BareRuleset, dice=()):
    """An engine with the party in `gate` and `door` on the connection `gate-hall`."""
    map_data = copy.deepcopy(HAND_MADE_MAP)
    if door is not None:
        map_data["connections"][0]["door"] = door
    campaign = create_campaign(
        tmp_path / "doors", plugins=["bare"], map_data=map_data, start="gate", party=[{"name": "Brannoc"}]
    )
    return open_campaign(campaign, ScriptedDice(list(dice)), {"bare": plugin})


def gate_door(engine):
    return engine.state()["maps"]["level-1"]["connections"][0]["door"]


def test_with_no_door_procedure_a_closed_door_opens_with_no_roll_and_the_party_moves(tmp_path):
    engine = door_engine(tmp_path, {"state": "closed"})

    events = engine.act({"type": "move", "to": "hall"})

    assert [e["type"] for e in events] == ["door_opened", "area_revealed", "wake", "moved"]
    assert gate_door(engine)["state"] == "open"
    assert party_area(engine.state()) == "hall"


OUTCOMES = [{"id": "gives", "label": "Gives way", "tone": "good"}, {"id": "holds", "label": "Holds", "tone": "bad"}]


def card(procedure, roll, gives):
    return {"type": "mechanics", "procedure": procedure, "outcome": "gives" if gives else "holds", "dice": "d6",
            "rolls": [roll], "total": roll, "text": f"Rolled {roll}."}


class StuckDoorRuleset(BareRuleset):
    """A fake ruleset whose closed-door procedure rolls a d6 and opens the door on a 1 or 2."""

    def register(self, registry):
        def force(state, attempt, ctx):
            roll = ctx.dice.roll(1, 6)
            return roll <= 2, [card("force", roll, roll <= 2)]

        registry.add_rules(TEST_RULES)
        registry.add_door_procedure(self, "closed", "force", force, label="Force the door", outcomes=OUTCOMES, rule="test.rule")


def test_a_closed_door_procedure_that_succeeds_opens_the_door_and_the_party_moves(tmp_path):
    engine = door_engine(tmp_path, {"state": "closed"}, StuckDoorRuleset, dice=[2])

    events = engine.act({"type": "move", "to": "hall"})

    assert [e["type"] for e in events] == ["mechanics", "door_opened", "area_revealed", "wake", "moved"]
    assert gate_door(engine)["state"] == "open"
    assert party_area(engine.state()) == "hall"


def test_a_closed_door_procedure_that_fails_keeps_the_party_and_the_door_closed_with_no_wake(tmp_path):
    engine = door_engine(tmp_path, {"state": "closed"}, StuckDoorRuleset, dice=[5])

    events = engine.act({"type": "move", "to": "hall"})

    assert [e["type"] for e in events] == ["mechanics", "door_held"]
    assert gate_door(engine)["state"] == "closed"
    assert party_area(engine.state()) == "gate"


def test_a_step_through_an_open_door_runs_no_door_procedure(tmp_path):
    engine = door_engine(tmp_path, {"state": "open"}, StuckDoorRuleset)

    events = engine.act({"type": "move", "to": "hall"})

    assert [e["type"] for e in events] == ["area_revealed", "wake", "moved"]


def test_the_first_try_of_a_locked_door_sets_the_flag_and_keeps_the_party_with_no_wake(tmp_path):
    engine = door_engine(tmp_path, {"state": "locked"}, StuckDoorRuleset)

    events = engine.act({"type": "move", "to": "hall"})

    assert events == [{"type": "door_locked", "map": "level-1", "connection": "gate-hall", "text": "The east arch is locked."}]
    assert gate_door(engine) == {"state": "locked", "lock_known": True}
    assert party_area(engine.state()) == "gate"


def test_a_step_through_a_door_the_party_knows_is_locked_is_refused_and_changes_nothing(tmp_path):
    from solo_roll.harness.errors import DoorLockedError

    engine = door_engine(tmp_path, {"state": "locked", "lock_known": True})
    before = engine.state()

    with pytest.raises(DoorLockedError, match="locked"):
        engine.act({"type": "move", "to": "hall"})

    assert engine.state() == before


def test_close_the_door_closes_an_open_door_with_one_event_and_no_wake(tmp_path):
    engine = door_engine(tmp_path, {"state": "open"})

    events = engine.act({"type": "door", "connection": "gate-hall", "action": "close"})

    assert [e["type"] for e in events] == ["door_closed"]
    assert gate_door(engine)["state"] == "closed"


@pytest.mark.parametrize("door", [{"state": "closed"}, {"state": "locked"}])
def test_close_the_door_is_refused_for_a_door_that_the_player_sees_closed(tmp_path, door):
    from solo_roll.harness.errors import IllegalActionError

    engine = door_engine(tmp_path, door)

    with pytest.raises(IllegalActionError, match="not open"):
        engine.act({"type": "door", "connection": "gate-hall", "action": "close"})


def test_a_door_action_on_a_connection_out_of_another_area_is_refused(tmp_path):
    from solo_roll.harness.errors import NoConnectionError

    engine = door_engine(tmp_path, {"state": "open"})

    with pytest.raises(NoConnectionError):
        engine.act({"type": "door", "connection": "hall-crypt", "action": "close"})


class LockpickRuleset(BareRuleset):
    """A fake ruleset with a locked-door procedure that succeeds on a d6 roll of 1 to 3."""

    def register(self, registry):
        def pick(state, attempt, ctx):
            roll = ctx.dice.roll(1, 6)
            return roll <= 3, [card("pick", roll, roll <= 3)]

        registry.add_rules(TEST_RULES)
        registry.add_door_procedure(self, "locked", "pick", pick, label="Pick the lock", outcomes=OUTCOMES, rule="test.rule")


def door_actions(engine):
    return {a["id"]: a for a in engine.available_actions() if "door" in a}


def test_a_locked_door_procedure_is_offered_only_once_the_party_knows_of_the_lock(tmp_path):
    engine = door_engine(tmp_path, {"state": "locked"}, LockpickRuleset)
    assert {k: a["label"] for k, a in door_actions(engine).items()} == {"move:hall": "Open the east arch"}

    engine.act({"type": "move", "to": "hall"})

    assert {k: (a["label"], a["command"]) for k, a in door_actions(engine).items()} == {
        "door:gate-hall:pick": ("Pick the lock", {"type": "door", "connection": "gate-hall", "action": "pick"}),
    }


def test_a_locked_door_procedure_that_succeeds_leaves_a_closed_door(tmp_path):
    engine = door_engine(tmp_path, {"state": "locked", "lock_known": True}, LockpickRuleset, dice=[3])

    events = engine.act({"type": "door", "connection": "gate-hall", "action": "pick"})

    assert [e["type"] for e in events] == ["mechanics", "door_unlocked"]
    assert gate_door(engine)["state"] == "closed"


def test_a_locked_door_procedure_that_fails_leaves_the_door_locked(tmp_path):
    engine = door_engine(tmp_path, {"state": "locked", "lock_known": True}, LockpickRuleset, dice=[6])

    events = engine.act({"type": "door", "connection": "gate-hall", "action": "pick"})

    assert [e["type"] for e in events] == ["mechanics"]
    assert gate_door(engine)["state"] == "locked"


def test_with_no_locked_door_procedure_a_known_locked_door_offers_no_action(tmp_path):
    engine = door_engine(tmp_path, {"state": "locked", "lock_known": True})

    assert door_actions(engine) == {}


def test_an_open_door_offers_the_step_and_close_the_door(tmp_path):
    engine = door_engine(tmp_path, {"state": "open"})

    assert {k: (a["label"], a["door"]) for k, a in door_actions(engine).items()} == {
        "move:hall": ("Take the east arch", "gate-hall"),
        "door:gate-hall:close": ("Close the east arch", "gate-hall"),
    }


def test_a_connection_with_no_door_offers_no_door_action(tmp_path):
    engine = door_engine(tmp_path, None)

    assert door_actions(engine) == {}


def test_a_ruleset_registers_at_most_one_closed_door_procedure():
    from solo_roll.harness.errors import PluginError
    from solo_roll.harness.registry import Registry

    registry = Registry()
    registry.add_door_procedure(BareRuleset(), "closed", "force", lambda s, a, c: (True, []))

    with pytest.raises(PluginError, match="already"):
        registry.add_door_procedure(BareRuleset(), "closed", "kick", lambda s, a, c: (True, []))


def test_only_a_ruleset_registers_a_door_procedure():
    from solo_roll.harness.errors import PluginError
    from solo_roll.harness.registry import Registry

    class Generator:
        name = "gen"
        kind = "generator"

    with pytest.raises(PluginError, match="ruleset"):
        Registry().add_door_procedure(Generator(), "locked", "pick", lambda s, a, c: (True, []))


def ose_door_engine(tmp_path, door, dice, strength=None):
    """An OSE engine with no wandering checks, `door` on `gate-hall`, and Brannoc's STR set to `strength`."""
    from harness_fixtures import make_campaign, open_engine

    root = make_campaign(tmp_path)
    paths = CampaignPaths(root)
    state = load_json(paths.state)
    state["maps"]["level-1"]["connections"][0]["door"] = door
    if strength is not None:
        state["party"]["members"][0]["abilities"] = {"STR": strength}
    write_json(paths.state, state)
    return open_engine(root, ScriptedDice(dice))


def test_an_ose_step_through_a_closed_door_rolls_to_force_it_and_on_a_success_moves_and_takes_a_turn(tmp_path):
    engine = ose_door_engine(tmp_path, {"state": "closed"}, [3], strength=13)

    events = engine.act({"type": "move", "to": "hall"})

    assert [e["type"] for e in events] == ["mechanics", "door_opened", "area_revealed", "wake", "moved", "turn"]
    card = events[0]
    assert (card["procedure"], card["dice"], card["rolls"], card["outcome"]) == ("force_door", "d6", [3], "success")
    assert "Brannoc" in card["text"] and "3 or less" in card["text"]
    assert party_area(engine.state()) == "hall"
    assert engine.state()["dungeon"]["turn"] == 1


def test_an_ose_door_that_holds_keeps_the_party_and_the_turn_passes_with_no_wake(tmp_path):
    engine = ose_door_engine(tmp_path, {"state": "closed"}, [4], strength=13)

    events = engine.act({"type": "move", "to": "hall"})

    assert [e["type"] for e in events] == ["mechanics", "door_held", "turn"]
    assert events[0]["outcome"] == "failure"
    assert party_area(engine.state()) == "gate"
    assert engine.state()["dungeon"]["turn"] == 1
    assert gate_door(engine)["state"] == "closed"


@pytest.mark.parametrize(("strength", "needs"), [(3, 1), (8, 1), (9, 2), (12, 2), (13, 3), (16, 4), (18, 5), (None, 2)])
def test_the_ose_chance_to_force_a_door_follows_the_strongest_member_str(tmp_path, strength, needs):
    engine = ose_door_engine(tmp_path, {"state": "closed"}, [6], strength=strength)

    card = engine.act({"type": "move", "to": "hall"})[0]

    assert f"needs {needs} or less" in card["text"]


def test_an_ose_door_that_the_party_finds_locked_takes_no_roll(tmp_path):
    engine = ose_door_engine(tmp_path, {"state": "locked"}, [])

    events = engine.act({"type": "move", "to": "hall"})

    assert [e["type"] for e in events] == ["door_locked"]


def test_a_step_through_a_hidden_secret_door_is_refused_as_if_there_were_no_connection(tmp_path):
    from solo_roll.harness.errors import NoConnectionError

    engine = door_engine(tmp_path, {"state": "open", "secret": "hidden"})
    before = engine.state()

    with pytest.raises(NoConnectionError, match="^no connection from 'gate' to 'hall'$"):
        engine.act({"type": "move", "to": "hall"})

    assert engine.state() == before


def test_a_hidden_secret_door_offers_no_move_and_no_door_action(tmp_path):
    from solo_roll.harness.errors import NoConnectionError

    engine = door_engine(tmp_path, {"state": "open", "secret": "hidden"})

    assert [a["id"] for a in engine.available_actions() if a["id"].startswith(("move:", "door:"))] == []
    with pytest.raises(NoConnectionError):
        engine.act({"type": "door", "connection": "gate-hall", "action": "close"})


def test_a_found_secret_door_works_as_a_normal_door(tmp_path):
    engine = door_engine(tmp_path, {"state": "closed", "secret": "found"})

    events = engine.act({"type": "move", "to": "hall"})

    assert [e["type"] for e in events] == ["door_opened", "area_revealed", "wake", "moved"]


NEEDLE = "A needle in the latch."


@pytest.mark.parametrize(("resets", "after"), [(False, "spent"), (True, "found")])
def test_a_step_through_a_door_with_a_hidden_trap_springs_it_with_a_wake_and_the_party_moves(tmp_path, resets, after):
    trap = {"state": "hidden", "text": NEEDLE, **({"resets": True} if resets else {})}
    engine = door_engine(tmp_path, {"state": "closed", "trap": trap})

    events = engine.act({"type": "move", "to": "hall"})

    assert [e["type"] for e in events] == ["door_opened", "trap_sprung", "wake", "area_revealed", "wake", "moved"]
    assert events[1] == {
        "type": "trap_sprung", "map": "level-1", "connection": "gate-hall",
        "text": f"A trap springs on the east arch: {NEEDLE}",
    }
    assert "trap" in events[2]["reason"]
    assert gate_door(engine)["trap"]["state"] == after
    assert party_area(engine.state()) == "hall"


@pytest.mark.parametrize("trap_state", ["found", "spent"])
def test_a_step_through_a_door_with_a_found_or_spent_trap_does_not_spring_it(tmp_path, trap_state):
    engine = door_engine(tmp_path, {"state": "open", "trap": {"state": trap_state, "text": NEEDLE}})

    events = engine.act({"type": "move", "to": "hall"})

    assert [e["type"] for e in events] == ["area_revealed", "wake", "moved"]
    assert gate_door(engine)["trap"]["state"] == trap_state


def test_a_door_that_holds_does_not_spring_its_trap(tmp_path):
    engine = door_engine(tmp_path, {"state": "closed", "trap": {"state": "hidden", "text": NEEDLE}}, StuckDoorRuleset, [6])

    events = engine.act({"type": "move", "to": "hall"})

    assert [e["type"] for e in events] == ["mechanics", "door_held"]
    assert gate_door(engine)["trap"]["state"] == "hidden"


@pytest.mark.parametrize(("resets", "after"), [(False, "spent"), (True, "found")])
def test_the_party_can_set_off_a_found_trap_on_purpose_with_a_wake(tmp_path, resets, after):
    trap = {"state": "found", "text": NEEDLE, "resets": resets}
    engine = door_engine(tmp_path, {"state": "closed", "trap": trap})
    assert door_actions(engine)["door:gate-hall:spring"]["label"] == "Set off the trap on the east arch"

    events = engine.act({"type": "door", "connection": "gate-hall", "action": "spring"})

    assert [e["type"] for e in events] == ["trap_sprung", "wake"]
    assert gate_door(engine)["trap"]["state"] == after
    assert gate_door(engine)["state"] == "closed"
    assert party_area(engine.state()) == "gate"


@pytest.mark.parametrize("trap_state", ["hidden", "spent"])
def test_a_hidden_or_spent_trap_cannot_be_set_off_on_purpose(tmp_path, trap_state):
    from solo_roll.harness.errors import IllegalActionError

    engine = door_engine(tmp_path, {"state": "closed", "trap": {"state": trap_state, "text": NEEDLE}})
    assert "door:gate-hall:spring" not in door_actions(engine)

    with pytest.raises(IllegalActionError, match="no trap"):
        engine.act({"type": "door", "connection": "gate-hall", "action": "spring"})


def test_a_successful_ose_search_finds_the_secret_door_and_the_trap_of_the_party_area_each_with_a_card(tmp_path):
    door = {"state": "closed", "secret": "hidden", "trap": {"state": "hidden", "text": NEEDLE}}
    engine = ose_door_engine(tmp_path, door, [1])

    events = engine.act({"type": "procedure", "name": "search"})

    finds = [e for e in events if e["type"] in ("secret_door_found", "trap_found")]
    assert finds == [
        {"type": "secret_door_found", "map": "level-1", "connection": "gate-hall",
         "text": "The search finds a secret door: the east arch."},
        {"type": "trap_found", "map": "level-1", "connection": "gate-hall",
         "text": f"The search finds a trap on the east arch: {NEEDLE}"},
    ]
    assert gate_door(engine) == {"state": "closed", "secret": "found", "trap": {"state": "found", "text": NEEDLE}}
    assert "move:hall" in {a["id"] for a in engine.available_actions()}


def test_a_failed_ose_search_finds_nothing(tmp_path):
    door = {"state": "closed", "secret": "hidden", "trap": {"state": "hidden", "text": NEEDLE}}
    engine = ose_door_engine(tmp_path, door, [4])

    events = engine.act({"type": "procedure", "name": "search"})

    assert not [e for e in events if e["type"] in ("secret_door_found", "trap_found")]
    assert gate_door(engine)["secret"] == "hidden"


def test_a_search_finds_nothing_on_a_door_out_of_another_area(tmp_path):
    engine = ose_door_engine(tmp_path, {"state": "closed"}, [1])
    paths = CampaignPaths(tmp_path / "campaign")
    state = load_json(paths.state)
    state["maps"]["level-1"]["connections"][1]["door"] = {"state": "closed", "secret": "hidden"}
    write_json(paths.state, state)
    from harness_fixtures import open_engine

    events = open_engine(tmp_path / "campaign", ScriptedDice([1])).act({"type": "procedure", "name": "search"})

    assert not [e for e in events if e["type"] == "secret_door_found"]


@pytest.mark.parametrize("carrier, key", [
    ({"id": "down", "area": "gate", "label": "trapdoor"}, {"link": "down"}),
    ({"id": "down", "area": "gate", "label": "trapdoor", "target": None}, {"link": "down"}),
    ({"id": "gate-hall", "a": "gate", "b": "hall"}, {"connection": "gate-hall"}),
])
def test_carrier_key_tells_a_link_from_a_connection_by_its_shape(carrier, key):
    assert carrier_key(carrier) == key
