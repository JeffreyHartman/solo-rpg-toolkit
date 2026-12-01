"""Tests for the engine step of the party token, `{"type": "move", "to": area}`, through `Engine.act`."""
import pytest
from harness_fixtures import BUILTIN_PLUGINS, HAND_MADE_MAP, make_campaign, open_engine

from solo_roll.harness.campaign import CampaignPaths, create_campaign, load_json, write_json
from solo_roll.harness.engine import open_campaign
from solo_roll.harness.errors import CombatMoveError, MoveBlockedError, NoConnectionError
from solo_roll.harness.mapstate import fog, party_area
from solo_roll.harness.registry import build_registry
from solo_roll.rng import ScriptedDice


class BareRuleset:
    """A fake ruleset that registers nothing for moves."""

    name = "bare"
    kind = "ruleset"

    def register(self, registry):
        pass


def bare_engine(tmp_path, plugin=BareRuleset, **state_changes):
    """An engine for a campaign on `HAND_MADE_MAP` with the party in `gate`, and `state_changes` saved into its state."""
    campaign = create_campaign(
        tmp_path / "bare", plugins=["bare"], map_data=HAND_MADE_MAP, start="gate", party=[{"name": "Brannoc"}]
    )
    paths = CampaignPaths(campaign)
    write_json(paths.state, {**load_json(paths.state), **state_changes})
    return open_campaign(campaign, ScriptedDice([]), {"bare": plugin})


def test_a_ruleset_with_no_move_command_still_moves_the_party_along_a_connection(tmp_path):
    engine = bare_engine(tmp_path)

    events = engine.act({"type": "move", "to": "hall"})

    assert [e["type"] for e in events] == ["area_revealed", "wake", "moved"]
    assert party_area(engine.state()) == "hall"
    assert fog(engine.state(), "hall") == "explored"


def test_a_step_to_an_explored_area_emits_only_its_moved_event_and_no_wake(tmp_path):
    engine = bare_engine(tmp_path)
    engine.act({"type": "move", "to": "hall"})

    events = engine.act({"type": "move", "to": "gate"})

    assert events == [
        {
            "type": "moved",
            "map": "level-1",
            "from": "hall",
            "to": "gate",
            "connection": "gate-hall",
            "text": "The party moves from Long Hall to Gatehouse.",
        }
    ]


@pytest.mark.parametrize("to", ["crypt", "nowhere", None])
def test_a_step_with_no_connection_from_the_party_area_is_refused_and_changes_nothing(tmp_path, to):
    engine = bare_engine(tmp_path)
    before = engine.state()

    with pytest.raises(NoConnectionError, match="gate"):
        engine.act({"type": "move", "to": to})

    assert engine.state() == before


def test_a_step_during_combat_is_refused_and_changes_nothing(tmp_path):
    engine = bare_engine(tmp_path, combat={"round": 1})
    before = engine.state()

    with pytest.raises(CombatMoveError):
        engine.act({"type": "move", "to": "hall"})

    assert engine.state() == before


def test_a_step_when_the_party_is_on_no_map_is_refused(tmp_path):
    engine = bare_engine(tmp_path, active_map=None)

    with pytest.raises(NoConnectionError, match="no map"):
        engine.act({"type": "move", "to": "hall"})


class NarrowRuleset:
    """A fake ruleset that blocks every step into the crypt."""

    name = "bare"
    kind = "ruleset"

    def register(self, registry):
        registry.add_move_block(lambda state, step: "the crypt stair is too narrow" if step["to"] == "crypt" else None)


def test_a_step_that_the_ruleset_blocks_is_refused_with_its_reason_and_changes_nothing(tmp_path):
    engine = bare_engine(tmp_path, NarrowRuleset)
    engine.act({"type": "move", "to": "hall"})
    before = engine.state()

    with pytest.raises(MoveBlockedError, match="too narrow"):
        engine.act({"type": "move", "to": "crypt"})

    assert engine.state() == before


