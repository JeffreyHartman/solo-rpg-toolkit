"""Tests for field specs: a plugin describes the fields of a party member, the party, and its campaign data as data (ADR 0009)."""
import pytest

from solo_roll.harness.errors import PluginError
from solo_roll.harness.registry import Registry


class Ruleset:
    name = "rules"
    kind = "ruleset"


class Generator:
    name = "oracle"
    kind = "generator"


HP = {"type": "track", "label": "Hit points", "edit": "correction", "min": 0, "card": True}


def test_a_ruleset_registers_member_fields_in_order_with_their_edit_kinds():
    registry = Registry()

    registry.add_member_fields(Ruleset(), {
        "name": {"type": "string", "label": "Name", "edit": "correction"},
        "hp": HP,
        "luck": {"type": "integer", "label": "Luck", "edit": "derived"},
    })

    assert [(f.key, f.type, f.edit, f.card) for f in registry.member_fields] == [
        ("name", "string", "correction", False),
        ("hp", "track", "correction", True),
        ("luck", "integer", "derived", False),
    ]


def test_a_field_spec_with_no_edit_kind_is_refused():
    with pytest.raises(PluginError, match="edit kind"):
        Registry().add_member_fields(Ruleset(), {"hp": {"type": "integer", "label": "Hit points"}})


@pytest.mark.parametrize(
    ("spec", "problem"),
    [
        ({"type": "integer", "label": "Luck", "edit": "sometimes"}, "edit kind 'sometimes'"),
        ({"type": "number", "label": "Luck", "edit": "free"}, "type 'number'"),
        ({"type": "choice", "label": "Class", "edit": "free"}, "needs choices"),
        ({"type": "group", "label": "Abilities", "edit": "free"}, "needs parts"),
        ({"type": "track", "label": "Hit points", "edit": "free"}, "needs an integer min"),
        ({"type": "integer", "label": "Luck", "edit": "free", "colour": "red"}, "unknown keys colour"),
        ({"type": "integer", "edit": "free"}, "needs a label"),
        ({"type": "list", "label": "Pack", "edit": "free", "fields": {"name": {"type": "string", "label": "Item"}}}, "needs a row_key"),
        ({"type": "list", "label": "Pack", "edit": "free", "row_key": "id", "fields": {"name": {"type": "string", "label": "Item"}}}, "needs a row_key"),
        ({"type": "list", "label": "Pack", "edit": "free", "row_key": "name"}, "needs fields"),
        ({"type": "list", "label": "Pack", "edit": "free", "row_key": "name", "fields": {
            "name": {"type": "string", "label": "Item"}, "stats": {"type": "group", "label": "Stats", "parts": {"A": "A"}}}}, "sub-field 'stats': unknown keys parts"),
        ({"type": "list", "label": "Pack", "edit": "free", "row_key": "name", "fields": {
            "name": {"type": "string", "label": "Item"}, "bag": {"type": "list", "label": "Bag"}}}, "sub-field 'bag': type 'list'"),
        ({"type": "list", "label": "Pack", "edit": "free", "row_key": "name", "fields": {
            "name": {"type": "string", "label": "Item", "edit": "free"}}}, "sub-field 'name': unknown keys edit"),
        ({"type": "list", "label": "Pack", "edit": "free", "row_key": "wear", "fields": {
            "wear": {"type": "track", "label": "Wear", "min": 0}}}, "row key 'wear' must be a string or an integer"),
    ],
    ids=["unknown edit kind", "unknown type", "choice with no choices", "group with no parts",
         "track with no minimum", "unknown key", "no label", "list with no row key", "row key not a sub-field",
         "list with no sub-fields", "group in a row", "list in a row", "edit kind on a sub-field", "track as the row key"],
)
def test_a_malformed_field_spec_is_refused(spec, problem):
    with pytest.raises(PluginError, match=problem):
        Registry().add_member_fields(Ruleset(), {"luck": spec})


def test_only_the_ruleset_defines_member_and_party_fields():
    registry = Registry()

    with pytest.raises(PluginError, match="ruleset"):
        registry.add_member_fields(Generator(), {"hp": HP})
    with pytest.raises(PluginError, match="ruleset"):
        registry.add_party_fields(Generator(), {"hp": HP})


def test_member_fields_are_registered_once():
    registry = Registry()
    registry.add_member_fields(Ruleset(), {"hp": HP})

    with pytest.raises(PluginError, match="already registered"):
        registry.add_member_fields(Ruleset(), {"hp": HP})


def test_any_plugin_defines_campaign_fields_under_its_own_name():
    registry = Registry()

    registry.add_campaign_fields(Generator(), {"chaos": {"type": "track", "label": "Chaos factor", "edit": "free", "min": 1}})

    [chaos] = registry.campaign_fields
    assert (chaos.plugin, chaos.key, chaos.type) == ("oracle", "chaos", "track")


