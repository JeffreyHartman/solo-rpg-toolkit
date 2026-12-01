"""Tests for the Referee tool `set_map`, run through the scripted Referee and `Engine.act`."""
import asyncio
import copy

from harness_fixtures import HAND_MADE_MAP

from solo_roll.harness.campaign import CampaignPaths, create_campaign
from solo_roll.harness.engine import open_campaign
from solo_roll.harness.referee import Call, ScriptedReferee
from solo_roll.rng import ScriptedDice

SET_MAP = "mcp__engine__set_map"

LEVEL_1 = {
    **copy.deepcopy(HAND_MADE_MAP),
    "links": [{"id": "stairs-down", "area": "crypt", "label": "stairs down", "target": None}],
}
LEVEL_2 = {
    "name": "Lower Vaults",
    "size": [100, 40],
    "areas": {
        "landing": {"name": "Landing", "shape": [{"rect": [0, 0, 30, 30]}]},
        "vault": {"name": "Vault", "shape": [{"rect": [50, 0, 30, 30]}]},
    },
    "connections": [{"id": "landing-vault", "a": "landing", "b": "vault"}],
}


class BareRuleset:
    name = "bare"
    kind = "ruleset"

    def register(self, registry):
        pass


def make_engine(tmp_path, plugin=BareRuleset, dice=(), start="gate"):
    """An engine on `LEVEL_1`, with the party in `start` and a hidden `LEVEL_2`."""
    campaign = create_campaign(
        tmp_path / "campaign", plugins=[plugin.name], map_data=LEVEL_1, start=start,
        party=[{"name": "Brannoc"}], extra_maps={"level-2": LEVEL_2},
    )
    return open_campaign(campaign, ScriptedDice(list(dice)), {plugin.name: plugin})


def run_turn(engine, *steps):
    referee = ScriptedReferee(engine, CampaignPaths(engine.paths.root), turns=[list(steps)])

    async def collect():
        return [event async for event in referee.turn("Go on.")]

    return [e for e in asyncio.run(collect()) if e["type"] == "tool_result"]


def map_of(engine, map_id="level-1"):
    return engine.state()["maps"][map_id]


def shown(events):
    return [e for e in events if not e.get("hidden")]


def test_a_scripted_referee_sets_the_fog_of_an_area_to_known_with_a_card_that_names_it(tmp_path):
    engine = make_engine(tmp_path)

    [result] = run_turn(engine, Call(SET_MAP, {"change": "fog", "area": "crypt", "fog": "known",
                                               "reason": "A rumor names the crypt."}))

    assert result["ok"], result.get("error")
    assert map_of(engine)["areas"]["crypt"]["fog"] == "known"
    [card] = shown(result["events"])
    assert "Crypt" in card["text"]
    assert card["reason"] == "A rumor names the crypt."


def test_the_engine_refuses_a_set_map_call_with_no_reason(tmp_path):
    engine = make_engine(tmp_path)

    [result] = run_turn(engine, Call(SET_MAP, {"change": "fog", "area": "crypt", "fog": "known", "reason": " "}))

    assert not result["ok"]
    assert "reason" in result["error"]
    assert map_of(engine)["areas"]["crypt"]["fog"] == "hidden"


def test_the_engine_refuses_to_hide_an_explored_area_and_allows_it_for_a_known_one(tmp_path):
    engine = make_engine(tmp_path)
    run_turn(engine, Call(SET_MAP, {"change": "fog", "area": "crypt", "fog": "known", "reason": "rumor"}))

    explored, known = run_turn(
        engine,
        Call(SET_MAP, {"change": "fog", "area": "gate", "fog": "hidden", "reason": "forget it"}),
        Call(SET_MAP, {"change": "fog", "area": "crypt", "fog": "hidden", "reason": "the rumor was false"}),
    )

    assert not explored["ok"] and "explored" in explored["error"]
    assert map_of(engine)["areas"]["gate"]["fog"] == "explored"
    assert known["ok"]
    assert map_of(engine)["areas"]["crypt"]["fog"] == "hidden"
    assert shown(known["events"]) == []


def test_a_map_that_becomes_known_shows_a_card_that_names_the_map(tmp_path):
    engine = make_engine(tmp_path)

    [result] = run_turn(engine, Call(SET_MAP, {"map": "level-2", "change": "fog", "fog": "known",
                                               "reason": "A map of the vaults turns up."}))

    assert map_of(engine, "level-2")["fog"] == "known"
    [card] = shown(result["events"])
    assert "Lower Vaults" in card["text"]


