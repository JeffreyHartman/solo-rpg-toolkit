"""Tests for links, `{"type": "move", "link": link id}`, through `Engine.act` (ADR 0006)."""
import asyncio
import json

import pytest
from harness_fixtures import HAND_MADE_MAP

from solo_roll.harness.campaign import CampaignPaths, create_campaign, load_json, write_json
from solo_roll.harness.engine import open_campaign
from solo_roll.harness.errors import CombatMoveError, DoorLockedError, NoConnectionError
from solo_roll.harness.mapstate import active_map_id, fog, party_area
from solo_roll.harness.plugins.ose import OsePlugin
from solo_roll.harness.playerview import player_state
from solo_roll.harness.referee import Call, ScriptedReferee
from solo_roll.rng import ScriptedDice

LEVEL_1 = {
    **HAND_MADE_MAP,
    "links": [{"id": "stairs-down", "area": "crypt", "label": "stairs down", "target": {"map": "level-2", "area": "landing"}}],
}
LEVEL_2 = {
    "name": "Lower Vaults",
    "areas": {
        "landing": {"name": "Landing", "shape": [{"rect": [0, 0, 30, 30]}]},
        "vault": {"name": "Vault", "shape": [{"rect": [50, 0, 30, 30]}]},
    },
    "connections": [{"id": "landing-vault", "a": "landing", "b": "vault"}],
    "links": [{"id": "stairs-up", "area": "landing", "label": "stairs up", "target": {"map": "level-1", "area": "crypt"}}],
}


class BareRuleset:
    name = "bare"
    kind = "ruleset"

    def register(self, registry):
        pass


def two_level_engine(tmp_path, plugin=BareRuleset, dice=None, **state_changes):
    """An engine for a campaign on `LEVEL_1` and a hidden `LEVEL_2`, with the party in the crypt of level 1."""
    campaign = create_campaign(
        tmp_path / "two", plugins=[plugin.name], map_data=LEVEL_1, start="crypt",
        party=[{"name": "Brannoc"}], extra_maps={"level-2": LEVEL_2},
    )
    paths = CampaignPaths(campaign)
    write_json(paths.state, {**load_json(paths.state), **state_changes})
    return open_campaign(campaign, dice or ScriptedDice([]), {plugin.name: plugin})


def test_the_party_takes_a_link_down_to_the_target_area_of_another_map(tmp_path):
    engine = two_level_engine(tmp_path)

    engine.act({"type": "move", "link": "stairs-down"})

    state = engine.state()
    assert active_map_id(state) == "level-2"
    assert party_area(state) == "landing"
    assert fog(state, "landing") == "explored"
    assert state["maps"]["level-2"]["fog"] == "known"


def test_the_first_entry_to_a_target_area_emits_a_wake_and_a_second_entry_does_not(tmp_path):
    engine = two_level_engine(tmp_path)

    first = engine.act({"type": "move", "link": "stairs-down"})
    engine.act({"type": "move", "link": "stairs-up"})
    second = engine.act({"type": "move", "link": "stairs-down"})

    assert [e["type"] for e in first] == ["area_revealed", "wake", "moved"]
    assert second == [{
        "type": "moved", "map": "level-2", "from_map": "level-1", "from": "crypt", "to": "landing",
        "link": "stairs-down", "text": "The party takes the stairs down from Crypt to Landing, on Lower Vaults.",
    }]


def test_the_party_takes_the_return_link_and_finds_the_first_map_as_it_left_it(tmp_path):
    engine = two_level_engine(tmp_path)
    engine.act({"type": "move", "to": "hall"})
    engine.act({"type": "move", "to": "crypt"})
    left = engine.state()["maps"]["level-1"]

    engine.act({"type": "move", "link": "stairs-down"})
    engine.act({"type": "move", "to": "vault"})
    engine.act({"type": "move", "to": "landing"})
    engine.act({"type": "move", "link": "stairs-up"})

    state = engine.state()
    assert active_map_id(state) == "level-1"
    assert state["maps"]["level-1"] == left
    assert state["maps"]["level-2"]["tokens"] == []


def test_a_link_with_no_target_changes_no_map_and_emits_a_wake(tmp_path):
    engine = two_level_engine(tmp_path)
    state = engine.state()
    state["maps"]["level-1"]["links"][0]["target"] = None
    write_json(engine.paths.state, state)
    engine = open_campaign(engine.paths.root, ScriptedDice([]), {"bare": BareRuleset})

    events = engine.act({"type": "move", "link": "stairs-down"})

    assert [e["type"] for e in events] == ["wake"]
    assert "stairs-down" in events[0]["reason"]
    after = engine.state()
    assert active_map_id(after) == "level-1"
    assert party_area(after) == "crypt"
    assert after["maps"] == state["maps"]