def test_a_ruleset_block_gets_the_step_and_lets_other_steps_pass(tmp_path):
    seen = []

    class WatchfulRuleset(BareRuleset):
        def register(self, registry):
            registry.add_move_block(lambda state, step: seen.append(step) or None)

    engine = bare_engine(tmp_path, WatchfulRuleset)

    engine.act({"type": "move", "to": "hall"})

    assert [(s["map"], s["from"], s["to"], s["connection"]) for s in seen] == [("level-1", "gate", "hall", "gate-hall")]
    assert party_area(engine.state()) == "hall"


def test_the_ose_ruleset_registers_no_move_command(tmp_path):
    registry = build_registry(["ose"], BUILTIN_PLUGINS)

    assert "move" not in registry.commands


def test_an_ose_step_takes_a_turn_through_the_moved_trigger(tmp_path):
    engine = open_engine(make_campaign(tmp_path))

    events = engine.act({"type": "move", "to": "hall"})

    assert [e["type"] for e in events] == ["area_revealed", "wake", "moved", "turn"]
    assert engine.state()["dungeon"]["turn"] == 1


def move_actions(engine):
    return {a["id"]: a for a in engine.available_actions() if a["command"]["type"] == "move"}


def test_the_available_actions_list_each_way_out_of_the_party_area_also_into_a_hidden_area(tmp_path):
    engine = bare_engine(tmp_path)
    engine.act({"type": "move", "to": "hall"})

    actions = move_actions(engine)

    assert {k: (a["label"], a["command"]) for k, a in actions.items()} == {
        "move:gate": ("Go to Gatehouse", {"type": "move", "to": "gate"}),
        "move:crypt": ("Take the north stair", {"type": "move", "to": "crypt"}),
    }



def test_there_are_no_move_actions_when_the_party_is_on_no_map(tmp_path):
    engine = bare_engine(tmp_path, active_map=None)

    assert move_actions(engine) == {}


def two_ways_engine(tmp_path):
    """An engine with the party in `gate` and two connections to `hall`: a closed oak door, then an open arch."""
    map_data = {**HAND_MADE_MAP, "connections": [
        {"id": "gate-hall-door", "a": "gate", "b": "hall", "label": "oak door", "door": {"state": "closed"}},
        {"id": "gate-hall-arch", "a": "gate", "b": "hall", "label": "arch"},
    ]}
    campaign = create_campaign(
        tmp_path / "two", plugins=["bare"], map_data=map_data, start="gate", party=[{"name": "Brannoc"}]
    )
    return open_campaign(campaign, ScriptedDice([]), {"bare": BareRuleset})


def test_two_connections_to_one_area_give_two_move_actions_that_name_their_connection(tmp_path):
    engine = two_ways_engine(tmp_path)

    actions = move_actions(engine)

    assert {k: (a["label"], a["command"]) for k, a in actions.items()} == {
        "move:hall:gate-hall-door": ("Open the oak door", {"type": "move", "to": "hall", "connection": "gate-hall-door"}),
        "move:hall:gate-hall-arch": ("Take the arch", {"type": "move", "to": "hall", "connection": "gate-hall-arch"}),
    }


def test_a_step_with_a_connection_goes_through_that_connection(tmp_path):
    engine = two_ways_engine(tmp_path)

    events = engine.act({"type": "move", "to": "hall", "connection": "gate-hall-arch"})

    assert events[-1]["connection"] == "gate-hall-arch"
    assert party_area(engine.state()) == "hall"


def test_a_step_with_a_connection_that_does_not_reach_the_area_is_refused(tmp_path):
    engine = bare_engine(tmp_path)

    with pytest.raises(NoConnectionError, match="no connection 'hall-crypt' from 'gate' to 'hall'"):
        engine.act({"type": "move", "to": "hall", "connection": "hall-crypt"})