def test_an_area_of_a_hidden_map_that_becomes_known_shows_no_card(tmp_path):
    engine = make_engine(tmp_path)

    [result] = run_turn(engine, Call(SET_MAP, {"map": "level-2", "change": "fog", "area": "vault", "fog": "known",
                                               "reason": "The Referee notes the vault."}))

    assert map_of(engine, "level-2")["areas"]["vault"]["fog"] == "known"
    assert shown(result["events"]) == []


def test_an_area_set_to_explored_shows_no_card(tmp_path):
    engine = make_engine(tmp_path)

    [result] = run_turn(engine, Call(SET_MAP, {"change": "fog", "area": "crypt", "fog": "explored", "reason": "seen"}))

    assert map_of(engine)["areas"]["crypt"]["fog"] == "explored"
    assert shown(result["events"]) == []


def test_the_engine_refuses_a_fog_the_map_or_the_area_cannot_have(tmp_path):
    engine = make_engine(tmp_path)

    on_map, on_area = run_turn(
        engine,
        Call(SET_MAP, {"change": "fog", "fog": "explored", "reason": "x"}),
        Call(SET_MAP, {"change": "fog", "area": "crypt", "fog": "foggy", "reason": "x"}),
    )

    assert not on_map["ok"] and not on_area["ok"]


def test_the_engine_refuses_to_hide_the_map_the_party_is_on(tmp_path):
    engine = make_engine(tmp_path)

    [result] = run_turn(engine, Call(SET_MAP, {"change": "fog", "fog": "hidden", "reason": "x"}))

    assert not result["ok"] and "the party is on it" in result["error"]
    assert engine.state()["maps"][engine.state()["active_map"]]["fog"] == "known"


def test_a_scripted_referee_sets_a_map_fact_and_the_record_of_a_map_with_no_card(tmp_path):
    engine = make_engine(tmp_path)

    fact, record, cleared = run_turn(
        engine,
        Call(SET_MAP, {"change": "fact", "key": "dungeon_level", "value": 2, "reason": "deeper than thought"}),
        Call(SET_MAP, {"map": "level-2", "change": "record", "record": "Lower Vaults", "reason": "a place record"}),
        Call(SET_MAP, {"change": "record", "record": "Old Keep", "reason": "a place record"}),
    )

    assert fact["ok"] and record["ok"] and cleared["ok"]
    assert map_of(engine)["facts"]["dungeon_level"] == 2
    assert map_of(engine, "level-2")["record"] == "Lower Vaults"
    assert map_of(engine)["record"] == "Old Keep"
    assert all(shown(r["events"]) == [] for r in (fact, record, cleared))


def test_the_record_of_a_map_can_be_cleared_and_a_fact_needs_a_key(tmp_path):
    engine = make_engine(tmp_path)

    _, cleared, no_key = run_turn(
        engine,
        Call(SET_MAP, {"change": "record", "record": "Old Keep", "reason": "a place record"}),
        Call(SET_MAP, {"change": "record", "record": None, "reason": "the record is gone"}),
        Call(SET_MAP, {"change": "fact", "value": 2, "reason": "x"}),
    )

    assert cleared["ok"]
    assert map_of(engine)["record"] is None
    assert not no_key["ok"]


class StockingRuleset(BareRuleset):
    """A fake ruleset that registers itself as a stocker with no stocking triggers."""

    def register(self, registry):
        registry.add_stocker(self, {})


def test_a_scripted_referee_sets_a_registered_stocker_and_then_none(tmp_path):
    engine = make_engine(tmp_path, StockingRuleset)

    named, cleared = run_turn(
        engine,
        Call(SET_MAP, {"map": "level-2", "change": "stocker", "stocker": "bare", "reason": "a themed dungeon"}),
        Call(SET_MAP, {"change": "stocker", "stocker": None, "reason": "a quiet keep"}),
    )

    assert named["ok"] and cleared["ok"]
    assert map_of(engine, "level-2")["stocker"] == "bare"
    assert map_of(engine)["stocker"] is None
    assert shown(named["events"]) == []


def test_the_engine_refuses_a_stocker_that_is_not_registered(tmp_path):
    engine = make_engine(tmp_path)

    [result] = run_turn(engine, Call(SET_MAP, {"change": "stocker", "stocker": "bare", "reason": "x"}))

    assert not result["ok"]
    assert "stocker" in result["error"]
    assert map_of(engine).get("stocker") is None


