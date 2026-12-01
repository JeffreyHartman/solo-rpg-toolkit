"""Tests for the table preferences over the WebSocket of `harness.server.create_app`: save, load, and what a save leaves alone."""
import pytest

pytest.importorskip("fastapi")

from fastapi.testclient import TestClient  # noqa: E402
from harness_fixtures import BUILTIN_PLUGINS, make_campaign, open_engine  # noqa: E402

from solo_roll.harness.campaign import CampaignPaths  # noqa: E402
from solo_roll.harness.library import Library  # noqa: E402
from solo_roll.harness.server import create_app  # noqa: E402
from solo_roll.rng import ScriptedDice  # noqa: E402

LAYOUT = {
    "docks": {
        "left": {"tabs": ["chat"], "open": "chat", "before": None, "width": 420, "collapsed": False},
        "right": {"tabs": ["party"], "open": None, "before": None, "width": 320, "collapsed": True},
    },
    "floating": [{"id": "maps", "x": 40, "y": 60, "w": 380, "h": 440}],
}


def session(campaign, *messages):
    """Opens a new server over `campaign`, sends `messages`, and returns the snapshot it sent first."""
    client = TestClient(create_app(open_engine(campaign)))
    with client.websocket_connect("/ws") as ws:
        hello = ws.receive_json()
        for message in messages:
            ws.send_json(message)
        ws.send_json({"type": "list_campaigns"})
        assert ws.receive_json()["type"] == "library", "a preference change gets no reply"
    return hello


def test_a_campaign_with_nothing_saved_sends_empty_preferences(tmp_path):
    hello = session(make_campaign(tmp_path))

    assert hello["preferences"] == {"layout": None, "map_options": {}, "map_snap": {}, "theme": None}


def test_the_layout_the_display_options_and_the_theme_load_after_a_server_restart(tmp_path):
    campaign = make_campaign(tmp_path)
    options = {"names": False, "key": True, "hover": True}
    session(campaign, {"type": "set_preferences", "layout": LAYOUT, "map_options": options, "theme": "cyanotype"})

    hello = session(campaign)

    assert hello["preferences"] == {"layout": LAYOUT, "map_options": options, "map_snap": {}, "theme": "cyanotype"}


def test_a_change_of_one_preference_keeps_the_others(tmp_path):
    campaign = make_campaign(tmp_path)
    session(campaign, {"type": "set_preferences", "theme": "survey", "layout": LAYOUT})
    session(campaign, {"type": "set_preferences", "map_options": {"key": True}})

    hello = session(campaign)

    assert hello["preferences"] == {"layout": LAYOUT, "map_options": {"key": True}, "map_snap": {}, "theme": "survey"}


def test_the_snap_of_each_map_loads_after_a_server_restart(tmp_path):
    campaign = make_campaign(tmp_path)
    session(campaign, {"type": "set_preferences", "map_snap": {"level-1": False, "town": True}})

    hello = session(campaign)

    assert hello["preferences"]["map_snap"] == {"level-1": False, "town": True}


def test_a_new_connection_to_the_same_server_gets_the_saved_preferences(tmp_path):
    client = TestClient(create_app(open_engine(make_campaign(tmp_path))))
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "set_preferences", "theme": "survey"})
        ws.send_json({"type": "list_campaigns"})
        ws.receive_json()
    with client.websocket_connect("/ws") as late:
        hello = late.receive_json()

    assert hello["preferences"]["theme"] == "survey"


def test_a_change_writes_neither_the_state_file_nor_the_raw_log_nor_the_chat_history(tmp_path):
    campaign = make_campaign(tmp_path)
    engine = open_engine(campaign)
    engine.act({"type": "move", "to": "hall"})
    paths = CampaignPaths(campaign)
    watched = [paths.state, paths.chat_history, paths.state_note, *paths.vault.rglob("Raw/*.md")]
    before = {p: p.read_bytes() for p in watched}

    client = TestClient(create_app(open_engine(campaign)))
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "set_preferences", "theme": "survey", "layout": LAYOUT, "map_options": {"names": False}})
        ws.send_json({"type": "list_campaigns"})
        ws.receive_json()

    assert {p: p.read_bytes() for p in watched} == before
    assert paths.preferences.exists()


@pytest.mark.parametrize(
    "message",
    [
        {"theme": "Not A Theme!"},
        {"theme": 3},
        {"layout": "wide"},
        {"map_options": {"names": "yes"}},
        {"map_options": ["names"]},
        {"map_snap": {"level-1": "off"}},
        {"map_snap": [True]},
    ],
)
def test_a_malformed_preference_is_refused_and_nothing_is_saved(tmp_path, message):
    campaign = make_campaign(tmp_path)
    client = TestClient(create_app(open_engine(campaign)))
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "set_preferences", **message})
        error = ws.receive_json()

    assert error["type"] == "error"
    assert not CampaignPaths(campaign).preferences.exists()


def test_two_campaigns_keep_their_own_preferences(tmp_path):
    library = Library(tmp_path / "campaigns", BUILTIN_PLUGINS, dice=lambda: ScriptedDice([]))
    one = library.create("One", ruleset="ose", generators=[])
    two = library.create("Two", ruleset="ose", generators=[])
    client = TestClient(create_app(None, library=library))
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "open_campaign", "id": one})
        ws.receive_json()
        ws.send_json({"type": "set_preferences", "theme": "cyanotype", "layout": LAYOUT})
        ws.send_json({"type": "open_campaign", "id": two})
        second = ws.receive_json()
        ws.send_json({"type": "set_preferences", "theme": "survey"})
        ws.send_json({"type": "open_campaign", "id": one})
        first_again = ws.receive_json()
        ws.send_json({"type": "open_campaign", "id": two})
        second_again = ws.receive_json()

    assert second["preferences"] == {"layout": None, "map_options": {}, "map_snap": {}, "theme": None}
    assert first_again["preferences"]["theme"] == "cyanotype"
    assert first_again["preferences"]["layout"] == LAYOUT
    assert second_again["preferences"] == {"layout": None, "map_options": {}, "map_snap": {}, "theme": "survey"}


def test_a_preference_change_with_no_campaign_open_is_refused(tmp_path):
    library = Library(tmp_path / "campaigns", BUILTIN_PLUGINS, dice=lambda: ScriptedDice([]))
    client = TestClient(create_app(None, library=library))
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_json({"type": "set_preferences", "theme": "survey"})
        error = ws.receive_json()

    assert error == {"type": "error", "message": "No campaign is open."}


def test_a_preferences_file_that_is_not_json_does_not_stop_the_campaign_from_opening(tmp_path):
    campaign = make_campaign(tmp_path)
    CampaignPaths(campaign).preferences.write_text("{not json")

    hello = session(campaign)

    assert hello["preferences"] == {"layout": None, "map_options": {}, "map_snap": {}, "theme": None}
