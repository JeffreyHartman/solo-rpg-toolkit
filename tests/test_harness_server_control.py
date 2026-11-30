"""Tests for the control seam on the WebSocket of `harness.server.create_app`: the actor, wakes, and busy turns."""
import asyncio
import threading

import pytest

pytest.importorskip("fastapi")

from fastapi.testclient import TestClient  # noqa: E402
from harness_fixtures import make_campaign, open_engine  # noqa: E402

from solo_roll.harness.campaign import CampaignPaths  # noqa: E402
from solo_roll.harness.mapstate import party_area  # noqa: E402
from solo_roll.harness.referee import Say, ScriptedReferee  # noqa: E402
from solo_roll.harness.server import create_app  # noqa: E402
from solo_roll.rng import ScriptedDice  # noqa: E402

TURN_ENDS = {"type": "turn", "running": False}


def referee_client(tmp_path, *turns, dice=None):
    campaign = make_campaign(tmp_path)
    engine = open_engine(campaign, dice)
    referee = ScriptedReferee(engine, CampaignPaths(campaign), turns=list(turns))
    return TestClient(create_app(engine, referee=referee)), referee


def receive_turn(ws):
    """The messages up to the end of the Referee turn."""
    messages = []
    while True:
        messages.append(ws.receive_json())
        if messages[-1] == TURN_ENDS:
            return messages


def test_a_move_into_an_unseen_area_starts_one_referee_turn_with_the_wake_reason(tmp_path):
    client, referee = referee_client(tmp_path, [Say("A long hall.")])
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "act", "command": {"type": "move", "to": "hall"}})
        messages = receive_turn(ws)

    assert [m["type"] for m in messages][:2] == ["events", "turn"]
    assert messages[1] == {"type": "turn", "running": True}
    assert len(referee.turns_seen) == 1
    assert "Long Hall, an area it has not explored" in referee.turns_seen[0].player_input


def test_a_quiet_move_shows_its_events_and_starts_no_referee_turn(tmp_path):
    client, referee = referee_client(tmp_path, [Say("A long hall.")])
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "act", "command": {"type": "move", "to": "hall"}})
        receive_turn(ws)
        ws.send_json({"type": "act", "command": {"type": "move", "to": "gate"}})
        quiet = ws.receive_json()
        ws.send_json({"type": "dance"})
        after = ws.receive_json()

    assert quiet["type"] == "events"
    assert [e["type"] for e in quiet["events"]] == ["moved", "turn"]
    assert after["type"] == "error"
    assert len(referee.turns_seen) == 1


@pytest.mark.parametrize("command", [
    {"type": "procedure", "name": "initiative", "actor": "referee"},
    {"type": "propose", "procedure": "search", "reason": "x", "actor": "referee"},
])
def test_a_client_cannot_set_the_actor(tmp_path, command):
    client, referee = referee_client(tmp_path)
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "act", "command": command, "actor": "referee"})
        error = ws.receive_json()

    assert error["type"] == "error"
    assert "only the referee" in error["message"]
    assert referee.turns_seen == []


def test_ask_the_referee_starts_a_turn_with_no_text(tmp_path):
    client, referee = referee_client(tmp_path, [Say("The torch gutters.")])
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "ask"})
        messages = receive_turn(ws)

    assert messages[0] == {"type": "turn", "running": True}
    assert "The torch gutters." in [m["event"].get("text") for m in messages if m["type"] == "referee"]
    assert len(referee.turns_seen) == 1


class HeldReferee:
    """A Referee whose turn waits until the test releases it."""

    def __init__(self):
        self.release = threading.Event()

    async def turn(self, player_input, digest=None):
        yield {"type": "text", "text": "Hm."}
        while not self.release.is_set():
            await asyncio.sleep(0.01)
        yield {"type": "done"}

    async def close(self):
        pass

    async def context_usage(self):
        return None

    def turn_context(self):
        return []