def test_a_scripted_referee_adds_a_hidden_area_with_a_connection_and_the_party_can_walk_there(tmp_path):
    engine = make_engine(tmp_path, start="hall")

    [result] = run_turn(engine, Call(SET_MAP, {
        "change": "add_area", "reason": "A tunnel opens behind the hall.",
        "area": {"id": "tunnel", "name": "Tunnel", "terrain": "cavern", "shape": [{"rect": [130, 40, 20, 20]}]},
        "connections": [{"id": "hall-tunnel", "a": "hall", "b": "tunnel", "label": "crack"}],
    }))

    assert result["ok"], result.get("error")
    assert map_of(engine)["areas"]["tunnel"]["fog"] == "hidden"
    assert shown(result["events"]) == []
    assert "move:tunnel" in {a["id"] for a in engine.available_actions()}
    engine.act({"type": "move", "to": "tunnel"})
    assert map_of(engine)["areas"]["tunnel"]["fog"] == "explored"


def test_the_engine_lays_out_a_new_area_with_no_shape_on_a_map_with_a_size(tmp_path):
    engine = make_engine(tmp_path)

    [result] = run_turn(engine, Call(SET_MAP, {
        "map": "level-2", "change": "add_area", "reason": "a side room",
        "area": {"id": "cell", "name": "Cell"},
        "connections": [{"id": "vault-cell", "a": "vault", "b": "cell"}],
    }))

    assert result["ok"], result.get("error")
    assert map_of(engine, "level-2")["areas"]["cell"]["shape"]


def test_the_engine_refuses_a_new_area_that_breaks_the_structure_and_names_each_problem(tmp_path):
    engine = make_engine(tmp_path)

    [result] = run_turn(engine, Call(SET_MAP, {
        "change": "add_area", "reason": "x",
        "area": {"id": "hall", "name": "", "shape": [{"rect": [0, 0, 0, 5]}]},
        "connections": [{"id": "gate-hall", "a": "hall", "b": "moon"}],
    }))

    assert not result["ok"]
    for words in ("area id 'hall'", "needs a name", "bad shape", "'gate-hall' is used twice", "'moon'"):
        assert words in result["error"]
    assert map_of(engine)["areas"]["hall"]["name"] == "Long Hall"


def test_a_new_area_that_the_player_can_see_shows_a_card(tmp_path):
    engine = make_engine(tmp_path)

    [result] = run_turn(engine, Call(SET_MAP, {
        "change": "add_area", "reason": "The quake opens a chasm.",
        "area": {"id": "chasm", "name": "Chasm", "fog": "known", "shape": [{"rect": [0, 0, 30, 30]}]},
    }))

    [card] = shown(result["events"])
    assert "Chasm" in card["text"]


def test_a_link_with_no_target_gets_a_target_and_the_party_then_takes_it_to_the_new_map(tmp_path):
    engine = make_engine(tmp_path, start="crypt")
    woke = engine.act({"type": "move", "link": "stairs-down"})

    [result] = run_turn(engine, Call(SET_MAP, {"change": "link_target", "link": "stairs-down",
                                               "target": {"map": "level-2", "area": "landing"},
                                               "reason": "The stairs lead to the vaults."}))
    engine.act({"type": "move", "link": "stairs-down"})

    assert [e["type"] for e in woke] == ["wake"]
    assert result["ok"], result.get("error")
    assert shown(result["events"]) == []
    state = engine.state()
    assert (state["active_map"], state["maps"]["level-2"]["tokens"][0]["area"]) == ("level-2", "landing")


def test_the_engine_refuses_a_link_target_that_names_no_area_or_no_link(tmp_path):
    engine = make_engine(tmp_path)

    no_area, no_link = run_turn(
        engine,
        Call(SET_MAP, {"change": "link_target", "link": "stairs-down", "target": {"map": "level-2", "area": "moon"}, "reason": "x"}),
        Call(SET_MAP, {"change": "link_target", "link": "rope", "target": None, "reason": "x"}),
    )

    assert not no_area["ok"] and "'moon'" in no_area["error"]
    assert not no_link["ok"] and "'rope'" in no_link["error"]
    assert map_of(engine)["links"][0]["target"] is None


