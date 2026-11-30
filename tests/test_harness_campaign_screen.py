"""Tests for the campaign screen and the chat history of `harness.server.create_app`."""
import pytest

pytest.importorskip("fastapi")

from fastapi.testclient import TestClient  # noqa: E402
from harness_fixtures import make_campaign, open_engine  # noqa: E402

from solo_roll.harness.campaign import CampaignPaths  # noqa: E402
from solo_roll.harness.history import record_history  # noqa: E402
from solo_roll.harness.referee import Say, ScriptedReferee  # noqa: E402
from solo_roll.harness.server import create_app  # noqa: E402


def offers(campaign_dir):
    client = TestClient(create_app(open_engine(campaign_dir)))
    with client.websocket_connect("/ws") as ws:
        screen = ws.receive_json()["campaign"]
    return screen, [o["label"] for o in screen["offers"]]


def test_session_1_with_no_raw_log_offers_only_start_the_campaign(tmp_path):
    screen, labels = offers(make_campaign(tmp_path))

    assert labels == ["Start the campaign"]
    assert (screen["session"], screen["open"]) == (1, False)


def test_a_session_with_a_raw_log_offers_only_resume(tmp_path):
    campaign = make_campaign(tmp_path)
    open_engine(campaign).act({"type": "move", "to": "hall"})

    screen, labels = offers(campaign)

    assert labels == ["Resume session 1"]
    assert screen["offers"][0]["message"] == "resume_session"
    assert screen["open"] is True


def test_a_later_session_with_no_raw_log_offers_start_a_new_session(tmp_path):
    campaign = make_campaign(tmp_path)
    engine = open_engine(campaign)
    engine.act({"type": "move", "to": "hall"})
    engine.new_session()

    screen, labels = offers(campaign)

    assert labels == ["Start a new session", "Start without recap"]
    assert [o["message"] for o in screen["offers"]] == ["start_session", "start_without_recap"]
    assert screen["sessions"] == [{"number": 1, "note": None, "open": False}]


def receive_until(ws, kind):
    messages = []
    while True:
        messages.append(ws.receive_json())
        if messages[-1]["type"] == kind:
            return messages


def play_a_little(campaign_dir):
    engine = open_engine(campaign_dir)
    referee = ScriptedReferee(engine, CampaignPaths(campaign_dir), turns=[[Say("The hall is cold.")], [Say("Dust.")]])
    client = TestClient(create_app(engine, referee=referee))
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "act", "command": {"type": "move", "to": "hall"}})
        receive_until(ws, "context")
        ws.send_json({"type": "say", "text": "I look around."})
        receive_until(ws, "context")
    return engine


def chat_after_restart(campaign_dir, message):
    client = TestClient(create_app(open_engine(campaign_dir)))
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": message})
        return ws.receive_json()


def test_after_a_server_restart_a_resume_shows_the_same_chat_in_play_order(tmp_path):
    campaign = make_campaign(tmp_path)
    play_a_little(campaign)

    history = chat_after_restart(campaign, "resume_session")

    assert history["type"] == "history"
    entries = history["entries"]
    assert [e["type"] for e in entries] == ["events", "narration", "player", "narration"]
    assert "Long Hall" in entries[0]["events"][0]["text"]
    assert [e.get("text") for e in entries[1:]] == ["The hall is cold.", "I look around.", "Dust."]
    assert {e["session"] for e in entries} == {1}


def test_a_new_session_shows_the_cards_of_earlier_sessions_first(tmp_path):
    campaign = make_campaign(tmp_path)
    play_a_little(campaign).new_session()

    entries = chat_after_restart(campaign, "start_session")["entries"]

    assert [e["events"][0]["type"] for e in entries[-2:]] == ["session_ended", "session_started"]
    assert entries[0]["session"] == 1 and entries[0]["type"] == "events"


def test_resume_with_no_open_session_returns_an_error(tmp_path):
    reply = chat_after_restart(make_campaign(tmp_path), "resume_session")

    assert reply["type"] == "error"


def test_start_with_an_open_session_returns_an_error(tmp_path):
    campaign = make_campaign(tmp_path)
    play_a_little(campaign)

    reply = chat_after_restart(campaign, "start_session")

    assert reply["type"] == "error" and "Resume session 1" in reply["message"]


def test_the_history_leaves_out_hidden_events(tmp_path):
    campaign = make_campaign(tmp_path)
    engine = open_engine(campaign)
    engine.log_note("The player cannot see this note.")
    record_history(engine.paths, 1, [{"type": "events", "events": [{"type": "trap", "hidden": True, "text": "secret"}]}])

    entries = chat_after_restart(campaign, "resume_session")["entries"]

    assert [e["events"][0]["type"] for e in entries] == ["ooc_note"]
