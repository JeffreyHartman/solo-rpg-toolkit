"""Tests for the rule index (ADR 0008): each plugin registers rules by key, and the engine fills each card's citation from it."""
import json

import pytest
from harness_fixtures import BUILTIN_PLUGINS, HAND_MADE_MAP, open_engine

from solo_roll import OSE_DATA_DIR
from solo_roll.harness.campaign import create_campaign
from solo_roll.harness.engine import open_campaign
from solo_roll.harness.errors import PluginError
from solo_roll.harness.registry import Registry, build_registry
from solo_roll.rng import ScriptedDice

WREN = {"name": "Wren", "grit": {"value": 3, "max": 5}}


def fake_engine(tmp_path, dice):
    campaign = create_campaign(tmp_path / "c", ["fake"], HAND_MADE_MAP, "gate", party=[WREN])
    return open_engine(campaign, ScriptedDice(dice))


def test_the_fake_ruleset_card_cites_its_rule_with_book_section_and_pages(tmp_path):
    engine = fake_engine(tmp_path, [4])

    [card] = engine.act({"type": "procedure", "name": "push", "inputs": {"member": "Wren"}})

    assert card["cite"] == {"rule": "fake.push", "book": "Fake Rules", "section": "Pushing On", "pages": "3"}
    assert "source" not in card


OPTIONAL = {"type": "string", "label": "Test input", "default": ""}

TEST_RULES = {
    "test.toss": {"book": "Test Book", "section": "Tossing", "pages": "7-8", "file": "test.md", "heading": "Tossing"},
    "test.splash": {"book": "Test Book", "section": "Splashing", "pages": "9", "file": "test.md", "heading": "Splashing"},
    "test.built": {"book": "Solo RPG Toolkit", "section": "Built check", "pages": None,
                   "about": "A check that the toolkit builds.", "uses": ["test.toss"]},
}


class CitingPlugin:
    """A generator whose `toss` card takes its rule key, source and procedure name from the command."""

    name = "citing"
    kind = "generator"

    def register(self, registry):
        registry.add_rules(TEST_RULES)
        registry.add_procedure(
            "toss", self._toss, label="Toss", inputs={"rule": OPTIONAL, "source": OPTIONAL, "as": OPTIONAL},
            outcomes=[{"id": "heads", "label": "Heads", "tone": "good"}], rule="test.toss",
        )
        registry.add_outcomes("unruled", [{"id": "heads", "label": "Heads", "tone": "good"}])

    @staticmethod
    def _toss(state, command, ctx):
        inputs = command["inputs"]
        card = {"type": "mechanics", "procedure": inputs["as"] or "toss", "outcome": "heads", "dice": "d2",
                "rolls": [1], "total": 1, "detail": "d2, no modifier", "text": "Tossed."}
        for key in ("rule", "source"):
            if inputs[key]:
                card[key] = inputs[key]
        return [card]


def citing_engine(tmp_path):
    root = create_campaign(tmp_path / "citing", ["fake", "citing"], HAND_MADE_MAP, "gate", party=[WREN])
    return open_campaign(root, ScriptedDice([]), {**BUILTIN_PLUGINS, "citing": CitingPlugin})


def toss(tmp_path, **inputs):
    return citing_engine(tmp_path).act({"type": "procedure", "name": "toss", "inputs": inputs})


def test_a_card_cites_the_rule_that_its_procedure_registered_and_keeps_its_detail(tmp_path):
    [card] = toss(tmp_path)

    assert card["cite"] == {"rule": "test.toss", "book": "Test Book", "section": "Tossing", "pages": "7-8"}
    assert card["detail"] == "d2, no modifier"
    assert "rule" not in card


def test_a_card_that_names_its_own_rule_cites_that_rule(tmp_path):
    [card] = toss(tmp_path, rule="test.splash")

    assert card["cite"]["rule"] == "test.splash"
    assert card["cite"]["pages"] == "9"