def test_a_scripted_referee_adds_a_link_and_a_return_link_and_the_party_takes_both(tmp_path):
    engine = make_engine(tmp_path)

    there, back = run_turn(
        engine,
        Call(SET_MAP, {"change": "add_link", "reason": "A trapdoor in the gatehouse.",
                       "link": {"id": "trapdoor", "area": "gate", "label": "trapdoor",
                                "target": {"map": "level-2", "area": "vault"}}}),
        Call(SET_MAP, {"map": "level-2", "change": "add_link", "reason": "The way back up.",
                       "link": {"id": "ladder", "area": "vault", "label": "ladder", "target": {"map": "level-1", "area": "gate"}}}),
    )
    engine.act({"type": "move", "link": "trapdoor"})
    engine.act({"type": "move", "link": "ladder"})

    assert there["ok"] and back["ok"], (there.get("error"), back.get("error"))
    assert engine.state()["active_map"] == "level-1"
    assert map_of(engine, "level-2")["areas"]["vault"]["fog"] == "explored"


def test_the_engine_refuses_a_new_link_that_breaks_the_structure(tmp_path):
    engine = make_engine(tmp_path)

    [result] = run_turn(engine, Call(SET_MAP, {"change": "add_link", "reason": "x", "link": {
        "id": "stairs-down", "area": "moon", "label": "", "target": {"map": "level-9", "area": "x"}}}))

    assert not result["ok"]
    for words in ("'stairs-down' is used twice", "needs a label", "'moon'", "'level-9'"):
        assert words in result["error"]
    assert len(map_of(engine)["links"]) == 1


def test_a_removed_link_is_gone_from_the_available_actions_and_from_the_map(tmp_path):
    engine = make_engine(tmp_path, start="crypt")
    assert "link:stairs-down" in {a["id"] for a in engine.available_actions()}

    [result] = run_turn(engine, Call(SET_MAP, {"change": "remove_link", "link": "stairs-down",
                                               "reason": "The stairs collapse."}))

    assert result["ok"], result.get("error")
    assert "link:stairs-down" not in {a["id"] for a in engine.available_actions()}
    assert map_of(engine)["links"] == []
    assert shown(result["events"]) == []


def test_a_door_change_in_the_area_of_the_party_shows_a_card(tmp_path):
    engine = make_engine(tmp_path)

    [result] = run_turn(engine, Call(SET_MAP, {"change": "door", "connection": "gate-hall", "door": {"state": "closed"},
                                               "reason": "The east door slams shut."}))

    assert result["ok"], result.get("error")
    assert map_of(engine)["connections"][0]["door"] == {"state": "closed"}
    [card] = shown(result["events"])
    assert "east arch" in card["text"]
    assert card["reason"] == "The east door slams shut."


def test_a_door_change_in_another_area_shows_no_card(tmp_path):
    engine = make_engine(tmp_path)

    [result] = run_turn(engine, Call(SET_MAP, {"change": "door", "connection": "hall-crypt", "door": {"state": "locked"},
                                               "reason": "The cult bars the crypt."}))

    assert result["ok"], result.get("error")
    assert map_of(engine)["connections"][1]["door"] == {"state": "locked"}
    assert shown(result["events"]) == []


def test_a_door_change_that_the_player_cannot_see_shows_no_card_in_the_area_of_the_party(tmp_path):
    engine = make_engine(tmp_path)
    run_turn(engine, Call(SET_MAP, {"change": "door", "connection": "gate-hall", "door": {"state": "closed"}, "reason": "x"}))

    trap, secret = run_turn(
        engine,
        Call(SET_MAP, {"change": "door", "connection": "gate-hall", "door": {"trap": {"state": "hidden", "text": "darts"}},
                       "reason": "A dart trap."}),
        Call(SET_MAP, {"map": "level-1", "change": "add_link", "reason": "x", "link": {
            "id": "panel", "area": "gate", "label": "panel", "target": None, "door": {"state": "closed", "secret": "hidden"}}}),
    )
    [locked] = run_turn(engine, Call(SET_MAP, {"change": "door", "link": "panel", "door": {"state": "locked"}, "reason": "x"}))
    [opened] = run_turn(engine, Call(SET_MAP, {"change": "door", "connection": "gate-hall", "door": {"state": "open"}, "reason": "x"}))

    assert map_of(engine)["connections"][0]["door"] == {"state": "open", "trap": {"state": "hidden", "text": "darts"}}
    assert shown(trap["events"]) == []
    assert secret["ok"], secret.get("error")
    assert shown(locked["events"]) == []
    [card] = shown(opened["events"])
    assert card["door"] == {"state": "open"}


