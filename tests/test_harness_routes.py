"""Tests for the drop of the party token, `{"type": "drop", "at": [x, y]}`, and the routes it runs, through `Engine.act`."""
import copy

import pytest
from flextale_fakes import write_tables
from harness_fixtures import NO_WANDERING_PLUGINS, TEST_RULES

from solo_roll import OSE_DATA_DIR

from solo_roll.harness.campaign import CampaignPaths, create_campaign, load_json, write_json
from solo_roll.harness.digest import digest
from solo_roll.harness.engine import open_campaign
from solo_roll.harness.errors import (
    ActorError, CombatMoveError, DoorLockedError, DropError, IllegalActionError, MoveBlockedError, NoRouteError,
)
from solo_roll.harness.history import read_history
from solo_roll.harness.mapstate import fog, party_area, party_token
from solo_roll.harness.plugins.flextale import FlextalePlugin
from solo_roll.harness.plugins.ose import OsePlugin
from solo_roll.harness.registry import wake
from solo_roll.rng import ScriptedDice

# Five 30 by 30 areas in a row, 10 apart, on a 10-unit grid. Every area but `end` starts explored.
ROW_MAP = {
    "name": "Row",
    "areas": {
        "gate": {"name": "Gatehouse", "fog": "explored", "shape": [{"rect": [0, 0, 30, 30]}]},
        "hall": {"name": "Long Hall", "fog": "explored", "shape": [{"rect": [40, 0, 30, 30]}]},
        "well": {"name": "Well Room", "fog": "explored", "shape": [{"rect": [80, 0, 30, 30]}]},
        "crypt": {"name": "Crypt", "fog": "explored", "shape": [{"rect": [120, 0, 30, 30]}]},
        "end": {"name": "Dead End", "fog": "known", "shape": [{"rect": [160, 0, 30, 30]}]},
    },
    "connections": [
        {"id": "gate-hall", "a": "gate", "b": "hall"},
        {"id": "hall-well", "a": "hall", "b": "well"},
        {"id": "well-crypt", "a": "well", "b": "crypt"},
        {"id": "crypt-end", "a": "crypt", "b": "end"},
    ],
}


def centre(x0):
    return [x0 + 15, 15]


def ose_engine(tmp_path, map_data=ROW_MAP, dice=()):
    campaign = create_campaign(
        tmp_path / "routes", plugins=["ose"], map_data=copy.deepcopy(map_data), start="gate", party=[{"name": "Brannoc"}]
    )
    return open_campaign(campaign, ScriptedDice(list(dice)), NO_WANDERING_PLUGINS)


def test_a_drop_three_areas_away_moves_the_party_there_and_takes_a_turn_for_each_step(tmp_path):
    engine = ose_engine(tmp_path)

    events = engine.act({"type": "drop", "at": centre(120)})

    assert party_area(engine.state()) == "crypt"
    assert [(e["from"], e["to"]) for e in events if e["type"] == "moved"] == [
        ("gate", "hall"), ("hall", "well"), ("well", "crypt")
    ]
    assert [e["turn"] for e in events if e["type"] == "turn"] == [1, 2, 3]
    assert engine.state()["dungeon"]["turn"] == 3


class BareRuleset:
    """A fake ruleset that registers nothing for moves."""

    name = "bare"
    kind = "ruleset"

    def register(self, registry):
        pass


def bare_engine(tmp_path, plugin=BareRuleset, map_data=ROW_MAP, start="gate", **state_changes):
    """An engine on a copy of `map_data` with the party in `start`, and `state_changes` saved into its state."""
    campaign = create_campaign(
        tmp_path / "bare", plugins=["bare"], map_data=copy.deepcopy(map_data), start=start, party=[{"name": "Brannoc"}]
    )
    paths = CampaignPaths(campaign)
    write_json(paths.state, {**load_json(paths.state), **state_changes})
    return open_campaign(campaign, ScriptedDice([]), {"bare": plugin})


