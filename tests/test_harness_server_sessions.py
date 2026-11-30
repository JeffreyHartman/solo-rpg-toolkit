"""Tests for the session and context messages of `harness.server.create_app`, with `ScriptedReferee`."""
import asyncio

import pytest

pytest.importorskip("fastapi")

from fastapi.testclient import TestClient  # noqa: E402
from harness_fixtures import make_campaign, open_engine  # noqa: E402

from solo_roll.harness.campaign import CampaignPaths  # noqa: E402
from solo_roll.harness.referee import Call, Fail, Say, ScriptedReferee  # noqa: E402
from solo_roll.harness.server import create_app  # noqa: E402

NOTE = "Sessions/Session 001 - The Gate.md"


def referee_client(tmp_path, *turns):
    campaign = make_campaign(tmp_path)
    engine = open_engine(campaign)
    referee = ScriptedReferee(engine, CampaignPaths(campaign), turns=list(turns))
    return TestClient(create_app(engine, referee=referee)), referee, engine


def receive_until(ws, kind):
    messages = []
    while True:
        messages.append(ws.receive_json())
        if messages[-1]["type"] == kind:
            return messages


def receive_turn(ws):
    """The messages up to the end of the Referee turn."""
    messages = []
    while True:
        messages.append(ws.receive_json())
        if messages[-1] == {"type": "turn", "running": False}:
            return messages


def test_a_context_reading_follows_each_turn_with_what_the_referee_got(tmp_path):
    client, referee, _ = referee_client(tmp_path, [Say("Dust.")])
    referee.context_tokens = 4200
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "say", "text": "I look around."})
        context = receive_until(ws, "context")[-1]

    assert (context["tokens"], context["over"]) == (4200, False)
    assert context["budget"] == 60000
    assert [p["label"] for p in context["parts"]] == ["Session opening", "State snapshot", "Player input"]


def test_a_reading_over_the_budget_warns_and_play_goes_on(tmp_path):
    client, referee, _ = referee_client(tmp_path, [Say("One.")], [Say("Two.")])
    referee.context_tokens = 90000
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "say", "text": "first"})
        warned = receive_until(ws, "context")[-1]
        ws.send_json({"type": "say", "text": "second"})
        messages = receive_until(ws, "context")

    assert warned["over"] is True
    assert "Two." in [m["event"].get("text") for m in messages if m["type"] == "referee"]
    assert len(referee.turns_seen) == 2


def test_a_new_connection_gets_the_latest_context_reading(tmp_path):
    client, referee, _ = referee_client(tmp_path, [Say("Dust.")])
    referee.context_tokens = 4200
    with client.websocket_connect("/ws") as ws:
        assert ws.receive_json()["context"] is None
        ws.send_json({"type": "say", "text": "I look around."})
        receive_until(ws, "context")
    with client.websocket_connect("/ws") as late:
        hello = late.receive_json()

    assert hello["context"]["tokens"] == 4200


def test_model_and_effort_changes_reach_the_next_turn_in_the_same_conversation(tmp_path):
    client, referee, engine = referee_client(tmp_path, [Say("One.")], [Say("Two.")])
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "say", "text": "first"})
        ws.send_json({"type": "set_setting", "section": "referee", "key": "model", "value": "opus"})
        ws.send_json({"type": "set_setting", "section": "referee", "key": "effort", "value": "high"})
        ws.send_json({"type": "say", "text": "second"})
        messages = receive_until(ws, "context")
        messages += receive_until(ws, "context")

    first, second = referee.turns_seen
    assert (first.model, first.effort) == ("sonnet", "low")
    assert (second.model, second.effort) == ("opus", "high")
    assert first.conversation == second.conversation
    settings = [m for m in messages if m["type"] == "settings"][-1]["settings"]
    assert settings["referee"]["model"] == "opus"
    assert engine.settings()["referee"]["effort"] == "high"


def test_a_bad_referee_setting_returns_an_error_and_changes_nothing(tmp_path):
    client, referee, _ = referee_client(tmp_path)
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "set_setting", "section": "referee", "key": "model", "value": "gpt"})
        error = ws.receive_json()

    assert error["type"] == "error"
    assert referee.model == "sonnet"


