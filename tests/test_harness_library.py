"""Tests for `harness.library.Library`: list, create and open campaigns in one folder."""
import pytest
from harness_fixtures import BUILTIN_PLUGINS

from solo_roll.harness.campaign import STATE_VERSION, CampaignPaths, load_json
from solo_roll.harness.errors import CampaignFileError, PluginError
from solo_roll.harness.library import Library
from solo_roll.rng import ScriptedDice
from solo_roll.harness.mapstate import active_map, party_area
from solo_roll.harness.plugins.flextale import open_exits

FIGHTER_ROLLS = [3, 3, 3, 4, 4, 4, 2, 2, 3, 5, 5, 4, 6, 5, 5, 3, 3, 4, 5]


class FakeModule:
    name = "tomb"
    kind = "module"

    def register(self, registry):
        pass


@pytest.fixture
def library(tmp_path):
    factories = {**BUILTIN_PLUGINS, "tomb": FakeModule}
    return Library(tmp_path / "campaigns", factories, dice=lambda: ScriptedDice(list(FIGHTER_ROLLS)))


def test_only_installed_plugins_are_offered_by_kind(library):
    assert library.installed() == {"ruleset": ["ose"], "generator": ["flextale"], "module": ["tomb"]}


def test_a_new_campaign_has_a_vault_a_referee_folder_and_an_empty_party(library):
    campaign_id = library.create("Tomb Delve", ruleset="ose", generators=["flextale"], module="tomb")

    paths = CampaignPaths(library.root / campaign_id)
    assert paths.vault.is_dir() and paths.referee.is_dir() and paths.state.exists()
    engine, _ = library.open(campaign_id)
    assert engine.state()["party"]["members"] == []
    assert open_exits(engine.state(), "start")
    assert library.campaigns() == [
        {"id": campaign_id, "name": "Tomb Delve", "plugins": ["ose", "flextale", "tomb"], "members": [], "session": 1}
    ]


@pytest.mark.parametrize(
    "args",
    [
        {"ruleset": "flextale", "generators": []},
        {"ruleset": "ose", "generators": ["ose"]},
        {"ruleset": "ose", "generators": [], "module": "flextale"},
        {"ruleset": "nope", "generators": []},
    ],
)
def test_a_plugin_of_the_wrong_kind_or_not_installed_is_refused(library, args):
    with pytest.raises(PluginError):
        library.create("Bad", **args)

    assert library.campaigns() == []


def test_a_new_campaign_saves_one_known_map_with_the_party_token_in_its_start_area(library):
    campaign_id = library.create("Delve", ruleset="ose", generators=[])

    state = load_json(CampaignPaths(library.root / campaign_id).state)
    assert state["version"] == STATE_VERSION
    assert list(state["maps"]) == [state["active_map"]]
    assert active_map(state)["fog"] == "known"
    assert party_area(state) == "start"
    assert active_map(state)["areas"]["start"]["fog"] == "explored"


def test_two_campaigns_cannot_share_a_name(library):
    library.create("Delve", ruleset="ose", generators=[])

    with pytest.raises(CampaignFileError):
        library.create("delve", ruleset="ose", generators=[])


def test_a_saved_campaign_opens_where_it_stopped(library):
    campaign_id = library.create("Delve", ruleset="ose", generators=[])
    engine, _ = library.open(campaign_id)
    engine.act({"type": "procedure", "name": "create_character",
                "inputs": {"class": "Fighter", "character_name": "Brannoc"}})

    reopened, _ = library.open(campaign_id)

    assert [m["name"] for m in reopened.state()["party"]["members"]] == ["Brannoc"]
    assert library.campaigns()[0]["members"] == ["Brannoc"]


def test_opening_an_unknown_campaign_is_refused(library):
    with pytest.raises(CampaignFileError):
        library.open("missing")
    with pytest.raises(CampaignFileError):
        library.open("../escape")


def test_the_fake_test_ruleset_is_not_listed_but_a_campaign_can_use_it_by_name(library):
    assert "fake" not in library.installed()["ruleset"]

    campaign_id = library.create("Proof", ruleset="fake", generators=[])

    engine, _ = library.open(campaign_id)
    assert [f["key"] for f in engine.field_specs()["member"]] == ["name", "grit", "pack"]
