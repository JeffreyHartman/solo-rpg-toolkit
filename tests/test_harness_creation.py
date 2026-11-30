"""Tests for the creation procedure: the ruleset marks one procedure, and the engine describes its form (ADR 0009)."""
import pytest
from harness_fixtures import HAND_MADE_MAP, open_engine

from solo_roll.harness.campaign import create_campaign
from solo_roll.harness.errors import PluginError
from solo_roll.harness.registry import Registry


class Ruleset:
    name = "rules"
    kind = "ruleset"


class Generator:
    name = "oracle"
    kind = "generator"


def make(state, command, ctx):
    return []


def test_the_engine_describes_the_creation_form_from_the_procedure_inputs(tmp_path):
    campaign = create_campaign(tmp_path / "c", ["fake"], HAND_MADE_MAP, "gate", party=[])

    form = open_engine(campaign).creation_form()

    assert form == {
        "procedure": "make_character",
        "label": "Make a character",
        "inputs": [{"name": "character_name", "type": "string", "label": "Name", "required": True}],
    }


def test_a_campaign_with_no_creation_procedure_has_no_creation_form(tmp_path):
    campaign = create_campaign(tmp_path / "c", [], HAND_MADE_MAP, "gate", party=[])

    assert open_engine(campaign).creation_form() is None


def test_only_the_ruleset_marks_a_creation_procedure_and_only_once():
    registry = Registry()
    registry.add_procedure("make", make, inputs={})

    with pytest.raises(PluginError, match="ruleset"):
        registry.set_creation_procedure(Generator(), "make")
    registry.set_creation_procedure(Ruleset(), "make")
    with pytest.raises(PluginError):
        registry.set_creation_procedure(Ruleset(), "make")


def test_the_creation_procedure_must_be_registered():
    with pytest.raises(PluginError, match="no procedure"):
        Registry().set_creation_procedure(Ruleset(), "make")


def test_the_fake_creation_procedure_adds_a_member_with_its_track(tmp_path):
    campaign = create_campaign(tmp_path / "c", ["fake"], HAND_MADE_MAP, "gate", party=[])
    engine = open_engine(campaign)

    engine.act({"type": "procedure", "name": "make_character", "inputs": {"character_name": "Wren"}})

    assert engine.state()["party"]["members"] == [{"name": "Wren", "grit": {"value": 3, "max": 3}, "pack": []}]
