"""Tests for the engine command `token`, which places, moves, and removes a monster or NPC token (ADR 0006)."""
import pytest
from harness_fixtures import make_campaign, open_engine

from solo_roll.harness import mapstate
from solo_roll.harness.errors import ActorError, IllegalActionError
from solo_roll.harness.playerview import player_events, player_state

GOBLINS = {"type": "token", "change": "place", "kind": "monster", "ref": "goblin", "label": "3 goblins",
           "area": "hall", "reason": "Goblins guard the hall."}


def engine_at_gate(tmp_path):
    return open_engine(make_campaign(tmp_path))


def tokens(engine, map_id="level-1"):
    return [t for t in engine.state()["maps"][map_id]["tokens"] if t["kind"] != "party"]


def test_the_referee_places_a_monster_token_in_an_area_of_the_active_map(tmp_path):
    engine = engine_at_gate(tmp_path)

    engine.act(GOBLINS, actor="referee")

    [token] = tokens(engine)
    assert (token["kind"], token["ref"], token["label"], token["area"]) == ("monster", "goblin", "3 goblins", "hall")
    assert token["id"] and token["x"] is not None and token["y"] is not None


def test_a_placed_token_stands_inside_its_area_and_off_the_centre_where_the_party_stands(tmp_path):
    engine = engine_at_gate(tmp_path)

    engine.act(GOBLINS, actor="referee")
    engine.act({**GOBLINS, "label": "2 kobolds", "ref": "kobold"}, actor="referee")

    first, second = tokens(engine)
    hall = engine.state()["maps"]["level-1"]["areas"]["hall"]
    x, y, w, h = mapstate.area_bounds(hall)
    for token in (first, second):
        assert x <= token["x"] <= x + w and y <= token["y"] <= y + h
        assert (token["x"], token["y"]) != (x + w / 2, y + h / 2)
    assert (first["x"], first["y"]) != (second["x"], second["y"])
    assert first["id"] != second["id"]


def test_the_referee_places_an_npc_token_whose_ref_names_its_record(tmp_path):
    engine = engine_at_gate(tmp_path)

    engine.act({"type": "token", "change": "place", "kind": "npc", "ref": "Old Maud", "area": "gate",
                "reason": "Maud waits at the gate."}, actor="referee")

    [token] = tokens(engine)
    assert (token["kind"], token["ref"], token["area"]) == ("npc", "Old Maud", "gate")


@pytest.mark.parametrize("change, message", [
    ({"reason": ""}, "token place needs a reason"),
    ({"label": ""}, "a monster token needs a label"),
    ({"ref": ""}, "a monster token needs a ref"),
    ({"kind": "party"}, "token kind must be monster or npc, got 'party'"),
    ({"kind": "dragon"}, "token kind must be monster or npc, got 'dragon'"),
    ({"area": "nowhere"}, "map 'level-1' has no area 'nowhere'"),
    ({"map": "nowhere"}, "no map 'nowhere'"),
])
def test_the_engine_refuses_a_bad_place_and_changes_nothing(tmp_path, change, message):
    engine = engine_at_gate(tmp_path)
    before = engine.state()

    with pytest.raises(IllegalActionError, match=message):
        engine.act({**GOBLINS, **change}, actor="referee")

    assert engine.state() == before


def test_the_player_cannot_send_a_token_command(tmp_path):
    engine = engine_at_gate(tmp_path)

    with pytest.raises(ActorError, match="only the referee can send 'token'"):
        engine.act(GOBLINS)


def place(engine, **change):
    [event] = engine.act({**GOBLINS, **change}, actor="referee")
    return event["token"]["id"]


def test_the_referee_moves_a_token_to_another_area(tmp_path):
    engine = engine_at_gate(tmp_path)
    goblins = place(engine)

    engine.act({"type": "token", "change": "move", "id": goblins, "area": "crypt", "reason": "They flee."}, actor="referee")

    [token] = tokens(engine)
    crypt = mapstate.area_bounds(engine.state()["maps"]["level-1"]["areas"]["crypt"])
    assert token["area"] == "crypt"
    assert crypt[0] <= token["x"] <= crypt[0] + crypt[2] and crypt[1] <= token["y"] <= crypt[1] + crypt[3]


def test_the_referee_removes_a_token(tmp_path):
    engine = engine_at_gate(tmp_path)
    goblins = place(engine)

    engine.act({"type": "token", "change": "remove", "id": goblins, "reason": "They leave."}, actor="referee")

    assert tokens(engine) == []


@pytest.mark.parametrize("command, message", [
    ({"change": "move", "area": "crypt", "reason": ""}, "token move needs a reason"),
    ({"change": "remove", "reason": ""}, "token remove needs a reason"),
    ({"change": "move", "area": "nowhere", "reason": "r"}, "map 'level-1' has no area 'nowhere'"),
    ({"change": "teleport", "reason": "r"}, "token change must be one of place, move, remove, got 'teleport'"),
])
def test_the_engine_refuses_a_bad_move_or_remove_and_changes_nothing(tmp_path, command, message):
    engine = engine_at_gate(tmp_path)
    goblins = place(engine)
    before = engine.state()

    with pytest.raises(IllegalActionError, match=message):
        engine.act({"type": "token", "id": goblins, **command}, actor="referee")

    assert engine.state() == before


