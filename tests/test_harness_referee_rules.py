"""Tests for the `read_rule` engine tool and the rule index in the Referee's system prompt (ADR 0008).

Every rule file here is synthetic text that the test writes.
"""
import asyncio

from harness_fixtures import BUILTIN_PLUGINS, HAND_MADE_MAP

from solo_roll.harness.campaign import CampaignPaths, create_campaign
from solo_roll.harness.engine import open_campaign
from solo_roll.harness.referee import Call, ScriptedReferee
from solo_roll.harness.referee.sdk import system_prompt
from solo_roll.rng import ScriptedDice

FAKE_BOOK = "# Fake Rules\n\n## Pushing On\n\nA synthetic rule: roll a d6.\n\n## Resting\n\nAnother rule.\n"


def fake_engine(tmp_path, rules_dir):
    campaign = create_campaign(tmp_path / "c", ["fake"], HAND_MADE_MAP, "gate", party=[{"name": "Wren"}])
    return open_campaign(campaign, ScriptedDice([]), BUILTIN_PLUGINS, rules_dir=rules_dir), campaign


def read_rule(tmp_path, rules_dir, key):
    engine, campaign = fake_engine(tmp_path, rules_dir)
    referee = ScriptedReferee(engine, CampaignPaths(campaign), turns=[[Call("mcp__engine__read_rule", {"key": key})]])

    async def collect():
        return [event async for event in referee.turn("Can Wren push on?")]

    start, result, _ = asyncio.run(collect())
    return engine, start, result


def test_read_rule_returns_the_page_that_the_panel_shows(tmp_path):
    library = tmp_path / "rules"
    (library / "fake").mkdir(parents=True)
    (library / "fake" / "fake.md").write_text(FAKE_BOOK)

    engine, start, result = read_rule(tmp_path, library, "fake.push")

    assert start["label"] == "Reading the rule Pushing On"
    assert result["ok"] is True
    assert result["output"] == engine.rule_page("fake.push")
    assert result["output"]["text"] == "## Pushing On\n\nA synthetic rule: roll a d6."
    assert result["events"] == []


def test_read_rule_with_no_local_text_says_so_and_names_the_book(tmp_path):
    _, _, result = read_rule(tmp_path, None, "fake.push")

    assert result["output"]["text"] is None
    assert result["output"]["message"] == "No local text. See the book."
    assert result["output"]["pages"] == "3"


def test_read_rule_with_an_unknown_key_fails_with_a_clear_message(tmp_path):
    _, start, result = read_rule(tmp_path, None, "fake.nothing")

    assert start["label"] == "Reading the rule fake.nothing"
    assert result["ok"] is False
    assert "no rule 'fake.nothing'" in result["error"]


def test_the_system_prompt_lists_each_rule_key_with_its_title_and_the_link_form(tmp_path):
    engine, campaign = fake_engine(tmp_path, None)

    prompt = system_prompt([], CampaignPaths(campaign), engine.rule_citations())

    assert "- fake.push: Pushing On (Fake Rules, p. 3)" in prompt
    assert "- toolkit.edit: Referee edit (Solo RPG Toolkit, no page)" in prompt
    assert "[[rule:<key>]]" in prompt
    assert "mcp__engine__read_rule" in prompt
