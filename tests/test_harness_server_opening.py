"""Tests for the opening turn of a campaign over the WebSocket of `harness.server.create_app`, with `ScriptedReferee`."""
import pytest

pytest.importorskip("fastapi")

from fastapi.testclient import TestClient  # noqa: E402
from harness_fixtures import NO_WANDERING_PLUGINS, turn_ends  # noqa: E402

from solo_roll.harness.campaign import CampaignPaths, create_campaign  # noqa: E402
from solo_roll.harness.engine import open_campaign  # noqa: E402
from solo_roll.harness.history import read_history  # noqa: E402
from solo_roll.harness.library import Library  # noqa: E402
from solo_roll.harness.referee import Call, Fail, Say, ScriptedReferee  # noqa: E402
from solo_roll.harness.registry import Registry  # noqa: E402
from solo_roll.harness.server import create_app  # noqa: E402
from solo_roll.rng import ScriptedDice  # noqa: E402


def pit(request):
    """A fake level: two rooms, and with `down` a link with no target in the far one."""
    links = [{"id": "stairs-down", "area": "room-2", "label": "stairs down", "target": None}] if request.params["down"] else []
    return {
        "map": {
            "name": "The Pit",
            "size": [60, 30],
            "areas": {
                "room-1": {"name": "Room 1", "shape": [{"rect": [0, 0, 20, 20]}]},
                "room-2": {"name": "Room 2", "shape": [{"rect": [40, 0, 20, 20]}]},
            },
            "connections": [{"id": "hall", "a": "room-1", "b": "room-2"}],
            "links": links,
        },
        "entrance": "room-1",
    }


class Digger:
    name = "digger"
    kind = "generator"

    def register(self, registry: Registry) -> None:
        registry.add_make_procedure(self, "pit", pit, label="Dig a pit", params={
            "down": {"type": "boolean", "label": "Stairs down", "default": False},
        })


LEVEL_1 = Call("mcp__engine__make_map", {
    "source": "generator", "plugin": "digger", "procedure": "pit", "map": "level-1",
    "params": {"down": True}, "reason": "The dungeon under the hill.",
})
APPROACH = Call("mcp__engine__make_map", {
    "source": "referee", "map": "approach", "name": "The Hill Road", "reason": "The way to the dungeon.",
    "size": [100, 40],
    "areas": [
        {"id": "road", "name": "Road", "shape": [{"rect": [0, 0, 40, 30]}]},
        {"id": "mouth", "name": "Dungeon mouth", "fog": "known", "shape": [{"rect": [60, 0, 40, 30]}]},
    ],
    "connections": [{"id": "path", "a": "road", "b": "mouth", "label": "muddy path"}],
    "links": [{"id": "into-pit", "area": "mouth", "label": "Collapsed stair into the hill",
               "target": {"map": "level-1", "area": "room-1"}}],
})
RETURN = Call("mcp__engine__set_map", {
    "map": "level-1", "change": "add_link", "reason": "The way back up.",
    "link": {"id": "up", "area": "room-1", "label": "stair up", "target": {"map": "approach", "area": "mouth"}},
})
PLACE = Call("mcp__engine__place_party", {"map": "approach", "area": "road", "reason": "The party arrives."})
OPENING = [LEVEL_1, APPROACH, RETURN, PLACE, Say("Rain falls on the hill road.")]


def unplaced(tmp_path, *turns, party=({"name": "Brannoc"},)):
    """A new campaign with no map and a scripted Referee, on the server, with the dice of one fighter."""
    root = create_campaign(tmp_path / "campaign", ["ose", "digger"], None, None, party=list(party), premise="Ring the bell")
    engine = open_campaign(root, ScriptedDice([4] * 19), {**NO_WANDERING_PLUGINS, "digger": Digger})
    referee = ScriptedReferee(engine, CampaignPaths(root), turns=list(turns))
    return TestClient(create_app(engine, referee=referee)), referee, engine


def receive_until(ws, kind):
    messages = []
    while True:
        messages.append(ws.receive_json())
        if messages[-1]["type"] == kind:
            return messages


def receive_turn(ws):
    messages = []
    while True:
        messages.append(ws.receive_json())
        if turn_ends(messages[-1]):
            return messages


def start(ws):
    ws.receive_json()
    ws.send_json({"type": "start_session"})
    history = receive_until(ws, "history")[-1]
    return history, receive_turn(ws)


def test_start_the_campaign_runs_the_opening_turn_that_puts_the_party_on_the_approach_map(tmp_path):
    client, referee, engine = unplaced(tmp_path, OPENING)
    with client.websocket_connect("/ws") as ws:
        history, messages = start(ws)

    card = history["entries"][-1]["events"][0]
    assert (card["type"], card["map"], card["area"]) == ("session_started", None, None)
    state = engine.state()
    assert state["active_map"] == "approach"
    assert state["maps"]["level-1"]["fog"] == "hidden"
    assert {link["id"]: link["target"] for link in state["maps"]["level-1"]["links"]} == {
        "stairs-down": None, "up": {"map": "approach", "area": "mouth"},
    }
    [opening] = referee.turns_seen
    assert "_Campaign.md" in opening.player_input
    assert "digger/pit" in opening.player_input and "`down`" in opening.player_input
    shown = [m for m in messages if m["type"] == "events"][-1]["state"]
    assert list(shown["maps"]) == ["approach"]
    assert [link["label"] for link in shown["maps"]["approach"]["links"]] == ["Collapsed stair into the hill"]
    raw = engine.paths.raw_log(1).read_text()
    assert "Rain falls on the hill road." in raw
    assert "The Referee made the hidden map The Pit" in raw