def with_doors(**doors):
    """`ROW_MAP` with a door on each named connection."""
    map_data = copy.deepcopy(ROW_MAP)
    for connection in map_data["connections"]:
        if connection["id"] in doors:
            connection["door"] = doors[connection["id"]]
            connection["label"] = "oak door"
    return map_data


def test_a_route_shows_one_move_card_first_that_names_the_areas_on_the_way(tmp_path):
    engine = bare_engine(tmp_path)

    events = engine.act({"type": "drop", "at": centre(120)})

    assert events[0] == {
        "type": "route",
        "map": "level-1",
        "areas": ["gate", "hall", "well", "crypt"],
        "to": "crypt",
        "text": "The party goes from Gatehouse to Crypt by way of Long Hall, Well Room.",
    }
    assert [e["type"] for e in events[1:]] == ["moved", "moved", "moved"]
    assert all(e["route"] for e in events[1:])


def test_a_route_ends_on_a_known_area_and_explores_it_with_a_wake(tmp_path):
    engine = bare_engine(tmp_path, start="hall")

    events = engine.act({"type": "drop", "at": centre(160)})

    assert party_area(engine.state()) == "end"
    assert fog(engine.state(), "end") == "explored"
    assert "stopped" not in events[0]
    assert [e["type"] for e in events][-3:] == ["area_revealed", "wake", "moved"]


def test_a_route_does_not_pass_a_known_area_that_is_not_explored(tmp_path):
    map_data = copy.deepcopy(ROW_MAP)
    map_data["areas"]["well"]["fog"] = "known"
    engine = bare_engine(tmp_path, map_data=map_data)
    before = engine.state()

    with pytest.raises(NoRouteError, match="no route through explored areas leads to Crypt"):
        engine.act({"type": "drop", "at": centre(120)})

    assert engine.state() == before


def test_a_route_stops_where_a_step_raises_a_wake_and_its_card_names_the_area_and_the_reason(tmp_path):
    map_data = copy.deepcopy(ROW_MAP)
    map_data["tokens"] = [{"id": "monster-1", "kind": "monster", "ref": "goblin", "label": "3 goblins",
                           "area": "hall", "x": 55, "y": 15}]
    engine = bare_engine(tmp_path, map_data=map_data)

    events = engine.act({"type": "drop", "at": centre(120)})

    assert party_area(engine.state()) == "hall"
    assert events[0]["stopped"] == {"area": "hall", "reason": "the party enters Long Hall, where it meets 3 goblins"}
    assert events[0]["text"] == (
        "The party sets out from Gatehouse for Crypt. "
        "The route stops in Long Hall: the party enters Long Hall, where it meets 3 goblins."
    )
    assert [e["type"] for e in events[1:]] == ["wake", "moved"]


def test_a_route_that_stops_leaves_the_token_in_the_middle_of_the_last_area(tmp_path):
    map_data = copy.deepcopy(ROW_MAP)
    map_data["tokens"] = [{"id": "npc-1", "kind": "npc", "ref": "Old Wen", "area": "well", "x": 85, "y": 5}]
    engine = bare_engine(tmp_path, map_data=map_data)

    engine.act({"type": "drop", "at": [128, 8]})

    token = party_token(engine.state())
    assert (token["area"], token["x"], token["y"]) == ("well", 95, 15)


class TriggerRuleset(BareRuleset):
    """A fake ruleset whose `moved` trigger runs `react(state, event)` on each step."""

    def __init__(self, react):
        self.react = react

    def register(self, registry):
        registry.add_trigger("moved", lambda state, event, ctx: self.react(state, event))


def trigger_engine(tmp_path, react):
    return bare_engine(tmp_path, lambda: TriggerRuleset(react))


