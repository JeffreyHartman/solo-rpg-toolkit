"""Tests for `referee.conversations.Conversations`, the Agent SDK session store in `referee/conversations/`."""
import asyncio

from harness_fixtures import make_campaign

from solo_roll.harness.campaign import CampaignPaths
from solo_roll.harness.referee.conversations import Conversations

CONVERSATION = "1b6f3e0a-6d0c-4f0e-9a51-0c6a5d2f7a10"


def key(session_id=CONVERSATION, **extra):
    return {"project_key": "-home-player-vault", "session_id": session_id, **extra}


def entry(uuid, text):
    return {"type": "user", "uuid": uuid, "timestamp": "2026-11-30T12:00:00Z", "message": {"content": text}}


def run(coro):
    return asyncio.run(coro)


def test_appended_entries_load_back_in_order_from_the_campaign_folder(tmp_path):
    paths = CampaignPaths(make_campaign(tmp_path))
    store = Conversations(paths)

    run(store.append(key(), [entry("a", "one"), entry("b", "two")]))
    run(store.append(key(), [entry("c", "three")]))

    assert (paths.root / "referee" / "conversations" / f"{CONVERSATION}.jsonl").is_file()
    assert run(Conversations(paths).load(key())) == [entry("a", "one"), entry("b", "two"), entry("c", "three")]


def test_a_retried_batch_does_not_save_an_entry_twice(tmp_path):
    paths = CampaignPaths(make_campaign(tmp_path))
    run(Conversations(paths).append(key(), [entry("a", "one"), {"type": "mode", "mode": "x"}]))

    run(Conversations(paths).append(key(), [entry("a", "one"), entry("b", "two"), {"type": "mode", "mode": "x"}]))

    loaded = run(Conversations(paths).load(key()))
    assert [e.get("uuid") for e in loaded] == ["a", None, "b", None]


def test_a_subagent_transcript_stays_out_of_the_conversation_file(tmp_path):
    paths = CampaignPaths(make_campaign(tmp_path))
    store = Conversations(paths)
    run(store.append(key(), [entry("a", "one")]))

    run(store.append(key(subpath="subagents/agent-1"), [entry("s", "side")]))

    assert run(store.load(key())) == [entry("a", "one")]


def test_a_conversation_id_that_is_not_a_uuid_writes_nothing(tmp_path):
    paths = CampaignPaths(make_campaign(tmp_path))
    store = Conversations(paths)

    run(store.append(key("../../vault/Home"), [entry("a", "one")]))

    assert run(store.load(key("../../vault/Home"))) is None
    assert not paths.conversations.exists()


def test_rewind_drops_the_entries_saved_after_a_length(tmp_path):
    paths = CampaignPaths(make_campaign(tmp_path))
    store = Conversations(paths)
    run(store.append(key(), [entry("a", "one")]))
    length = store.length(CONVERSATION)
    run(store.append(key(), [entry("b", "two"), {"type": "assistant", "uuid": "c", "isApiErrorMessage": True}]))

    store.rewind(CONVERSATION, length)
    run(store.append(key(), [entry("b", "two")]))

    assert length == 1
    assert run(Conversations(paths).load(key())) == [entry("a", "one"), entry("b", "two")]


def test_rewind_to_no_entries_removes_the_file(tmp_path):
    paths = CampaignPaths(make_campaign(tmp_path))
    store = Conversations(paths)
    length = store.length(CONVERSATION)
    run(store.append(key(), [entry("a", "one")]))

    store.rewind(CONVERSATION, length)

    assert length == 0
    assert not store.has(CONVERSATION)
