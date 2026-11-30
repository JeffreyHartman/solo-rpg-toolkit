"""Tests for the Referee cursor and `Engine.take_digest`: what changed after the Referee's last turn."""
import json

from harness_fixtures import make_campaign, open_engine


def quiet_moves(engine):
    """Two quiet direct actions: into the hall wakes, back to the gate and into the hall again do not."""
    engine.act({"type": "move", "to": "hall"})
    engine.move_cursor()
    engine.act({"type": "move", "to": "gate"})
    engine.act({"type": "move", "to": "hall"})


def test_the_digest_has_one_line_for_each_direct_action_after_the_cursor(tmp_path):
    engine = open_engine(make_campaign(tmp_path))
    quiet_moves(engine)

    digest = engine.take_digest()

    assert digest.splitlines()[1:] == [
        "- The party moves from Long Hall to Gatehouse. Turn 2.",
        "- The party moves from Gatehouse to Long Hall. Turn 3.",
    ]


def test_a_second_digest_with_no_new_events_is_none(tmp_path):
    engine = open_engine(make_campaign(tmp_path))
    quiet_moves(engine)
    engine.take_digest()

    assert engine.take_digest() is None


def test_the_cursor_survives_a_restart(tmp_path):
    campaign = make_campaign(tmp_path)
    engine = open_engine(campaign)
    quiet_moves(engine)
    engine.take_digest()
    engine.act({"type": "move", "to": "gate"})

    reopened = open_engine(campaign)

    assert reopened.take_digest().splitlines()[1:] == ["- The party moves from Long Hall to Gatehouse. Turn 4."]


def test_events_unseen_at_the_end_of_a_session_reach_the_next_session_without_the_session_end(tmp_path):
    engine = open_engine(make_campaign(tmp_path))
    quiet_moves(engine)
    engine.new_session()

    digest = engine.take_digest()

    assert len(digest.splitlines()) == 3
    assert "ends" not in digest


def test_skip_latest_leaves_out_the_latest_entry_and_passes_the_cursor_over_it(tmp_path):
    engine = open_engine(make_campaign(tmp_path))
    quiet_moves(engine)

    digest = engine.take_digest(skip_latest=True)

    assert digest.splitlines()[1:] == ["- The party moves from Long Hall to Gatehouse. Turn 2."]
    assert engine.take_digest() is None


def test_an_edit_gets_one_line_with_its_reason(tmp_path):
    engine = open_engine(make_campaign(tmp_path))
    engine.act({"type": "edit", "who": "Brannoc", "change": "add_item", "value": "rope", "reason": "bought it"})

    assert engine.take_digest().splitlines()[1:] == ["- Brannoc gains rope. Reason: bought it"]


def test_a_campaign_saved_before_the_cursor_existed_counts_its_history_as_seen(tmp_path):
    campaign = make_campaign(tmp_path)
    engine = open_engine(campaign)
    quiet_moves(engine)
    state_file = engine.paths.state
    state = json.loads(state_file.read_text())
    del state["referee_cursor"]
    state_file.write_text(json.dumps(state))

    assert open_engine(campaign).take_digest() is None


def test_the_session_card_and_the_session_end_add_no_digest_line(tmp_path):
    engine = open_engine(make_campaign(tmp_path))
    engine.act({"type": "move", "to": "hall"})
    engine.move_cursor()
    engine.new_session()
    engine.session_card()

    assert engine.take_digest() is None
