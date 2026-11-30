"""Tests for the engine light list through `Engine.act`: the burn on each turn event, the `light` command, and renames."""
import pytest
from harness_fixtures import make_campaign, open_engine

from solo_roll.harness.errors import ActorError, IllegalActionError


@pytest.fixture
def engine(tmp_path):
    return open_engine(make_campaign(tmp_path))


def rest(engine, times=1):
    events = []
    for _ in range(times):
        events = engine.act({"type": "procedure", "name": "rest"})
    return events


def test_the_ose_starting_torch_burns_one_turn_on_the_engine_list(engine):
    rest(engine)

    assert engine.state()["light"] == [
        {"id": "l1", "source": "torch", "bearer": "Brannoc", "remaining": {"value": 5, "max": 6}}
    ]
    assert "light" not in engine.state()["dungeon"]


def test_a_source_at_zero_leaves_the_list_and_the_party_is_in_darkness(engine):
    rest(engine, 5)

    events = rest(engine)

    assert [e["type"] for e in events] == ["turn", "light_out", "darkness"]
    assert events[1]["text"] == "Brannoc's torch burns out."
    assert engine.state()["light"] == []
    assert "Light: darkness" in (engine.paths.vault / "State.md").read_text()


def test_the_state_note_shows_each_source(engine):
    rest(engine)

    assert "Light: torch 5/6 (Brannoc)" in (engine.paths.vault / "State.md").read_text()


def test_the_player_lights_a_source_with_no_card(engine):
    events = engine.act({"type": "light", "op": "light", "who": "Brannoc", "source": "lantern"})

    assert [e["type"] for e in events] == ["light_requested", "light_lit"]
    assert engine.state()["light"][1] == {
        "id": "l2", "source": "lantern", "bearer": "Brannoc", "remaining": {"value": 24, "max": 24}}
    rest(engine)
    assert engine.state()["light"][1]["remaining"] == {"value": 23, "max": 24}


def test_the_ruleset_refuses_a_source_it_has_no_burn_time_for(engine):
    with pytest.raises(IllegalActionError, match="burn time"):
        engine.act({"type": "light", "op": "light", "who": "Brannoc", "source": "glowworm"})
    assert len(engine.state()["light"]) == 1


def test_only_a_party_member_lights_a_source(engine):
    with pytest.raises(IllegalActionError, match="party member"):
        engine.act({"type": "light", "op": "light", "who": "Nobody", "source": "torch"})


def test_the_player_changes_the_bearer_with_a_free_edit(engine):
    state = engine.state()
    state["party"]["members"].append({"name": "Aldo"})
    engine = reopen(engine, state)

    [event] = engine.act({"type": "light", "op": "set", "id": "l1", "cell": "bearer", "value": "Aldo"})

    assert event["type"] == "field_edited"
    assert engine.state()["light"][0]["bearer"] == "Aldo"


def test_the_bearer_is_a_party_member(engine):
    with pytest.raises(IllegalActionError, match="party member"):
        engine.act({"type": "light", "op": "set", "id": "l1", "cell": "bearer", "value": "Ghost"})


def test_a_correction_of_the_remaining_time_shows_a_player_edit_card(engine):
    [card] = engine.act({"type": "light", "op": "set", "id": "l1", "cell": "remaining", "part": "value", "value": 2})

    assert (card["type"], card["source"], card["outcome_label"]) == ("mechanics", "Player edit", "Player edit")
    assert card["text"] == "Player edit. Light: torch 6/6 (Brannoc) → torch 2/6 (Brannoc)"
    assert engine.state()["light"][0]["remaining"] == {"value": 2, "max": 6}


def test_a_correction_to_zero_puts_the_source_out(engine):
    events = engine.act({"type": "light", "op": "set", "id": "l1", "cell": "remaining", "part": "value", "value": 0})

    assert [e["type"] for e in events] == ["mechanics", "light_out"]
    assert engine.state()["light"] == []


def test_a_correction_past_the_maximum_is_refused(engine):
    with pytest.raises(IllegalActionError, match="from 0 to 6"):
        engine.act({"type": "light", "op": "set", "id": "l1", "cell": "remaining", "part": "value", "value": 9})


def test_the_player_removes_a_source_with_a_free_edit(engine):
    [event] = engine.act({"type": "light", "op": "remove", "id": "l1"})

    assert event["type"] == "field_edited"
    assert engine.state()["light"] == []


def test_only_the_player_sends_a_light_command(engine):
    with pytest.raises(ActorError):
        engine.act({"type": "light", "op": "remove", "id": "l1"}, actor="referee")


def test_renaming_a_member_renames_the_bearer(engine):
    engine.act({"type": "set_field", "who": "Brannoc", "field": "name", "value": "Bran"})

    assert engine.state()["light"][0]["bearer"] == "Bran"


def test_the_light_continues_when_the_party_changes_maps(engine):
    engine.act({"type": "make_map", "source": "referee", "map": "cellar", "name": "Cellar", "reason": "Below.",
                "grid": {"type": "square", "size": 10, "distance": 10, "units": "ft"}, "size": [40, 40], "ground": "rock",
                "areas": [{"id": "steps", "name": "Steps", "shape": [{"rect": [0, 0, 20, 20]}]},
                          {"id": "vault", "name": "Vault", "shape": [{"rect": [20, 0, 20, 20]}]}],
                "connections": [{"id": "c1", "a": "steps", "b": "vault", "label": "arch"}]}, actor="referee")
    engine.act({"type": "place_party", "map": "cellar", "area": "steps", "reason": "Down."}, actor="referee")

    rest(engine)

    assert engine.state()["active_map"] == "cellar"
    assert engine.state()["light"][0]["remaining"] == {"value": 5, "max": 6}


def reopen(engine, state):
    from solo_roll.harness.campaign import write_json

    write_json(engine.paths.state, state)
    return open_engine(engine.paths.root)