def test_compact_runs_a_manual_compact_and_sends_the_new_reading(tmp_path):
    client, referee, _ = referee_client(tmp_path)
    referee.context_tokens = 1100
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "compact"})
        context = receive_until(ws, "context")[-1]

    assert referee.compacts == 1
    assert context["tokens"] == 1100


def test_new_session_starts_the_next_session_and_a_new_conversation(tmp_path):
    client, referee, engine = referee_client(tmp_path, [Say("You stand at the gate.")], [Say("Session two.")])
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "act", "command": {"type": "move", "to": "hall"}})
        receive_turn(ws)
        ws.send_json({"type": "new_session"})
        messages = receive_until(ws, "session")
        ws.send_json({"type": "say", "text": "Where am I?"})
        receive_until(ws, "context")

    assert (messages[-1]["session"], messages[-1]["note"]) == (2, None)
    assert [e["type"] for e in messages[0]["events"]] == ["session_ended"]
    assert engine.state()["session"] == 2
    opening = referee.turns_seen[-1]
    assert opening.conversation == referee.turns_seen[0].conversation + 1
    assert "Session 2 starts" in opening.prompt and '"area": "hall"' in opening.prompt


def test_end_session_has_the_referee_write_the_clean_note_then_starts_the_next_session(tmp_path):
    write_note = Call("Write", {"file_path": NOTE, "content": "---\ntype: session\nsession: 1\n---\n# The Gate\n"})
    client, referee, engine = referee_client(tmp_path, [Say("The hall.")], [Say("Writing it up."), write_note])
    paths = engine.paths
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "act", "command": {"type": "move", "to": "hall"}})
        receive_turn(ws)
        ws.send_json({"type": "end_session"})
        messages = receive_until(ws, "session")

    request = referee.turns_seen[-1].player_input
    assert "Sessions/Raw/Session 001.md" in request and "Sessions/Session 001 - " in request
    assert "NPCs/" in request and "Locations/" in request
    assert (paths.vault / NOTE).parent == paths.raw_log(1).parent.parent
    assert (messages[-1]["session"], messages[-1]["note"]) == (2, NOTE)
    assert engine.state()["session"] == 2


def test_end_session_without_a_note_keeps_the_session_open(tmp_path):
    client, referee, engine = referee_client(tmp_path, [Say("The hall.")], [Say("I forgot.")])
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "act", "command": {"type": "move", "to": "hall"}})
        receive_turn(ws)
        ws.send_json({"type": "end_session"})
        error = receive_until(ws, "error")[-1]

    assert "session note" in error["message"]
    assert engine.state()["session"] == 1
    assert referee.turns_seen[-1].conversation == referee.turns_seen[0].conversation


def test_end_session_before_any_play_returns_an_error(tmp_path):
    client, referee, _ = referee_client(tmp_path)
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "end_session"})
        error = receive_until(ws, "error")[-1]

    assert "no play" in error["message"]
    assert referee.turns_seen == []


def test_session_controls_with_no_referee_return_an_error(tmp_path):
    client = TestClient(create_app(open_engine(make_campaign(tmp_path))))
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "compact"})
        error = ws.receive_json()

    assert error["type"] == "error"


def test_a_budget_change_sends_the_reading_against_the_new_budget(tmp_path):
    client, referee, _ = referee_client(tmp_path, [Say("Dust.")])
    referee.context_tokens = 4200
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "say", "text": "I look around."})
        receive_until(ws, "context")
        ws.send_json({"type": "set_setting", "section": "referee", "key": "budget", "value": 4000})
        context = receive_until(ws, "context")[-1]

    assert (context["tokens"], context["budget"], context["over"]) == (4200, 4000, True)


