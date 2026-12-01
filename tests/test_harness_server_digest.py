"""Tests for the digest in Referee turns through `harness.server.create_app`, with `ScriptedReferee`."""
import pytest

pytest.importorskip("fastapi")

from fastapi.testclient import TestClient  # noqa: E402
from harness_fixtures import make_campaign, open_engine, turn_ends  # noqa: E402

from solo_roll.harness.campaign import CampaignPaths  # noqa: E402
from solo_roll.harness.referee import Call, Fail, Say, ScriptedReferee  # noqa: E402
from solo_roll.harness.server import create_app  # noqa: E402

NOTE = "Sessions/Session 001 - The Gate.md"
QUIET_LINES = [
    "- The party moves from Long Hall to Gatehouse. Turn 2.",
    "- The party moves from Gatehouse to Long Hall. Turn 3.",
]


def referee_client(campaign, *turns):
    engine = open_engine(campaign)
    referee = ScriptedReferee(engine, CampaignPaths(campaign), turns=list(turns))
    return TestClient(create_app(engine, referee=referee)), referee


def receive_until(ws, done):
    messages = []
    while True:
        messages.append(ws.receive_json())
        if done(messages[-1]):
            return messages


def receive_turn(ws):
    return receive_until(ws, turn_ends)


def play_two_quiet_moves(ws):
    """Wake the Referee with a move into the hall, then make two quiet moves."""
    ws.send_json({"type": "act", "command": {"type": "move", "to": "hall"}})
    receive_turn(ws)
    for area in ("gate", "hall"):
        ws.send_json({"type": "act", "command": {"type": "move", "to": area}})
        ws.receive_json()


def test_after_two_quiet_direct_actions_the_next_turn_gets_one_digest_line_for_each_before_the_input(tmp_path):
    client, referee = referee_client(make_campaign(tmp_path))
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        play_two_quiet_moves(ws)
        ws.send_json({"type": "say", "text": "I listen at the door."})
        receive_turn(ws)

    waking, asked = referee.turns_seen
    assert waking.digest is None
    assert asked.digest.splitlines()[1:] == QUIET_LINES
    assert asked.prompt.index(QUIET_LINES[0]) < asked.prompt.index("I listen at the door.")
    assert asked.prompt.index("<state>") < asked.prompt.index(QUIET_LINES[0])


def test_a_second_turn_with_no_new_events_gets_no_digest(tmp_path):
    client, referee = referee_client(make_campaign(tmp_path))
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        play_two_quiet_moves(ws)
        for text in ("Hello?", "Anyone?"):
            ws.send_json({"type": "say", "text": text})
            receive_turn(ws)

    assert referee.turns_seen[-1].digest is None
    assert "<digest>" not in referee.turns_seen[-1].prompt


def test_the_events_of_the_referees_own_tool_calls_are_not_in_the_next_digest(tmp_path):
    rest = Call("mcp__engine__edit", {"who": "Brannoc", "change": "add_item", "value": "rope", "reason": "found it"})
    client, referee = referee_client(make_campaign(tmp_path), [rest, Say("Rope.")], [Say("Quiet.")])
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        for text in ("I search.", "I wait."):
            ws.send_json({"type": "say", "text": text})
            receive_turn(ws)

    assert referee.turns_seen[-1].digest is None


def test_the_waking_actions_own_events_are_in_its_input_and_not_in_its_digest(tmp_path):
    client, referee = referee_client(make_campaign(tmp_path))
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        play_two_quiet_moves(ws)
        ws.send_json({"type": "act", "command": {"type": "move", "to": "crypt"}})
        receive_turn(ws)

    woken = referee.turns_seen[-1]
    assert woken.digest.splitlines()[1:] == QUIET_LINES
    assert "Crypt" in woken.player_input and "Crypt" not in woken.digest


def test_the_context_drawer_gets_the_digest_as_its_own_part_before_the_player_input(tmp_path):
    client, referee = referee_client(make_campaign(tmp_path))
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        play_two_quiet_moves(ws)
        ws.send_json({"type": "say", "text": "I listen."})
        context = receive_until(ws, lambda m: m["type"] == "context")[-1]
        receive_turn(ws)

    labels = [p["label"] for p in context["parts"]]
    assert labels.index("Digest") == labels.index("Player input") - 1
    assert QUIET_LINES[1] in context["parts"][labels.index("Digest")]["text"]


def test_events_unseen_at_end_session_reach_the_first_turn_of_the_next_session(tmp_path):
    write_note = Call("Write", {"file_path": NOTE, "content": "---\ntype: session\nsession: 1\n---\nThe gate."})
    client, referee = referee_client(make_campaign(tmp_path), [Say("A hall.")], [write_note, Say("Written.")])
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        play_two_quiet_moves(ws)
        ws.send_json({"type": "end_session"})
        receive_until(ws, lambda m: m["type"] == "session")
        ws.send_json({"type": "say", "text": "We set out again."})
        receive_turn(ws)

    write_up, first = referee.turns_seen[1:]
    assert write_up.digest is None
    assert first.digest.splitlines()[1:] == QUIET_LINES


def test_events_unseen_before_a_restart_reach_the_first_turn_after_it(tmp_path):
    campaign = make_campaign(tmp_path)
    client, _ = referee_client(campaign)
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        play_two_quiet_moves(ws)

    client, referee = referee_client(campaign)
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "say", "text": "Back again."})
        receive_turn(ws)

    assert referee.turns_seen[0].digest.splitlines()[1:] == QUIET_LINES


def test_a_failed_turn_leaves_its_digest_for_the_next_turn(tmp_path):
    client, referee = referee_client(make_campaign(tmp_path), [Say("A hall.")], [Fail("lost the CLI")], [Say("Quiet.")])
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        play_two_quiet_moves(ws)
        for text in ("I listen.", "I listen again."):
            ws.send_json({"type": "say", "text": text})
            receive_turn(ws)

    failed, retried = referee.turns_seen[1:]
    assert failed.digest.splitlines()[1:] == QUIET_LINES
    assert retried.digest.splitlines()[1:] == QUIET_LINES
