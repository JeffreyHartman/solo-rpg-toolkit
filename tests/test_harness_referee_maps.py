"""Tests for the Referee tools `make_map` and `place_party`, run through the scripted Referee."""
import asyncio
import copy

from harness_fixtures import make_campaign, open_engine

from solo_roll.harness.campaign import CampaignPaths
from solo_roll.harness.referee import Call, ScriptedReferee

MAKE_MAP = "mcp__engine__make_map"
PLACE_PARTY = "mcp__engine__place_party"

SHIP = {
    "source": "referee",
    "map": "ship",
    "name": "The Gull's Wake",
    "reason": "The party books passage south.",
    "grid": {"type": "square", "size": 5, "distance": 5, "units": "ft"},
    "size": [120, 40],
    "ground": "sea",
    "areas": [
        {"id": "deck", "name": "Main deck", "terrain": "deck", "fog": "explored",
         "shape": [{"poly": [[10, 5], [90, 5], [110, 20], [90, 35], [10, 35]]}],
         "features": [{"label": "main mast", "at": [50, 20], "kind": "mast"}]},
        {"id": "hold", "name": "Hold", "terrain": "floor"},
        {"id": "cabin", "name": "Captain's cabin", "terrain": "floor", "shape": [{"rect": [0, 10, 10, 20]}]},
    ],
    "connections": [
        {"id": "hatch", "a": "deck", "b": "hold", "label": "hatch"},
        {"id": "cabin-door", "a": "deck", "b": "cabin"},
    ],
}


def run_turn(engine, campaign, *steps):
    referee = ScriptedReferee(engine, CampaignPaths(campaign), turns=[list(steps)])

    async def collect():
        return [event async for event in referee.turn("Go on.")]

    return [e for e in asyncio.run(collect()) if e["type"] == "tool_result"]


def test_a_scripted_referee_makes_a_hidden_map_and_learns_where_the_engine_laid_out_areas(tmp_path):
    campaign = make_campaign(tmp_path)
    engine = open_engine(campaign)

    [result] = run_turn(engine, campaign, Call(MAKE_MAP, SHIP))

    assert result["ok"], result.get("error")
    state = engine.state()
    assert state["maps"]["ship"]["fog"] == "hidden"
    assert state["maps"]["ship"]["areas"]["deck"]["features"][0]["kind"] == "mast"
    assert state["active_map"] == "level-1"
    assert result["output"]["map"] == "ship"
    assert result["output"]["laid_out"] == {"hold": state["maps"]["ship"]["areas"]["hold"]["shape"]}
    assert [e["type"] for e in result["events"]] == ["map_made"]


def test_the_referee_reads_every_structure_problem_in_a_refused_map(tmp_path):
    campaign = make_campaign(tmp_path)
    engine = open_engine(campaign)
    bad = copy.deepcopy(SHIP)
    bad["areas"].append({"id": "deck", "name": "Second deck"})
    bad["connections"].append({"id": "plank", "a": "deck", "b": "dock"})

    [result] = run_turn(engine, campaign, Call(MAKE_MAP, bad))

    assert not result["ok"]
    assert "area id 'deck'" in result["error"]
    assert "'dock'" in result["error"]
    assert "ship" not in engine.state()["maps"]


def test_a_scripted_referee_places_the_party_on_the_new_map_with_a_card(tmp_path):
    campaign = make_campaign(tmp_path)
    engine = open_engine(campaign)

    _, placed = run_turn(
        engine, campaign,
        Call(MAKE_MAP, SHIP),
        Call(PLACE_PARTY, {"map": "ship", "area": "deck", "reason": "The party boards at dawn."}),
    )

    assert placed["ok"], placed.get("error")
    assert placed["output"] == {"map": "ship", "area": "deck", "events": placed["events"]}
    [card] = placed["events"]
    assert card["type"] == "mechanics"
    assert card["reason"] == "The party boards at dawn."
    assert engine.state()["active_map"] == "ship"


def test_the_referee_cannot_use_either_map_tool_with_no_reason(tmp_path):
    campaign = make_campaign(tmp_path)
    engine = open_engine(campaign)

    made, placed = run_turn(
        engine, campaign,
        Call(MAKE_MAP, {**SHIP, "reason": ""}),
        Call(PLACE_PARTY, {"map": "level-1", "area": "hall", "reason": ""}),
    )

    assert not made["ok"] and "reason" in made["error"]
    assert not placed["ok"] and "reason" in placed["error"]
    assert engine.state()["maps"]["level-1"]["tokens"][0]["area"] == "gate"