def test_the_raw_log_holds_the_player_text_and_the_narration_so_a_chat_only_session_can_end(tmp_path):
    write_note = Call("Write", {"file_path": NOTE, "content": "---\ntype: session\nsession: 1\n---\n# The Gate\n"})
    client, referee, engine = referee_client(
        tmp_path,
        [Say("Checking."), Call("mcp__engine__state"), Say("Dust "), Say("swirls.\n\nA crow calls.")],
        [Say("Writing it up."), write_note, Say("Wrote the note.")],
    )
    raw_log = engine.paths.raw_log(1)
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "say", "text": "I look around."})
        receive_until(ws, "context")
        logged = raw_log.read_text()
        ws.send_json({"type": "end_session"})
        messages = receive_until(ws, "session")

    assert "- Player: I look around.\n" in logged
    assert "- Referee: Dust swirls.\n\n  A crow calls.\n" in logged
    assert "Checking." not in logged
    assert "Wrote the note." not in raw_log.read_text()
    assert (messages[-1]["session"], messages[-1]["note"]) == (2, NOTE)


def test_the_referee_end_session_tool_runs_the_end_session_flow(tmp_path):
    write_note = Call("Write", {"file_path": NOTE, "content": "---\ntype: session\nsession: 1\n---\n# The Gate\n"})
    client, referee, engine = referee_client(
        tmp_path,
        [Call("mcp__engine__end_session"), Say("We stop here.")],
        [write_note, Call("mcp__engine__end_session"), Say("Wrote it.")],
    )
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "say", "text": "Let's stop for tonight."})
        messages = receive_until(ws, "session")

    first = [m["event"] for m in messages if m["type"] == "referee" and m["event"]["type"] == "tool_result"][0]
    assert first["ok"] is True
    assert "Sessions/Raw/Session 001.md" in referee.turns_seen[1].player_input
    assert len(referee.turns_seen) == 2
    assert (messages[-1]["session"], messages[-1]["note"]) == (2, NOTE)
    assert engine.state()["session"] == 2


def test_the_end_session_tool_refuses_a_session_with_no_play(tmp_path):
    campaign = make_campaign(tmp_path)
    engine = open_engine(campaign)
    referee = ScriptedReferee(engine, CampaignPaths(campaign), turns=[[Call("mcp__engine__end_session")]])

    async def collect():
        return [e async for e in referee.turn("Done.")]

    [result] = [e for e in asyncio.run(collect()) if e["type"] == "tool_result"]

    assert result["ok"] is False and "no play" in result["error"]
    assert engine.state()["session"] == 1


def test_start_session_ends_a_conversation_left_over_from_a_closed_session(tmp_path):
    client, referee, _ = referee_client(tmp_path, [Say("A recap.")], [Say("You stand at the gate.")])

    async def leftover_turn():
        return [event async for event in referee.turn("Tell the story so far.")]

    asyncio.run(leftover_turn())
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "start_session"})
        receive_until(ws, "history")
        ws.send_json({"type": "say", "text": "I knock."})
        receive_until(ws, "context")

    leftover, first = referee.turns_seen
    assert first.conversation == leftover.conversation + 1
    assert "<session>" in first.prompt


QUIET_MOVES = [
    "- The party moves from Long Hall to Gatehouse. Turn 2.",
    "- The party moves from Gatehouse to Long Hall. Turn 3.",
]


def closed_session_1(tmp_path, *turns, note=False):
    """A campaign whose session 1 ended with two quiet moves the Referee did not see, and a Referee for session 2."""
    client, referee, engine = referee_client(tmp_path, *turns)
    engine.act({"type": "move", "to": "hall"})
    engine.move_cursor()
    engine.act({"type": "move", "to": "gate"})
    engine.act({"type": "move", "to": "hall"})
    if note:
        (engine.paths.vault / NOTE).write_text("---\ntype: session\nsession: 1\n---\n# The Gate\n")
    engine.new_session()
    return client, referee, engine


def test_start_a_new_session_shows_the_session_card_then_a_recap_with_the_current_model(tmp_path):
    client, referee, _ = closed_session_1(tmp_path, [Say("Last time, you reached the hall.")])
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "set_setting", "section": "referee", "key": "model", "value": "opus"})
        receive_until(ws, "settings")
        ws.send_json({"type": "start_session"})
        history = receive_until(ws, "history")[-1]
        messages = receive_turn(ws)

    card = history["entries"][-1]["events"][0]
    assert (card["type"], card["session"], card["area"]) == ("session_started", 2, "Long Hall")
    texts = [m["event"]["text"] for m in messages if m["type"] == "referee" and m["event"]["type"] == "text"]
    assert texts == ["Last time, you reached the hall."]
    [recap] = referee.turns_seen
    assert recap.model == "opus"
    assert "3 to 6 sentences" in recap.player_input


