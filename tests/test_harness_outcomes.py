"""Tests for outcomes on mechanics cards (ADR 0009): a procedure registers its outcomes, and the engine checks each card."""
import pytest
from harness_fixtures import BUILTIN_PLUGINS, HAND_MADE_MAP, open_engine, TEST_RULES

from solo_roll.harness.campaign import create_campaign
from solo_roll.harness.engine import open_campaign
from solo_roll.harness.errors import PluginError
from solo_roll.rng import ScriptedDice

WREN = {"name": "Wren", "grit": {"value": 3, "max": 5}}


def fake_engine(tmp_path, dice):
    campaign = create_campaign(tmp_path / "c", ["fake"], HAND_MADE_MAP, "gate", party=[WREN])
    return open_engine(campaign, ScriptedDice(dice))


@pytest.mark.parametrize(
    ("roll", "outcome", "label", "tone"),
    [(6, "strong", "Strong hit", "good"), (3, "weak", "Weak hit", "mixed"), (1, "miss", "Miss", "bad")],
)
def test_the_fake_ruleset_roll_gets_each_of_its_three_outcomes(tmp_path, roll, outcome, label, tone):
    engine = fake_engine(tmp_path, [roll])

    [card] = engine.act({"type": "procedure", "name": "push", "inputs": {"member": "Wren"}})

    assert card["type"] == "mechanics"
    assert (card["outcome"], card["outcome_label"], card["tone"]) == (outcome, label, tone)
    assert card["rolls"] == [roll]
    assert "result" not in card


def test_the_fake_ruleset_card_names_the_range_of_each_outcome(tmp_path):
    engine = fake_engine(tmp_path, [4])

    [card] = engine.act({"type": "procedure", "name": "push", "inputs": {"member": "Wren"}})

    assert card["ranges"] == [
        {"outcome": "strong", "label": "Strong hit", "min": 5, "max": 6},
        {"outcome": "weak", "label": "Weak hit", "min": 3, "max": 4},
        {"outcome": "miss", "label": "Miss", "min": 1, "max": 2},
    ]


OPTIONAL = {"type": "string", "label": "Test input", "default": ""}


class LoosePlugin:
    """A generator whose `toss` card takes its procedure, outcome, tone and result from the command."""

    name = "loose"
    kind = "generator"

    def register(self, registry):
        registry.add_procedure(
            "toss", self._toss, label="Toss",
            inputs={"as": OPTIONAL, "outcome": OPTIONAL, "tone": OPTIONAL, "result": OPTIONAL},
            outcomes=[{"id": "heads", "label": "Heads", "tone": "good"}, {"id": "tails", "label": "Tails", "tone": "bad"}],
            rule="test.rule",
        )
        registry.add_outcomes("splash", [{"id": "wet", "label": "Wet", "tone": "bad"}], rule="test.rule")
        registry.add_rules(TEST_RULES)

    @staticmethod
    def _toss(state, command, ctx):
        inputs = command["inputs"]
        card = {"type": "mechanics", "procedure": inputs["as"] or "toss", "dice": "d2", "rolls": [1],
                "total": 1, "text": "Tossed."}
        for key in ("outcome", "tone", "result"):
            if inputs[key]:
                card[key] = inputs[key]
        return [card]


def toss(tmp_path, **inputs):
    root = create_campaign(tmp_path / "loose", ["ose", "loose"], HAND_MADE_MAP, "gate", [{"name": "Brannoc"}])
    engine = open_campaign(root, ScriptedDice([]), {**BUILTIN_PLUGINS, "loose": LoosePlugin})
    return engine.act({"type": "procedure", "name": "toss", "inputs": inputs})


def test_a_card_with_no_tone_gets_the_default_tone_of_its_outcome(tmp_path):
    [card] = toss(tmp_path, outcome="tails")

    assert (card["outcome"], card["outcome_label"], card["tone"]) == ("tails", "Tails", "bad")


def test_a_card_can_give_its_own_tone_for_this_roll(tmp_path):
    [card] = toss(tmp_path, outcome="heads", tone="bad")

    assert card["tone"] == "bad"


def test_a_card_can_name_outcomes_registered_for_a_step_that_is_not_a_procedure(tmp_path):
    [card] = toss(tmp_path, **{"as": "splash", "outcome": "wet"})

    assert (card["procedure"], card["outcome_label"], card["tone"]) == ("splash", "Wet", "bad")


@pytest.mark.parametrize(
    ("inputs", "message"),
    [
        ({"outcome": "edge"}, "outcome 'edge'"),
        ({}, "no outcome"),
        ({"outcome": "heads", "tone": "great"}, "tone 'great'"),
        ({"outcome": "heads", "result": "Heads up"}, "free result"),
        ({"as": "nowhere", "outcome": "heads"}, "registers no outcomes"),
    ],
)
def test_the_engine_refuses_a_card_with_an_outcome_its_procedure_did_not_register(tmp_path, inputs, message):
    root = create_campaign(tmp_path / "loose", ["ose", "loose"], HAND_MADE_MAP, "gate", [{"name": "Brannoc"}])
    engine = open_campaign(root, ScriptedDice([]), {**BUILTIN_PLUGINS, "loose": LoosePlugin})
    before = engine.state()

    with pytest.raises(PluginError, match=message):
        engine.act({"type": "procedure", "name": "toss", "inputs": inputs})

    assert engine.state() == before


def test_the_raw_log_line_of_a_card_names_its_outcome(tmp_path):
    engine = fake_engine(tmp_path, [4])

    engine.act({"type": "procedure", "name": "push", "inputs": {"member": "Wren"}})

    log = (engine.paths.raw_log(1)).read_text()
    assert "- Wren pushes on: rolled 4. Weak hit.\n" in log


@pytest.mark.parametrize(("change", "tone"), [("-1", "bad"), ("+1", "good")])
def test_a_hit_point_edit_of_a_member_is_bad_as_a_loss_and_good_as_a_gain(tmp_path, change, tone):
    campaign = create_campaign(tmp_path / "c", ["ose"], HAND_MADE_MAP, "gate",
                               party=[{"name": "Brannoc", "hp": {"value": 3, "max": 6}}])
    engine = open_engine(campaign)

    card = engine.act({"type": "edit", "who": "Brannoc", "change": "hp", "value": change, "reason": "A fall."})[0]

    assert (card["outcome"], card["outcome_label"], card["tone"]) == ("edit", "Referee edit", tone)


@pytest.mark.parametrize(
    ("outcomes", "message"),
    [
        ([], "no outcomes"),
        ([{"id": "x", "label": "X", "tone": "neutral"}], "tone 'neutral'"),
        ([{"id": "x", "label": "X", "tone": "good"}, {"id": "x", "label": "Y", "tone": "bad"}], "twice"),
        ([{"id": "x", "tone": "good"}], "needs an id and a label"),
    ],
)
def test_the_registry_refuses_a_bad_outcome_list(outcomes, message):
    from solo_roll.harness.registry import Registry

    with pytest.raises(PluginError, match=message):
        Registry().add_outcomes("roll", outcomes)