def test_a_card_of_a_procedure_that_the_toolkit_builds_says_it_has_no_page(tmp_path):
    [card] = toss(tmp_path, rule="test.built")

    assert card["cite"] == {"rule": "test.built", "book": "Solo RPG Toolkit", "section": "Built check", "pages": None}


@pytest.mark.parametrize(
    ("inputs", "message"),
    [
        ({"rule": "test.nowhere"}, "rule 'test.nowhere', which no rule index holds"),
        ({"source": "Test Book p. 7"}, "free source string"),
        ({"as": "unruled"}, "cites no rule"),
    ],
)
def test_the_engine_refuses_a_card_that_cannot_cite_a_rule_in_an_index(tmp_path, inputs, message):
    engine = citing_engine(tmp_path)
    before = engine.state()

    with pytest.raises(PluginError, match=message):
        engine.act({"type": "procedure", "name": "toss", "inputs": inputs})

    assert engine.state() == before


SHIPPED_CAMPAIGNS = [["ose", "flextale"], ["fake"]]
"""Every shipped plugin, in campaigns that the registry accepts: one ruleset each."""


@pytest.mark.parametrize("plugins", SHIPPED_CAMPAIGNS)
def test_every_key_that_the_shipped_plugins_and_tables_cite_is_in_a_rule_index(plugins):
    registry = build_registry(plugins, BUILTIN_PLUGINS)
    cited = {f"card '{name}'": key for name, key in registry.card_rules.items()}
    cited |= {f"rule '{rule.key}'": key for rule in registry.rules.values() for key in rule.uses}
    if "ose" in plugins:
        cited |= {f"table {p.name}": json.loads(p.read_text()).get("rule") for p in OSE_DATA_DIR.rglob("*.json")}

    missing = {who: key for who, key in cited.items() if key is not None and key not in registry.rules}

    assert missing == {}
    assert {key.split(".")[0] for key in registry.rules} == set(plugins)


@pytest.mark.parametrize("plugins", SHIPPED_CAMPAIGNS)
def test_every_card_that_the_shipped_plugins_register_outcomes_for_cites_a_rule(plugins):
    registry = build_registry(plugins, BUILTIN_PLUGINS)

    assert set(registry.outcomes) - set(registry.card_rules) == set()


@pytest.mark.parametrize(
    ("spec", "message"),
    [
        ({"book": "B", "section": "S", "pages": "1", "file": "b.md", "heading": "S", "text": "words"}, "unknown keys"),
        ({"section": "S", "pages": "1", "file": "b.md", "heading": "S"}, "needs a book"),
        ({"book": "B", "section": "S", "pages": "1"}, "file and the heading"),
        ({"book": "B", "section": "S", "pages": None}, "about text"),
        ({"book": "B", "section": "S", "pages": 12, "file": "b.md", "heading": "S"}, "pages must be a string"),
    ],
)
def test_a_rule_index_refuses_a_spec_with_book_text_or_without_a_place_to_find_the_rule(spec, message):
    with pytest.raises(PluginError, match=message):
        Registry().add_rules({"test.bad": spec})


def test_a_rule_index_refuses_a_key_twice():
    registry = Registry()
    registry.add_rules({"test.toss": TEST_RULES["test.toss"]})

    with pytest.raises(PluginError, match="already in the rule index"):
        registry.add_rules({"test.toss": TEST_RULES["test.toss"]})


class DanglingPlugin:
    name = "dangling"
    kind = "generator"

    def register(self, registry):
        registry.add_outcomes("drip", [{"id": "wet", "label": "Wet", "tone": "bad"}], rule="test.nowhere")


def test_the_registry_refuses_a_plugin_that_cites_a_key_that_no_rule_index_holds():
    with pytest.raises(PluginError, match="'drip' cites rule 'test.nowhere'"):
        build_registry(["dangling"], {"dangling": DanglingPlugin})