def test_the_recap_reads_the_previous_session_note(tmp_path):
    client, referee, _ = closed_session_1(tmp_path, note=True)
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "start_session"})
        receive_turn(ws)

    assert NOTE in referee.turns_seen[0].player_input
    assert "Sessions/Raw/" not in referee.turns_seen[0].player_input


def test_the_recap_reads_the_raw_log_when_the_previous_session_has_no_note(tmp_path):
    client, referee, _ = closed_session_1(tmp_path)
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "start_session"})
        receive_turn(ws)

    assert "Sessions/Raw/Session 001.md" in referee.turns_seen[0].player_input


def test_after_a_recap_and_no_play_the_session_stays_closed(tmp_path):
    client, referee, engine = closed_session_1(tmp_path, [Say("Last time, you reached the hall.")])
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "start_session"})
        receive_turn(ws)
    with client.websocket_connect("/ws") as ws:
        screen = ws.receive_json()["campaign"]

    assert not engine.paths.raw_log(2).exists()
    assert "Last time" not in engine.paths.chat_history.read_text()
    assert [o["label"] for o in screen["offers"]] == ["Start a new session", "Start without recap"]


def test_unseen_events_from_the_previous_session_reach_the_referee_after_the_recap(tmp_path):
    client, referee, _ = closed_session_1(tmp_path, [Say("Last time...")], [Say("You listen.")])
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "start_session"})
        receive_turn(ws)
        ws.send_json({"type": "say", "text": "I listen at the door."})
        receive_turn(ws)

    recap, first = referee.turns_seen
    assert recap.digest is None
    assert first.conversation == recap.conversation
    assert first.digest.splitlines()[1:] == QUIET_MOVES


def test_start_without_recap_shows_the_session_card_and_starts_no_referee_turn(tmp_path):
    client, referee, engine = closed_session_1(tmp_path)
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "start_without_recap"})
        history = receive_until(ws, "history")[-1]
        ws.send_json({"type": "say", "text": "I listen at the door."})
        receive_turn(ws)

    assert history["entries"][-1]["events"][0]["type"] == "session_started"
    [first] = referee.turns_seen
    assert first.player_input == "I listen at the door."
    assert "<session>" in first.prompt
    assert first.digest.splitlines()[1:] == QUIET_MOVES


NOTE_2 = "Sessions/Session 002 - The Well.md"
CLOSE = {"label": "Close without write-up", "message": "close_without_writeup"}


def write_note(path, session):
    return Call("Write", {"file_path": path, "content": f"---\ntype: session\nsession: {session}\n---\n# Notes\n"})


@pytest.mark.parametrize("write_up", [[Fail("You have hit your plan limit.")], [Say("I forgot.")]])
def test_a_failed_write_up_shows_the_error_with_close_without_write_up(tmp_path, write_up):
    client, referee, engine = referee_client(tmp_path, [Say("The hall.")], write_up)
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "act", "command": {"type": "move", "to": "hall"}})
        receive_turn(ws)
        ws.send_json({"type": "end_session"})
        error = receive_until(ws, "error")[-1]

    assert error["offer"] == CLOSE
    assert engine.state()["session"] == 1


def test_close_without_write_up_closes_the_session_and_records_the_owed_write_up(tmp_path):
    client, referee, engine = referee_client(tmp_path, [Say("The hall.")], [Fail("You have hit your plan limit.")])
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "act", "command": {"type": "move", "to": "hall"}})
        receive_turn(ws)
        ws.send_json({"type": "end_session"})
        receive_until(ws, "error")
        ws.send_json({"type": "close_without_writeup"})
        messages = receive_until(ws, "session")

    session = messages[-1]
    assert (session["session"], session["note"]) == (2, None)
    assert [o["message"] for o in session["campaign"]["offers"]] == ["start_session", "start_without_recap"]
    [ended] = [m for m in messages if m["type"] == "events"]
    assert [e["type"] for e in ended["events"]] == ["session_ended"]
    assert engine.state()["session"] == 2
    assert engine.owed_writeups() == [1]


