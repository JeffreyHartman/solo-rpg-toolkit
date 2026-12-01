"""Tests for the Referee cursor and `Engine.unseen_digest`: what changed after the Referee's last turn."""
import json

from harness_fixtures import make_campaign, open_engine

from solo_roll.harness.registry import REFEREE


def quiet_moves(engine):
    """Two quiet direct actions: into the hall wakes, back to the gate and into the hall again do not."""
    engine.act({"type": "move", "to": "hall"})
    engine.move_cursor()
    engine.act({"type": "move", "to": "gate"})
    engine.act({"type": "move", "to": "hall"})


def test_the_digest_has_one_line_for_each_direct_action_after_the_cursor(tmp_path):
    engine = open_engine(make_campaign(tmp_path))
    quiet_moves(engine)

    digest = engine.unseen_digest().referee

    assert digest.splitlines()[1:] == [
        "- The party moves from Long Hall to Gatehouse. Turn 2.",
        "- The party moves from Gatehouse to Long Hall. Turn 3.",
    ]


def test_the_digest_keeps_the_cursor_and_after_move_cursor_it_is_none(tmp_path):
    engine = open_engine(make_campaign(tmp_path))
    quiet_moves(engine)
    first = engine.unseen_digest()

    assert engine.unseen_digest() == first
    engine.move_cursor()
    assert engine.unseen_digest().referee is None


def test_the_cursor_survives_a_restart(tmp_path):
    campaign = make_campaign(tmp_path)
    engine = open_engine(campaign)
    quiet_moves(engine)
    engine.move_cursor()
    engine.act({"type": "move", "to": "gate"})

    reopened = open_engine(campaign)

    assert reopened.unseen_digest().referee.splitlines()[1:] == ["- The party moves from Long Hall to Gatehouse. Turn 4."]


def test_events_unseen_at_the_end_of_a_session_reach_the_next_session_without_the_session_end(tmp_path):
    engine = open_engine(make_campaign(tmp_path))
    quiet_moves(engine)
    engine.new_session()

    digest = engine.unseen_digest().referee

    assert len(digest.splitlines()) == 3
    assert "ends" not in digest


def test_skip_latest_leaves_out_the_latest_entry(tmp_path):
    engine = open_engine(make_campaign(tmp_path))
    quiet_moves(engine)

    digest = engine.unseen_digest(skip_latest=True).referee

    assert digest.splitlines()[1:] == ["- The party moves from Long Hall to Gatehouse. Turn 2."]


def test_an_edit_gets_one_line_with_its_reason(tmp_path):
    engine = open_engine(make_campaign(tmp_path))
    engine.act({"type": "edit", "who": "Brannoc", "change": "add_item", "value": "rope", "reason": "bought it"})

    assert engine.unseen_digest().referee.splitlines()[1:] == ["- Brannoc gains rope. Reason: bought it"]


def test_a_campaign_saved_before_the_cursor_existed_counts_its_history_as_seen(tmp_path):
    campaign = make_campaign(tmp_path)
    engine = open_engine(campaign)
    quiet_moves(engine)
    state_file = engine.paths.state
    state = json.loads(state_file.read_text())
    del state["referee_cursor"]
    state_file.write_text(json.dumps(state))

    assert open_engine(campaign).unseen_digest().referee is None


def test_the_session_card_and_the_session_end_add_no_digest_line(tmp_path):
    engine = open_engine(make_campaign(tmp_path))
    engine.act({"type": "move", "to": "hall"})
    engine.move_cursor()
    engine.new_session()
    engine.session_card()

    assert engine.unseen_digest().referee is None


def test_the_player_copy_of_the_digest_leaves_out_hidden_events(tmp_path):
    engine = open_engine(make_campaign(tmp_path))
    engine.act({"type": "token", "change": "place", "kind": "npc", "ref": "Old Tam", "area": "crypt", "reason": "lurks"},
               actor=REFEREE)
    engine.act({"type": "move", "to": "hall"})

    digest = engine.unseen_digest()

    assert "Old Tam" in digest.referee
    assert "Old Tam" not in digest.player and "Long Hall" in digest.player