@pytest.mark.parametrize("change", ["move", "remove"])
def test_the_engine_refuses_to_move_or_remove_the_party_token_or_an_unknown_token(tmp_path, change):
    engine = engine_at_gate(tmp_path)

    for token_id, message in (("party", "the party token moves only with move or place_party"), ("ghost", "no token 'ghost'")):
        with pytest.raises(IllegalActionError, match=message):
            engine.act({"type": "token", "change": change, "id": token_id, "area": "hall", "reason": "r"}, actor="referee")


def test_a_token_placed_in_the_area_of_the_party_shows_a_card(tmp_path):
    engine = engine_at_gate(tmp_path)

    [event] = player_events(engine.act({**GOBLINS, "area": "gate"}, actor="referee"))

    assert event["type"] == "token" and event["change"] == "placed"
    assert event["text"].startswith("3 goblins appear in Gatehouse.")


def test_a_token_placed_in_another_area_shows_no_card_and_the_raw_log_keeps_it(tmp_path):
    engine = engine_at_gate(tmp_path)

    events = engine.act(GOBLINS, actor="referee")

    assert player_events(events) == []
    raw = engine.paths.raw_log(engine.state()["session"]).read_text()
    assert "3 goblins appear in Long Hall. Reason: Goblins guard the hall." in raw


def test_a_token_that_leaves_the_area_of_the_party_shows_a_card(tmp_path):
    engine = engine_at_gate(tmp_path)
    goblins = place(engine, area="gate")

    events = engine.act({"type": "token", "change": "move", "id": goblins, "area": "hall", "reason": "r"}, actor="referee")

    assert [e["change"] for e in player_events(events)] == ["moved"]


def test_the_card_of_a_token_that_leaves_the_area_of_the_party_names_and_places_nothing_beyond_it(tmp_path):
    engine = engine_at_gate(tmp_path)
    goblins = place(engine, area="gate")

    events = engine.act({"type": "token", "change": "move", "id": goblins, "area": "hall", "reason": "r"}, actor="referee")

    [card] = player_events(events)
    assert card["text"] == "3 goblins leave Gatehouse. Reason: r"
    assert card["token"]["area"] == "gate"
    assert "to" not in card
    raw = engine.paths.raw_log(engine.state()["session"]).read_text()
    assert "3 goblins moves from Gatehouse to Long Hall. Reason: r" in raw


def test_the_card_of_a_token_that_enters_the_area_of_the_party_does_not_say_where_it_was(tmp_path):
    engine = engine_at_gate(tmp_path)
    goblins = place(engine, area="crypt")

    events = engine.act({"type": "token", "change": "move", "id": goblins, "area": "gate", "reason": "r"}, actor="referee")

    [card] = player_events(events)
    assert card["text"] == "3 goblins arrive in Gatehouse. Reason: r"
    assert "from" not in card


def test_a_token_placed_on_another_map_shows_no_card(tmp_path):
    engine = engine_at_gate(tmp_path)
    engine.act({"type": "make_map", "source": "referee", "map": "below", "name": "Below", "reason": "r",
                "size": [100, 100], "areas": [{"id": "pit", "name": "Pit"}], "connections": []}, actor="referee")

    events = engine.act({**GOBLINS, "map": "below", "area": "pit"}, actor="referee")

    assert player_events(events) == []
    assert tokens(engine, "below")[0]["area"] == "pit"


def test_the_player_view_holds_a_monster_token_only_while_the_party_is_in_its_area(tmp_path):
    engine = engine_at_gate(tmp_path)
    place(engine)
    engine.act({**GOBLINS, "kind": "npc", "ref": "Old Maud", "label": "", "area": "crypt"}, actor="referee")

    def shown():
        return [t["ref"] for t in player_state(engine.state())["maps"]["level-1"]["tokens"]]

    assert shown() == ["party"]
    engine.act({"type": "move", "to": "hall"})
    assert shown() == ["party", "goblin"]
    engine.act({"type": "move", "to": "crypt"})
    assert shown() == ["party", "Old Maud"]


def test_the_player_view_holds_no_monster_token_of_a_map_the_party_is_not_on(tmp_path):
    engine = engine_at_gate(tmp_path)
    engine.act({"type": "make_map", "source": "referee", "map": "below", "name": "Below", "reason": "r",
                "size": [100, 100], "areas": [{"id": "pit", "name": "Pit", "fog": "explored"}], "connections": []},
               actor="referee")
    place(engine, map="below", area="pit")
    state = engine.state()
    state["maps"]["below"]["fog"] = "known"

    assert player_state(state)["maps"]["below"]["tokens"] == []


def test_a_step_into_an_area_with_a_monster_token_emits_a_wake(tmp_path):
    engine = engine_at_gate(tmp_path)
    engine.act({"type": "move", "to": "hall"})
    engine.act({"type": "move", "to": "gate"})
    place(engine)

    events = engine.act({"type": "move", "to": "hall"})

    [woken] = [e for e in events if e["type"] == "wake"]
    assert "3 goblins" in woken["reason"]


def test_a_step_into_an_unexplored_area_with_a_token_emits_one_wake_that_names_both(tmp_path):
    engine = engine_at_gate(tmp_path)
    place(engine)

    events = engine.act({"type": "move", "to": "hall"})

    [woken] = [e for e in events if e["type"] == "wake"]
    assert "not explored" in woken["reason"] and "3 goblins" in woken["reason"]
