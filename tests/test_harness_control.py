"""Tests for the control seam through `Engine.act`: the actor, procedure starters, and wakes."""
from harness_fixtures import make_campaign, open_engine


def wakes(events):
    return [e for e in events if e["type"] == "wake"]


def test_a_move_into_an_area_the_party_has_not_seen_wakes_the_referee_with_a_reason(tmp_path):
    engine = open_engine(make_campaign(tmp_path))

    events = engine.act({"type": "move", "to": "hall"}, actor="player")

    [wake] = wakes(events)
    assert "Long Hall" in wake["reason"]


def test_a_move_to_an_explored_area_raises_no_wake(tmp_path):
    engine = open_engine(make_campaign(tmp_path))
    engine.act({"type": "move", "to": "hall"}, actor="player")

    events = engine.act({"type": "move", "to": "gate"}, actor="player")

    assert [e["type"] for e in events] == ["moved", "turn"]