def test_a_route_stops_where_a_trigger_of_a_step_raises_a_wake(tmp_path):
    engine = trigger_engine(tmp_path, lambda state, event: [wake("a draught")] if event["to"] == "well" else [])

    events = engine.act({"type": "drop", "at": centre(120)})

    assert party_area(engine.state()) == "well"
    assert events[0]["stopped"] == {"area": "well", "reason": "a draught"}


def test_a_route_stops_where_combat_starts(tmp_path):
    def ambush(state, event):
        if event["to"] != "hall":
            return []
        state["combat"] = {"round": 0, "rows": []}
        return [{"type": "combat_started", "text": "Combat begins."}]

    engine = trigger_engine(tmp_path, ambush)

    events = engine.act({"type": "drop", "at": centre(120)})

    assert party_area(engine.state()) == "hall"
    assert events[0]["stopped"] == {"area": "hall", "reason": "combat started"}


@pytest.mark.parametrize("kind, reason", [
    ("judgment_call", "a judgment call waits for the player"), ("proposal", "a proposal waits for the player"),
])
def test_a_route_stops_where_a_card_waits_for_the_player(tmp_path, kind, reason):
    engine = trigger_engine(tmp_path, lambda state, event: [{"type": kind, "text": "?"}] if event["to"] == "hall" else [])

    events = engine.act({"type": "drop", "at": centre(120)})

    assert events[0]["stopped"] == {"area": "hall", "reason": reason}


class NarrowRuleset(BareRuleset):
    """A fake ruleset that blocks every step into the well room."""

    def register(self, registry):
        registry.add_move_block(lambda state, step: "the way is too narrow" if step["to"] == "well" else None)


def test_a_route_stops_before_a_step_that_the_ruleset_blocks(tmp_path):
    engine = bare_engine(tmp_path, NarrowRuleset)

    events = engine.act({"type": "drop", "at": centre(120)})

    assert party_area(engine.state()) == "hall"
    assert events[0]["stopped"] == {"area": "hall", "reason": "the way is too narrow"}


def test_a_route_whose_first_step_is_refused_is_refused_whole_with_no_change(tmp_path):
    engine = bare_engine(tmp_path, NarrowRuleset, start="hall")
    before = engine.state()

    with pytest.raises(MoveBlockedError, match="too narrow"):
        engine.act({"type": "drop", "at": centre(120)})

    assert engine.state() == before


@pytest.mark.parametrize("door, shown", [
    ({"state": "closed"}, "closed"),
    ({"state": "locked"}, "closed"),
    ({"state": "locked", "lock_known": True}, "locked"),
])
def test_a_route_never_passes_a_door_that_is_not_open_and_the_refusal_names_it(tmp_path, door, shown):
    engine = bare_engine(tmp_path, map_data=with_doors(**{"hall-well": door}))
    before = engine.state()

    with pytest.raises(NoRouteError, match=f"no open route leads to Crypt: the oak door is {shown}"):
        engine.act({"type": "drop", "at": centre(120)})

    assert engine.state() == before


def test_a_route_passes_an_open_door(tmp_path):
    engine = bare_engine(tmp_path, map_data=with_doors(**{"hall-well": {"state": "open"}}))

    engine.act({"type": "drop", "at": centre(120)})

    assert party_area(engine.state()) == "crypt"


def test_a_route_never_passes_a_secret_door_that_is_not_found_and_does_not_name_it(tmp_path):
    engine = bare_engine(tmp_path, map_data=with_doors(**{"hall-well": {"state": "open", "secret": "hidden"}}))

    with pytest.raises(NoRouteError) as refused:
        engine.act({"type": "drop", "at": centre(120)})

    assert "door" not in str(refused.value)


def test_a_route_passes_a_found_secret_door_that_is_open(tmp_path):
    engine = bare_engine(tmp_path, map_data=with_doors(**{"hall-well": {"state": "open", "secret": "found"}}))

    engine.act({"type": "drop", "at": centre(120)})

    assert party_area(engine.state()) == "crypt"