def test_the_engine_refuses_a_link_during_combat_and_changes_nothing(tmp_path):
    engine = two_level_engine(tmp_path, combat={"round": 1})
    before = engine.state()

    with pytest.raises(CombatMoveError):
        engine.act({"type": "move", "link": "stairs-down"})

    assert engine.state() == before


@pytest.mark.parametrize("link", ["stairs-up", "nowhere", None])
def test_a_link_that_is_not_in_the_party_area_is_refused(tmp_path, link):
    engine = two_level_engine(tmp_path)

    with pytest.raises(NoConnectionError, match="crypt"):
        engine.act({"type": "move", "link": link})


def test_the_engine_offers_one_available_action_for_each_link_in_the_party_area(tmp_path):
    engine = two_level_engine(tmp_path)

    actions = [a for a in engine.available_actions() if a["command"].get("link")]

    assert actions == [{
        "id": "link:stairs-down", "label": "Take the stairs down",
        "command": {"type": "move", "link": "stairs-down"},
    }]


def ose_two_level_engine(tmp_path, rolls, level_2_facts):
    """An OSE engine on `LEVEL_1`, with no facts, and `LEVEL_2` with `level_2_facts`. The wandering table is `ose/w`."""
    table = {"name": "ose/w", "description": "d", "dice": "d6", "source": "test", "entries": ["bats"] * 6}
    path = tmp_path / "data" / "tables" / "ose" / "w.json"
    path.parent.mkdir(parents=True)
    path.write_text(json.dumps(table))
    campaign = create_campaign(
        tmp_path / "ose", plugins=["ose"], map_data=LEVEL_1, start="crypt", party=[{"name": "Brannoc"}],
        extra_maps={"level-2": {**LEVEL_2, "facts": level_2_facts}},
    )
    factories = {"ose": lambda: OsePlugin(tmp_path / "data", wandering={"table": "ose/w", "interval": 2})}
    return open_campaign(campaign, ScriptedDice(rolls), factories)


def wandering_cards(events):
    return [e for e in events if e.get("procedure") == "wandering_check"]


def test_the_next_wandering_check_uses_the_facts_of_the_new_map(tmp_path):
    engine = ose_two_level_engine(tmp_path, [7], {"dungeon_level": 2, "wandering_interval": 1, "wandering_die": 8})

    events = engine.act({"type": "move", "link": "stairs-down"})

    [card] = wandering_cards(events)
    assert (card["dice"], card["rolls"], card["outcome"]) == ("d8", [7], "none")
    assert "level 2" in card["target"]["source"]


def test_the_wandering_check_on_a_map_with_no_facts_uses_the_declared_defaults(tmp_path):
    engine = ose_two_level_engine(tmp_path, [4], {})
    engine.act({"type": "move", "to": "hall"})

    events = engine.act({"type": "move", "to": "crypt"})

    [card] = wandering_cards(events)
    assert (card["dice"], card["rolls"]) == ("d6", [4])
    assert "level 1" in card["target"]["source"]


def test_the_turn_clock_and_the_light_continue_across_the_change_of_map(tmp_path):
    engine = ose_two_level_engine(tmp_path, [4], {"wandering_table": None})
    engine.act({"type": "move", "to": "hall"})
    engine.act({"type": "move", "to": "crypt"})

    engine.act({"type": "move", "link": "stairs-down"})
    engine.act({"type": "move", "to": "vault"})

    assert engine.state()["dungeon"]["turn"] == 4
    assert engine.state()["light"][0]["remaining"] == {"value": 2, "max": 6}


def test_a_scripted_referee_takes_the_staircase_down_and_back(tmp_path):
    engine = ose_two_level_engine(tmp_path, [7, 4], {"dungeon_level": 2, "wandering_interval": 1, "wandering_die": 8})
    level_1 = engine.state()["maps"]["level-1"]
    referee = ScriptedReferee(engine, engine.paths, turns=[[
        Call("mcp__engine__move", {"link": "stairs-down"}),
        Call("mcp__engine__move", {"link": "stairs-up"}),
    ]])

    async def collect():
        return [event async for event in referee.turn("Take the stairs.")]

    down, up = [e for e in asyncio.run(collect()) if e["type"] == "tool_result"]

    assert down["ok"], down.get("error")
    assert (down["output"]["map"], down["output"]["area"]) == ("level-2", "landing")
    [card] = wandering_cards(down["events"])
    assert (card["dice"], card["rolls"]) == ("d8", [7])
    assert (up["output"]["map"], up["output"]["area"]) == ("level-1", "crypt")
    [card] = wandering_cards(up["events"])
    assert (card["dice"], card["rolls"]) == ("d6", [4])
    after = engine.state()["maps"]["level-1"]
    assert {k: a["fog"] for k, a in after["areas"].items()} == {k: a["fog"] for k, a in level_1["areas"].items()}
    assert after["tokens"] == level_1["tokens"]