def test_close_without_write_up_with_no_play_returns_an_error(tmp_path):
    client, referee, engine = referee_client(tmp_path)
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "close_without_writeup"})
        error = receive_until(ws, "error")[-1]

    assert "no play" in error["message"]
    assert engine.owed_writeups() == []


def owing(tmp_path, *turns, sessions=1):
    """A campaign whose first `sessions` sessions closed without a write-up, and a Referee for the next start."""
    client, referee, engine = referee_client(tmp_path, *turns)
    for _ in range(sessions):
        engine.act({"type": "move", "to": "hall" if engine.state()["session"] % 2 else "gate"})
        engine.close_without_writeup()
    return client, referee, engine


def test_the_next_start_runs_the_owed_write_up_before_the_session_card_and_the_recap(tmp_path):
    client, referee, engine = owing(
        tmp_path, [Say("Writing session 1."), write_note(NOTE, 1)], [Say("Last time, you reached the hall.")]
    )
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "start_session"})
        before = receive_until(ws, "history")
        messages = receive_turn(ws)

    write_up, recap = referee.turns_seen
    assert "Sessions/Raw/Session 001.md" in write_up.player_input
    assert write_up.digest is None
    assert "Writing session 1." in [m["event"].get("text") for m in before if m["type"] == "referee"]
    assert before[-1]["entries"][-1]["events"][0]["type"] == "session_started"
    assert NOTE in recap.player_input
    assert recap.conversation == write_up.conversation + 1
    assert "Last time, you reached the hall." in [m["event"].get("text") for m in messages if m["type"] == "referee"]
    assert engine.owed_writeups() == []


def test_start_without_recap_runs_the_owed_write_up_too(tmp_path):
    client, referee, engine = owing(tmp_path, [write_note(NOTE, 1)])
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "start_without_recap"})
        receive_until(ws, "history")

    [write_up] = referee.turns_seen
    assert "Sessions/Raw/Session 001.md" in write_up.player_input
    assert engine.owed_writeups() == []


def test_two_owed_write_ups_run_oldest_first(tmp_path):
    client, referee, engine = owing(tmp_path, [write_note(NOTE, 1)], [write_note(NOTE_2, 2)], sessions=2)
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "start_session"})
        receive_until(ws, "history")
        receive_turn(ws)

    first, second, recap = referee.turns_seen
    assert "Sessions/Raw/Session 001.md" in first.player_input
    assert "Sessions/Raw/Session 002.md" in second.player_input
    assert NOTE_2 in recap.player_input
    assert engine.owed_writeups() == []


def test_an_owed_write_up_that_fails_again_stays_owed_and_the_recap_reads_its_raw_log(tmp_path):
    client, referee, engine = owing(tmp_path, [Fail("You have hit your plan limit.")], [Say("Last time...")])
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "start_session"})
        receive_until(ws, "history")
        messages = receive_turn(ws)

    write_up, recap = referee.turns_seen
    assert "Sessions/Raw/Session 001.md" in recap.player_input
    assert engine.owed_writeups() == [1]
    notices = [m["event"]["text"] for m in messages if m["type"] == "referee" and m["event"]["type"] == "notice"]
    assert any("session 1" in n and "stays owed" in n for n in notices)


def test_a_failed_owed_write_up_leaves_the_newer_ones_owed_and_the_recap_reads_each_raw_log(tmp_path):
    client, referee, engine = owing(tmp_path, [Say("I forgot.")], [Say("Last time...")], sessions=2)
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "start_session"})
        receive_until(ws, "history")
        receive_turn(ws)

    write_up, recap = referee.turns_seen
    assert "Sessions/Raw/Session 001.md" in write_up.player_input
    assert "Sessions/Raw/Session 001.md" in recap.player_input
    assert "Sessions/Raw/Session 002.md" in recap.player_input
    assert engine.owed_writeups() == [1, 2]