def test_a_route_takes_the_open_way_round_a_closed_door(tmp_path):
    map_data = with_doors(**{"hall-well": {"state": "closed"}})
    map_data["areas"]["yard"] = {"name": "Yard", "fog": "explored", "shape": [{"rect": [60, 40, 30, 30]}]}
    map_data["connections"] += [{"id": "hall-yard", "a": "hall", "b": "yard"}, {"id": "yard-well", "a": "yard", "b": "well"}]
    engine = bare_engine(tmp_path, map_data=map_data)

    events = engine.act({"type": "drop", "at": centre(120)})

    assert events[0]["areas"] == ["gate", "hall", "yard", "well", "crypt"]


def test_a_drop_on_the_next_area_through_a_closed_door_runs_the_door_rules_as_one_step(tmp_path):
    engine = bare_engine(tmp_path, map_data=with_doors(**{"gate-hall": {"state": "closed"}}))

    events = engine.act({"type": "drop", "at": centre(40)})

    assert [e["type"] for e in events] == ["door_opened", "moved"]
    assert party_area(engine.state()) == "hall"


OUTCOMES = [{"id": "gives", "label": "Gives way", "tone": "good"}, {"id": "holds", "label": "Holds", "tone": "bad"}]


class StuckDoorRuleset(BareRuleset):
    """A fake ruleset whose closed-door procedure never opens the door."""

    def register(self, registry):
        def force(state, attempt, ctx):
            return False, [{"type": "mechanics", "procedure": "force", "outcome": "holds", "dice": "d6", "rolls": [6],
                            "total": 6, "text": "Rolled 6."}]

        registry.add_rules(TEST_RULES)
        registry.add_door_procedure(self, "closed", "force", force, label="Force the door", outcomes=OUTCOMES, rule="test.rule")


def test_a_drop_on_the_next_area_through_a_door_that_holds_leaves_the_party_and_its_token(tmp_path):
    engine = bare_engine(tmp_path, StuckDoorRuleset, map_data=with_doors(**{"gate-hall": {"state": "closed"}}))
    token = party_token(engine.state())

    events = engine.act({"type": "drop", "at": centre(40)})

    assert [e["type"] for e in events] == ["mechanics", "door_held"]
    assert party_token(engine.state()) == token


def test_a_drop_on_the_next_area_through_a_door_known_to_be_locked_is_refused(tmp_path):
    engine = bare_engine(tmp_path, map_data=with_doors(**{"gate-hall": {"state": "locked", "lock_known": True}}))

    with pytest.raises(DoorLockedError, match="oak door is locked"):
        engine.act({"type": "drop", "at": centre(40)})


def test_a_single_step_shows_its_moved_card_and_no_route_card(tmp_path):
    engine = bare_engine(tmp_path)

    events = engine.act({"type": "drop", "at": centre(40)})

    assert [e["type"] for e in events] == ["moved"]
    assert "route" not in events[0]


@pytest.mark.parametrize("at", [[35, 50], [500, 500]])
def test_a_drop_on_rock_is_refused_with_its_reason(tmp_path, at):
    engine = bare_engine(tmp_path)
    before = engine.state()

    with pytest.raises(DropError, match="the party knows of no area there"):
        engine.act({"type": "drop", "at": at})

    assert engine.state() == before


def test_a_drop_on_a_hidden_area_is_refused_with_the_reason_of_rock(tmp_path):
    map_data = copy.deepcopy(ROW_MAP)
    map_data["areas"]["end"]["fog"] = "hidden"
    engine = bare_engine(tmp_path, map_data=map_data, start="crypt")

    with pytest.raises(DropError, match="the party knows of no area there"):
        engine.act({"type": "drop", "at": centre(160)})


@pytest.mark.parametrize("at", [None, [1], ["a", 2], 5])
def test_a_drop_with_no_point_is_refused(tmp_path, at):
    engine = bare_engine(tmp_path)

    with pytest.raises(IllegalActionError, match="a drop needs a point"):
        engine.act({"type": "drop", "at": at})