def test_the_state_tool_lists_the_declared_map_facts_with_their_defaults(tmp_path):
    engine = ose_two_level_engine(tmp_path, [], {})
    referee = ScriptedReferee(engine, engine.paths, turns=[[Call("mcp__engine__state", {})]])

    async def collect():
        return [event async for event in referee.turn("Look.")]

    [result] = [e for e in asyncio.run(collect()) if e["type"] == "tool_result"]

    facts = {f["key"]: f for f in result["output"]["map_facts"]}
    assert facts["dungeon_level"]["default"] == 1
    assert facts["wandering_table"] == {
        "key": "wandering_table", "default": "ose/w", "plugin": "ose",
        "description": "The wandering monster table, or null for no wandering checks.",
    }


def door_engine(tmp_path, door):
    """`two_level_engine` with `door` on the link down."""
    engine = two_level_engine(tmp_path)
    state = engine.state()
    state["maps"]["level-1"]["links"][0]["door"] = door
    write_json(engine.paths.state, state)
    return open_campaign(engine.paths.root, ScriptedDice([]), {"bare": BareRuleset})


def test_a_closed_door_on_a_link_opens_before_the_party_takes_it(tmp_path):
    engine = door_engine(tmp_path, {"state": "closed"})

    events = engine.act({"type": "move", "link": "stairs-down"})

    assert events[0] == {"type": "door_opened", "map": "level-1", "link": "stairs-down",
                         "text": "The party opens the stairs down."}
    assert active_map_id(engine.state()) == "level-2"
    assert engine.state()["maps"]["level-1"]["links"][0]["door"]["state"] == "open"


def test_a_locked_door_on_a_link_holds_the_party_and_then_refuses_the_link(tmp_path):
    engine = door_engine(tmp_path, {"state": "locked"})

    held = engine.act({"type": "move", "link": "stairs-down"})

    assert [e["type"] for e in held] == ["door_locked"]
    assert active_map_id(engine.state()) == "level-1"
    with pytest.raises(DoorLockedError):
        engine.act({"type": "move", "link": "stairs-down"})
    assert [a["id"] for a in engine.available_actions() if a.get("link")] == []


def test_the_party_closes_the_open_door_of_a_link_with_a_door_action(tmp_path):
    engine = door_engine(tmp_path, {"state": "open"})
    [close] = [a for a in engine.available_actions() if a["command"]["type"] == "door"]

    engine.act(close["command"])

    assert close["id"] == "door:link:stairs-down:close"
    assert close["link"] == "stairs-down"
    assert engine.state()["maps"]["level-1"]["links"][0]["door"]["state"] == "closed"


def test_the_player_sees_a_locked_link_door_as_closed(tmp_path):
    engine = door_engine(tmp_path, {"state": "locked"})

    [link] = player_state(engine.state())["maps"]["level-1"]["links"]

    assert link["door"] == {"state": "closed"}


def test_a_link_with_a_hidden_secret_door_is_not_shown_offered_or_taken(tmp_path):
    engine = door_engine(tmp_path, {"state": "closed", "secret": "hidden"})

    assert player_state(engine.state())["maps"]["level-1"]["links"] == []
    assert [a for a in engine.available_actions() if a.get("link") or a["id"].startswith("link:")] == []
    with pytest.raises(NoConnectionError, match="^no link 'stairs-down' in 'crypt'$"):
        engine.act({"type": "move", "link": "stairs-down"})


def test_a_search_finds_the_secret_door_and_the_trap_of_a_link_in_the_party_area(tmp_path):
    from solo_roll.harness.mapstate import search_doors

    door = {"state": "closed", "secret": "hidden", "trap": {"state": "hidden", "text": "Loose steps."}}
    state = door_engine(tmp_path, door).state()

    events = search_doors(state)

    assert [(e["type"], e["link"]) for e in events] == [("secret_door_found", "stairs-down"), ("trap_found", "stairs-down")]
    assert state["maps"]["level-1"]["links"][0]["door"] == {
        "state": "closed", "secret": "found", "trap": {"state": "found", "text": "Loose steps."},
    }


def test_taking_a_link_whose_door_has_a_hidden_trap_springs_it_with_a_wake(tmp_path):
    engine = door_engine(tmp_path, {"state": "open", "trap": {"state": "hidden", "text": "Loose steps."}})

    events = engine.act({"type": "move", "link": "stairs-down"})

    assert [e["type"] for e in events][:2] == ["trap_sprung", "wake"]
    assert active_map_id(engine.state()) == "level-2"
    assert engine.state()["maps"]["level-1"]["links"][0]["door"]["trap"]["state"] == "spent"