@pytest.mark.parametrize("failed", [[LEVEL_1, Say("The road is long.")], [LEVEL_1, Fail("You have hit your plan limit.")]])
def test_an_opening_turn_that_places_no_party_offers_try_again_which_lists_the_maps_it_made(tmp_path, failed):
    client, referee, engine = unplaced(tmp_path, failed, OPENING[1:])
    with client.websocket_connect("/ws") as ws:
        _, messages = start(ws)
        [error] = [m for m in messages if m["type"] == "error"]
        ws.send_json({"type": error["offer"]["message"]})
        receive_turn(ws)

    assert error["offer"]["label"] == "Try again"
    first, again = referee.turns_seen
    assert again.conversation == first.conversation
    assert "`level-1`: The Pit" in again.player_input
    assert "The Referee made the hidden map The Pit (level-1)" in again.digest
    assert engine.state()["active_map"] == "approach"


def test_try_again_is_refused_once_the_party_stands_on_a_map(tmp_path):
    client, referee, _ = unplaced(tmp_path, OPENING)
    with client.websocket_connect("/ws") as ws:
        start(ws)
        ws.send_json({"type": "opening_turn"})
        error = receive_until(ws, "error")[-1]

    assert "has started" in error["message"]
    assert len(referee.turns_seen) == 1


def test_start_the_campaign_is_refused_with_an_empty_party(tmp_path):
    client, referee, engine = unplaced(tmp_path, OPENING, party=())
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "start_session"})
        error = receive_until(ws, "error")[-1]

    assert "Make a character" in error["message"]
    assert referee.turns_seen == []
    assert read_history(engine.paths) == []


def test_a_character_made_before_the_start_leaves_start_the_campaign_on_the_screen(tmp_path):
    client, referee, engine = unplaced(tmp_path, [Say("Ideas: a scar.")], OPENING, party=())
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "say", "text": "Help me make my character."})
        receive_turn(ws)
        ws.send_json({"type": "act", "command": {"type": "procedure", "name": "create_character",
                                                  "inputs": {"class": "Fighter", "character_name": "Tess"}}})
        receive_until(ws, "events")
    with client.websocket_connect("/ws") as ws:
        screen = ws.receive_json()["campaign"]
        ws.send_json({"type": "start_session"})
        history = receive_until(ws, "history")[-1]
        receive_turn(ws)

    assert [o["label"] for o in screen["offers"]] == ["Start the campaign"]
    ideas, opening = referee.turns_seen
    assert opening.conversation == ideas.conversation
    assert "Tess the Fighter joins the party." in opening.digest
    assert history["entries"][-1]["events"][0]["type"] == "session_started"
    assert engine.state()["active_map"] == "approach"


def test_after_a_failed_opening_turn_and_a_restart_the_screen_offers_start_the_campaign_again(tmp_path):
    client, referee, engine = unplaced(tmp_path, [LEVEL_1], OPENING[1:])
    with client.websocket_connect("/ws") as ws:
        start(ws)
    with client.websocket_connect("/ws") as ws:
        screen = ws.receive_json()["campaign"]
        ws.send_json({"type": "start_session"})
        history = receive_until(ws, "history")[-1]
        receive_turn(ws)

    assert [o["label"] for o in screen["offers"]] == ["Start the campaign"]
    cards = [e for entry in history["entries"] for e in entry.get("events", []) if e["type"] == "session_started"]
    assert len(cards) == 1
    assert engine.state()["active_map"] == "approach"


def test_new_campaign_writes_the_premise_into_the_campaign_note(tmp_path):
    library = Library(tmp_path / "campaigns", NO_WANDERING_PLUGINS, dice=lambda: ScriptedDice([]))
    client = TestClient(create_app(None, library=library))
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "new_campaign", "name": "Bell", "ruleset": "ose", "generators": [],
                      "premise": "Find the lost bell"})
        snapshot = receive_until(ws, "snapshot")[-1]

    note = (tmp_path / "campaigns" / "bell" / "vault" / "_Campaign.md").read_text()
    assert "Find the lost bell" in note
    assert snapshot["state"]["maps"] == {}
    assert snapshot["actions"] == []
    assert [o["label"] for o in snapshot["campaign"]["offers"]] == ["Start the campaign"]


def test_the_opening_request_lists_the_generator_parameters_and_says_map_not_level():
    from solo_roll.harness.referee.base import opening_request

    rows = [{"plugin": "digger", "procedure": "pit", "label": "Dig a pit",
             "params": [{"name": "deep", "type": "boolean", "label": "Stairs down", "required": False}]}]

    request = opening_request(rows, {})

    assert "`digger/pit` takes `deep` (Stairs down)" in request
    assert "level 1" not in request.lower()