def test_a_door_field_set_to_null_is_cleared_and_a_null_door_leaves_an_open_way(tmp_path):
    engine = make_engine(tmp_path)
    run_turn(engine, Call(SET_MAP, {"change": "door", "connection": "hall-crypt",
                                    "door": {"state": "closed", "secret": "hidden"}, "reason": "x"}))

    found, gone = run_turn(
        engine,
        Call(SET_MAP, {"change": "door", "connection": "hall-crypt", "door": {"secret": None}, "reason": "x"}),
        Call(SET_MAP, {"change": "door", "connection": "hall-crypt", "door": None, "reason": "The door rots away."}),
    )

    assert found["ok"] and gone["ok"]
    assert found["events"][0]["door"] == {"state": "closed"}
    assert "door" not in map_of(engine)["connections"][1]


def test_the_engine_refuses_a_door_with_no_state_or_a_bad_trap_or_no_carrier(tmp_path):
    engine = make_engine(tmp_path)

    no_state, bad_trap, no_carrier = run_turn(
        engine,
        Call(SET_MAP, {"change": "door", "connection": "gate-hall", "door": {"secret": "hidden"}, "reason": "x"}),
        Call(SET_MAP, {"change": "door", "connection": "gate-hall", "door": {"state": "open", "trap": {"state": "armed"}}, "reason": "x"}),
        Call(SET_MAP, {"change": "door", "connection": "moon-gate", "door": {"state": "open"}, "reason": "x"}),
    )

    assert not no_state["ok"] and "state" in no_state["error"]
    assert not bad_trap["ok"] and "trap" in bad_trap["error"]
    assert not no_carrier["ok"] and "'moon-gate'" in no_carrier["error"]
    assert "door" not in map_of(engine)["connections"][0]


class StuckDoorRuleset(BareRuleset):
    """A fake ruleset whose closed-door procedure rolls a d6 and opens the door on a 1 or 2."""

    def register(self, registry):
        def force(state, attempt, ctx):
            roll = ctx.dice.roll(1, 6)
            return roll <= 2, [{"type": "forced", "roll": roll, "text": f"Rolled {roll}."}]

        registry.add_door_procedure(self, "closed", "force", force, label="Force the door")


def test_a_link_with_a_closed_door_runs_the_door_procedure_before_the_party_takes_it(tmp_path):
    engine = make_engine(tmp_path, StuckDoorRuleset, dice=[5, 1], start="crypt")
    run_turn(
        engine,
        Call(SET_MAP, {"change": "link_target", "link": "stairs-down", "target": {"map": "level-2", "area": "landing"}, "reason": "x"}),
        Call(SET_MAP, {"change": "door", "link": "stairs-down", "door": {"state": "closed"}, "reason": "An iron grate."}),
    )

    held = engine.act({"type": "move", "link": "stairs-down"})
    assert [e["type"] for e in held] == ["forced", "door_held"]
    assert engine.state()["active_map"] == "level-1"

    passed = engine.act({"type": "move", "link": "stairs-down"})
    assert [e["type"] for e in passed][:2] == ["forced", "door_opened"]
    assert engine.state()["active_map"] == "level-2"


def scenery_engine(tmp_path):
    """An engine on `LEVEL_1` with a chasm, an area with no connection that touches the hall, and the party in the gate."""
    map_data = copy.deepcopy(LEVEL_1)
    map_data["areas"]["chasm"] = {"name": "Chasm", "shape": [{"rect": [120, 40, 20, 30]}]}
    campaign = create_campaign(tmp_path / "campaign", plugins=["bare"], map_data=map_data, start="gate",
                               party=[{"name": "Brannoc"}], extra_maps={"level-2": LEVEL_2})
    return open_campaign(campaign, ScriptedDice([]), {"bare": BareRuleset})


def test_a_step_that_makes_scenery_known_shows_a_card_that_names_it(tmp_path):
    engine = scenery_engine(tmp_path)

    events = engine.act({"type": "move", "to": "hall"})

    assert map_of(engine)["areas"]["chasm"]["fog"] == "known"
    [card] = [e for e in events if e["type"] == "area_known"]
    assert card["area"] == "chasm"
    assert "Chasm" in card["text"]


def test_an_area_that_set_map_explores_makes_its_scenery_known_with_a_card(tmp_path):
    engine = scenery_engine(tmp_path)

    [result] = run_turn(engine, Call(SET_MAP, {"change": "fog", "area": "hall", "fog": "explored", "reason": "seen"}))

    assert map_of(engine)["areas"]["chasm"]["fog"] == "known"
    [card] = shown(result["events"])
    assert (card["type"], card["area"]) == ("area_known", "chasm")
