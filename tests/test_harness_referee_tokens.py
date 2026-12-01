"""Tests for the Referee tool `token`, run through the scripted Referee."""
import asyncio

from harness_fixtures import make_campaign, open_engine

from solo_roll.harness.campaign import CampaignPaths
from solo_roll.harness.referee import Call, ScriptedReferee
from solo_roll.rng import ScriptedDice

TOKEN = "mcp__engine__token"
PLACE = {"change": "place", "kind": "monster", "ref": "goblin", "label": "3 goblins", "area": "hall",
         "reason": "Goblins guard the hall."}


def run_turn(engine, campaign, *steps):
    referee = ScriptedReferee(engine, CampaignPaths(campaign), turns=[list(steps)])

    async def collect():
        return [event async for event in referee.turn("Go on.")]

    return [e for e in asyncio.run(collect()) if e["type"] == "tool_result"]


def monsters(engine):
    return [t for t in engine.state()["maps"]["level-1"]["tokens"] if t["kind"] != "party"]


def test_a_scripted_referee_places_moves_and_removes_a_token(tmp_path):
    campaign = make_campaign(tmp_path)
    engine = open_engine(campaign)

    [placed] = run_turn(engine, campaign, Call(TOKEN, PLACE))
    token_id = placed["output"]["token"]["id"]
    [moved] = run_turn(engine, campaign, Call(TOKEN, {"change": "move", "id": token_id, "area": "crypt", "reason": "r"}))
    after_move = monsters(engine)
    [removed] = run_turn(engine, campaign, Call(TOKEN, {"change": "remove", "id": token_id, "reason": "r"}))

    assert placed["ok"] and moved["ok"] and removed["ok"]
    assert [t["area"] for t in after_move] == ["crypt"]
    assert monsters(engine) == []


def test_the_engine_refuses_each_token_call_with_no_reason(tmp_path):
    campaign = make_campaign(tmp_path)
    engine = open_engine(campaign)
    [placed] = run_turn(engine, campaign, Call(TOKEN, PLACE))
    token_id = placed["output"]["token"]["id"]

    results = run_turn(
        engine, campaign,
        Call(TOKEN, {**PLACE, "reason": ""}),
        Call(TOKEN, {"change": "move", "id": token_id, "area": "crypt"}),
        Call(TOKEN, {"change": "remove", "id": token_id, "reason": " "}),
    )

    assert [r["ok"] for r in results] == [False, False, False]
    assert all("reason" in r["error"] for r in results)
    assert [t["area"] for t in monsters(engine)] == ["hall"]


def test_a_token_that_leaves_the_area_of_the_party_is_shown_with_its_new_area(tmp_path):
    campaign = make_campaign(tmp_path)
    engine = open_engine(campaign)
    [placed] = run_turn(engine, campaign, Call(TOKEN, {**PLACE, "area": "gate"}))

    [moved] = run_turn(engine, campaign, Call(TOKEN, {"change": "move", "id": placed["output"]["token"]["id"],
                                                      "area": "hall", "reason": "r"}))

    assert moved["output"]["shown"] is True
    assert moved["output"]["token"]["area"] == "hall"


def test_the_referee_starts_a_fight_against_a_token_it_placed(tmp_path):
    campaign = make_campaign(tmp_path)
    engine = open_engine(campaign, ScriptedDice([4, 3, 2, 5, 2]))
    engine.act({"type": "move", "to": "hall"})
    [placed] = run_turn(engine, campaign, Call(TOKEN, PLACE))

    [fight] = run_turn(engine, campaign, Call("mcp__engine__start_fight", {
        "tokens": [placed["output"]["token"]["id"]], "reason": "The goblins charge."}))

    assert fight["ok"]
    assert [r["name"] for r in fight["output"]["combat"]["rows"]] == ["goblin"] * 3