def test_the_referee_cannot_drop_the_party_token(tmp_path):
    engine = bare_engine(tmp_path)

    with pytest.raises(ActorError):
        engine.act({"type": "drop", "at": centre(40)}, actor="referee")


def test_a_drop_inside_the_party_area_only_moves_the_token_with_no_card(tmp_path):
    engine = bare_engine(tmp_path)

    events = engine.act({"type": "drop", "at": [3, 26]})

    token = party_token(engine.state())
    assert events == []
    assert (token["area"], token["x"], token["y"]) == ("gate", 5, 25)


def test_with_snap_on_the_token_stands_in_the_middle_of_the_grid_space_under_the_drop_point(tmp_path):
    engine = bare_engine(tmp_path)

    engine.act({"type": "drop", "at": [127, 3]})

    token = party_token(engine.state())
    assert (token["area"], token["x"], token["y"]) == ("crypt", 125, 5)


def test_with_snap_off_the_token_stands_at_the_drop_point(tmp_path):
    map_data = {**copy.deepcopy(ROW_MAP), "grid": {"snap": False}}
    engine = bare_engine(tmp_path, map_data=map_data)

    engine.act({"type": "drop", "at": [127.5, 3.25]})

    token = party_token(engine.state())
    assert (token["x"], token["y"]) == (127.5, 3.25)


def test_a_drop_with_snap_false_puts_the_token_at_the_drop_point_on_a_map_that_snaps(tmp_path):
    engine = bare_engine(tmp_path)

    engine.act({"type": "drop", "at": [127.5, 3.25], "snap": False})

    token = party_token(engine.state())
    assert (token["x"], token["y"]) == (127.5, 3.25)


def test_a_drop_with_snap_true_snaps_the_token_on_a_map_that_does_not_snap(tmp_path):
    map_data = {**copy.deepcopy(ROW_MAP), "grid": {"snap": False}}
    engine = bare_engine(tmp_path, map_data=map_data)

    engine.act({"type": "drop", "at": [127.5, 3.25], "snap": True})

    token = party_token(engine.state())
    assert (token["x"], token["y"]) == (125, 5)


def test_a_drop_refuses_a_snap_that_is_not_true_or_false(tmp_path):
    engine = bare_engine(tmp_path)

    with pytest.raises(DropError, match="snap must be true or false"):
        engine.act({"type": "drop", "at": [127.5, 3.25], "snap": "no"})


def test_with_no_grid_the_token_stands_at_the_drop_point(tmp_path):
    map_data = {**copy.deepcopy(ROW_MAP), "grid": {"type": "none"}}
    engine = bare_engine(tmp_path, map_data=map_data)

    engine.act({"type": "drop", "at": [3.5, 26]})

    token = party_token(engine.state())
    assert (token["x"], token["y"]) == (3.5, 26)


def test_the_digest_gives_a_route_one_line_that_does_not_repeat_each_step(tmp_path):
    engine = ose_engine(tmp_path)

    engine.act({"type": "drop", "at": centre(120)})

    assert digest(read_history(engine.paths)).splitlines()[1:] == [
        "- The party goes from Gatehouse to Crypt by way of Long Hall, Well Room. Turn 1. Turn 2. Turn 3."
    ]


def test_the_raw_log_keeps_each_step_of_a_route(tmp_path):
    engine = bare_engine(tmp_path)

    engine.act({"type": "drop", "at": centre(120)})

    log = engine.paths.raw_log(1).read_text()
    assert "The party moves from Long Hall to Well Room." in log


def flextale_engine(tmp_path, dice=()):
    data = tmp_path / "data"
    write_tables(data)
    campaign = create_campaign(
        tmp_path / "campaign", ["ose", "flextale"], {**copy.deepcopy(ROW_MAP), "stocker": "flextale"}, "gate",
        [{"name": "Brannoc"}],
    )
    factories = {
        **NO_WANDERING_PLUGINS, "ose": lambda: OsePlugin(OSE_DATA_DIR, wandering=None), "flextale": lambda: FlextalePlugin(data),
    }
    return open_campaign(campaign, ScriptedDice(list(dice)), factories)


