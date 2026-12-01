"""Tests that `harness.server.create_app` sends the browser no secret of a Referee turn, with `ScriptedReferee`."""
import json

import pytest

pytest.importorskip("fastapi")

from fastapi.testclient import TestClient  # noqa: E402
from harness_fixtures import make_campaign, open_engine, turn_ends  # noqa: E402

from solo_roll.harness.campaign import CampaignPaths  # noqa: E402
from solo_roll.harness.referee import Call, Say, ScriptedReferee  # noqa: E402
from solo_roll.harness.registry import REFEREE  # noqa: E402
from solo_roll.harness.server import create_app  # noqa: E402

CRYPT_MAP = {
    "source": "referee",
    "map": "undercroft",
    "name": "The Drowned Undercroft",
    "reason": "Below the crypt.",
    "size": [40, 20],
    "areas": [
        {"id": "stair", "name": "Weeping Stair", "shape": [{"rect": [0, 0, 20, 20]}]},
        {"id": "vault", "name": "Bone Vault", "shape": [{"rect": [20, 0, 20, 20]}]},
    ],
    "connections": [{"id": "slab", "a": "stair", "b": "vault", "door": {"state": "closed", "secret": "hidden"}}],
}
SECRETS = ("undercroft", "Drowned", "Weeping", "Bone Vault")


def play(campaign, *turns, text="Go on.", before=None):
    engine = open_engine(campaign)
    if before is not None:
        before(engine)
    referee = ScriptedReferee(engine, CampaignPaths(campaign), turns=list(turns))
    with TestClient(create_app(engine, referee=referee)).websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "say", "text": text})
        messages = []
        while not messages or not turn_ends(messages[-1]):
            messages.append(ws.receive_json())
    return messages


def leaked(messages):
    sent = json.dumps(messages)
    return [s for s in SECRETS if s in sent]


def test_the_referee_stream_names_no_part_of_a_hidden_map_made_in_a_turn(tmp_path):
    messages = play(make_campaign(tmp_path), [Call("mcp__engine__make_map", CRYPT_MAP), Say("Silence.")])

    stream = [m for m in messages if m["type"] in ("referee", "events")]
    assert leaked(stream) == []
    [start] = [m["event"] for m in stream if m["type"] == "referee" and m["event"]["type"] == "tool_start"]
    assert "input" not in start


def test_the_context_drawer_gets_the_player_view_of_the_state_and_the_digest_and_no_tool_output(tmp_path):
    def make_hidden_map(engine):
        engine.act({"type": "make_map", **CRYPT_MAP}, actor=REFEREE)
        engine.act({"type": "move", "to": "hall"})

    messages = play(make_campaign(tmp_path), [Call("mcp__engine__state", {}), Say("Silence.")], before=make_hidden_map)

    [context] = [m for m in messages if m["type"] == "context"]
    assert leaked(context) == []
    parts = {p["label"]: p for p in context["parts"]}
    assert "Long Hall" in parts["Digest"]["text"]
    assert "Gatehouse" in parts["State snapshot"]["text"]
    assert parts["Checking the state"]["chars"] > len(parts["Checking the state"]["text"])


def test_a_refused_engine_tool_reaches_the_browser_with_a_fixed_line_and_the_referee_gets_the_error(tmp_path):
    no_size = {k: v for k, v in CRYPT_MAP.items() if k != "size"}
    engine = open_engine(make_campaign(tmp_path))
    referee = ScriptedReferee(engine, CampaignPaths(engine.paths.root), turns=[[Call("mcp__engine__make_map", no_size)]])
    with TestClient(create_app(engine, referee=referee)).websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "say", "text": "Go on."})
        messages = []
        while not messages or not turn_ends(messages[-1]):
            messages.append(ws.receive_json())

    [result] = [m["event"] for m in messages if m["type"] == "referee" and m["event"]["type"] == "tool_result"]
    assert result["ok"] is False and result["error"] == "The engine refused this call."
    assert leaked(messages) == []
    assert "undercroft" in referee.turn_context()[-1]["text"]