def test_a_field_spec_reads_as_json_with_only_the_keys_of_its_type():
    registry = Registry()
    registry.add_member_fields(Ruleset(), {
        "hp": HP,
        "class": {"type": "choice", "label": "Class", "edit": "correction", "choices": ["Knight", "Sage"]},
        "scores": {"type": "group", "label": "Scores", "edit": "correction", "parts": {"STR": "Strength", "WIT": "Wit"}},
    })

    assert [f.as_json() for f in registry.member_fields] == [
        {"key": "hp", "type": "track", "label": "Hit points", "edit": "correction", "card": True, "min": 0,
         "max_derived": False},
        {"key": "class", "type": "choice", "label": "Class", "edit": "correction", "card": False,
         "choices": ["Knight", "Sage"]},
        {"key": "scores", "type": "group", "label": "Scores", "edit": "correction", "card": False,
         "parts": [{"key": "STR", "label": "Strength"}, {"key": "WIT", "label": "Wit"}]},
    ]


def test_the_ose_ruleset_describes_the_character_sheet_with_hit_points_as_a_track():
    from harness_fixtures import BUILTIN_PLUGINS

    from solo_roll.harness.registry import build_registry

    fields = {f.key: f for f in build_registry(["ose"], BUILTIN_PLUGINS).member_fields}

    assert {"name", "class", "level", "abilities", "saves", "ac", "hp"} <= set(fields)
    assert "max_hp" not in fields
    assert (fields["hp"].type, fields["hp"].min) == ("track", 0)
    assert [k for k, _ in fields["abilities"].parts] == ["STR", "INT", "WIS", "DEX", "CON", "CHA"]
    assert {k for k, f in fields.items() if f.card} == {"class", "level", "hp", "ac", "abilities"}


def test_the_fake_test_ruleset_has_one_track_on_its_character_card_and_one_list():
    from harness_fixtures import BUILTIN_PLUGINS

    from solo_roll.harness.registry import build_registry

    fields = build_registry(["fake"], BUILTIN_PLUGINS).member_fields

    assert [f.as_json() for f in fields] == [
        {"key": "name", "type": "string", "label": "Name", "edit": "free", "card": False},
        {"key": "grit", "type": "track", "label": "Grit", "edit": "correction", "card": True, "min": 0,
         "max_derived": False, "roll": {"procedure": "push", "member": "member"}},
        {"key": "pack", "type": "list", "label": "Pack", "edit": "correction", "card": False, "row_key": "name",
         "fields": [
             {"key": "name", "type": "string", "label": "Item", "edit": "correction", "card": False},
             {"key": "count", "type": "integer", "label": "Count", "edit": "correction", "card": False},
             {"key": "wear", "type": "track", "label": "Wear", "edit": "correction", "card": False, "min": 0,
              "max_derived": False},
         ]},
    ]


def test_the_engine_lists_the_field_specs_as_json_by_owner(tmp_path):
    from harness_fixtures import HAND_MADE_MAP, open_engine

    from solo_roll.harness.campaign import create_campaign

    campaign = create_campaign(tmp_path / "c", ["fake"], HAND_MADE_MAP, "gate", party=[])

    specs = open_engine(campaign).field_specs()

    assert [f["key"] for f in specs["member"]] == ["name", "grit", "pack"]
    assert [f["key"] for f in specs["party"]] == ["gear"]  # the engine's gear; the fake ruleset names no coins
    assert specs["campaign"] == [] and specs["combat"] == []


def test_the_ruleset_adds_combat_columns_as_list_sub_fields_that_are_derived():
    registry = Registry()
    registry.add_combat_fields(Ruleset(), {"hp": {"type": "track", "label": "HP", "min": 0},
                                           "status": {"type": "choice", "label": "Status", "choices": ["up", "down"]}})

    assert [(f.key, f.type, f.edit) for f in registry.combat_fields] == [("hp", "track", "derived"), ("status", "choice", "derived")]


@pytest.mark.parametrize(("specs", "problem"), [
    ({"out": {"type": "boolean", "label": "Out"}}, "column of the engine's combat frame"),
    ({"hp": {"type": "track", "label": "HP", "min": 0, "edit": "free"}}, "sub-field 'hp': unknown keys edit"),
    ({"gear": {"type": "list", "label": "Gear"}}, "sub-field 'gear': type 'list'"),
])
def test_a_combat_column_that_reuses_a_frame_key_or_is_not_a_row_field_is_refused(specs, problem):
    with pytest.raises(PluginError, match=problem):
        Registry().add_combat_fields(Ruleset(), specs)


def test_only_the_ruleset_adds_combat_columns():
    with pytest.raises(PluginError, match="ruleset"):
        Registry().add_combat_fields(Generator(), {"hp": {"type": "integer", "label": "HP"}})


@pytest.mark.parametrize("ruleset", ["ose", "fake"])
def test_a_member_name_is_a_free_field(ruleset):
    from harness_fixtures import BUILTIN_PLUGINS

    from solo_roll.harness.registry import build_registry

    fields = {f.key: f for f in build_registry([ruleset], BUILTIN_PLUGINS).member_fields}

    assert fields["name"].edit == "free"