def test_the_server_refuses_a_direct_action_while_a_referee_turn_runs(tmp_path):
    engine = open_engine(make_campaign(tmp_path))
    referee = HeldReferee()
    client = TestClient(create_app(engine, referee=referee))
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "say", "text": "I wait."})
        assert [ws.receive_json()["type"] for _ in range(3)] == ["player", "turn", "referee"]
        ws.send_json({"type": "act", "command": {"type": "move", "to": "hall"}})
        refused = next(m for m in iter(ws.receive_json, None) if m["type"] == "error")
        referee.release.set()
        receive_turn(ws)
        ws.send_json({"type": "act", "command": {"type": "move", "to": "hall"}})
        moved = ws.receive_json()

    assert "Referee" in refused["message"]
    assert moved["type"] == "events"
    assert party_area(engine.state()) == "hall"


def test_the_snapshot_says_whether_a_referee_turn_runs(tmp_path):
    client, _ = referee_client(tmp_path)
    with client.websocket_connect("/ws") as ws:
        hello = ws.receive_json()

    assert hello["referee_turn"] is False


def test_opening_another_campaign_during_a_referee_turn_leaves_the_new_one_free(tmp_path):
    from harness_fixtures import BUILTIN_PLUGINS

    from solo_roll.harness.library import Library
    from solo_roll.rng import ScriptedDice

    held = []

    def hold(engine, paths):
        held.append(HeldReferee())
        return held[-1]

    library = Library(tmp_path / "campaigns", BUILTIN_PLUGINS, dice=lambda: ScriptedDice([]), referee_factory=hold)
    first, second = library.create("First", ruleset="ose", generators=[]), library.create("Second", ruleset="ose", generators=[])
    client = TestClient(create_app(None, library=library))
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "open_campaign", "id": first})
        ws.receive_json()
        ws.send_json({"type": "ask"})
        assert ws.receive_json() == {"type": "turn", "running": True}
        ws.send_json({"type": "open_campaign", "id": second})
        opened = next(m for m in iter(ws.receive_json, None) if m["type"] == "snapshot")
        ws.send_json({"type": "act", "command": {"type": "procedure", "name": "rest"}})
        rested = next(m for m in iter(ws.receive_json, None) if m["type"] in ("events", "error"))

    assert opened["referee_turn"] is False
    assert rested["type"] == "events"


def test_a_character_sheet_edit_starts_no_referee_turn(tmp_path):
    client, referee = referee_client(tmp_path, [Say("Noted.")])
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "act", "command": {"type": "set_field", "who": "Brannoc", "field": "description",
                                                 "value": "Tall."}})
        free = ws.receive_json()
        ws.send_json({"type": "act", "command": {"type": "set_field", "who": "Brannoc", "field": "ac", "value": 4}})
        correction = ws.receive_json()
        ws.send_json({"type": "dance"})
        after = ws.receive_json()

    assert [e["type"] for e in free["events"]] == ["field_edited"]
    assert [e["outcome_label"] for e in correction["events"]] == ["Player edit"]
    assert after["type"] == "error"
    assert referee.turns_seen == []


def test_the_snapshot_holds_the_procedure_menu_of_the_player(tmp_path):
    client, _ = referee_client(tmp_path)
    with client.websocket_connect("/ws") as ws:
        hello = ws.receive_json()

    names = [p["name"] for p in hello["procedures"]]
    assert "ability_check" in names and "initiative" not in names


def test_a_check_the_player_starts_shows_its_card_and_starts_no_referee_turn(tmp_path):
    client, referee = referee_client(tmp_path, [Say("Unused.")], dice=ScriptedDice([9]))
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "act", "command": {
            "type": "procedure", "name": "ability_check", "inputs": {"member": "Brannoc", "ability": "STR", "target": 12},
        }})
        card = ws.receive_json()
        ws.send_json({"type": "dance"})
        after = ws.receive_json()

    assert card["type"] == "events"
    assert [e["type"] for e in card["events"]] == ["mechanics"]
    assert after["type"] == "error"
    assert referee.turns_seen == []