def test_a_route_into_visited_areas_counts_each_step_for_the_flextale_backtrack_trigger(tmp_path):
    engine = flextale_engine(tmp_path)
    engine.act({"type": "drop", "at": centre(120)})
    assert engine.state()["encounter"]["backtracks"] == 0

    engine.act({"type": "drop", "at": centre(0)})

    assert engine.state()["encounter"]["backtracks"] == 3


def test_the_engine_lists_what_a_drop_on_each_known_area_would_run_for_the_map_to_show(tmp_path):
    map_data = with_doors(**{"well-crypt": {"state": "closed"}})
    map_data["areas"]["cellar"] = {"name": "Cellar", "shape": [{"rect": [0, 40, 30, 30]}]}
    engine = bare_engine(tmp_path, map_data=map_data)

    assert engine.routes() == {
        "hall": {"areas": ["gate", "hall"], "connections": ["gate-hall"]},
        "well": {"areas": ["gate", "hall", "well"], "connections": ["gate-hall", "hall-well"]},
        "crypt": {"refused": "no open route leads to Crypt: the oak door is closed"},
        "end": {"refused": "no open route leads to Dead End: the oak door is closed"},
    }


def test_the_engine_lists_no_routes_during_combat(tmp_path):
    engine = bare_engine(tmp_path, combat={"round": 1})

    assert engine.routes() == {}


def test_a_drop_on_another_area_during_combat_is_refused(tmp_path):
    engine = bare_engine(tmp_path, combat={"round": 1})

    with pytest.raises(CombatMoveError):
        engine.act({"type": "drop", "at": centre(80)})


def test_a_route_stops_where_a_hidden_trap_on_an_open_door_springs(tmp_path):
    trap = {"state": "hidden", "text": "A needle in the latch."}
    engine = bare_engine(tmp_path, map_data=with_doors(**{"hall-well": {"state": "open", "trap": trap}}))

    events = engine.act({"type": "drop", "at": centre(120)})

    assert party_area(engine.state()) == "well"
    assert events[0]["stopped"]["reason"] == "a trap springs on the oak door"
    assert "trap_sprung" in [e["type"] for e in events]


def with_door_and_arch():
    """`ROW_MAP` with a closed door from Long Hall to Well Room listed before an open arch between the same areas."""
    map_data = copy.deepcopy(ROW_MAP)
    map_data["connections"][1:2] = [
        {"id": "hall-well-door", "a": "hall", "b": "well", "label": "oak door", "door": {"state": "closed"}},
        {"id": "hall-well-arch", "a": "hall", "b": "well", "label": "arch"},
    ]
    return map_data


def test_a_route_steps_through_the_connection_it_chose_when_two_join_the_same_areas(tmp_path):
    engine = bare_engine(tmp_path, map_data=with_door_and_arch())

    events = engine.act({"type": "drop", "at": centre(120)})

    assert party_area(engine.state()) == "crypt"
    assert [e["connection"] for e in events if e["type"] == "moved"] == ["gate-hall", "hall-well-arch", "well-crypt"]


def test_a_drop_on_a_connected_area_takes_the_open_way_before_a_closed_door(tmp_path):
    engine = bare_engine(tmp_path, map_data=with_door_and_arch(), start="hall")
    assert engine.routes()["well"]["connections"] == ["hall-well-arch"]

    events = engine.act({"type": "drop", "at": centre(80)})

    assert [e["connection"] for e in events if e["type"] == "moved"] == ["hall-well-arch"]


def test_a_drop_on_the_passage_between_two_areas_steps_through_it(tmp_path):
    engine = bare_engine(tmp_path)

    engine.act({"type": "drop", "at": [35, 15]})

    assert party_area(engine.state()) == "hall"
