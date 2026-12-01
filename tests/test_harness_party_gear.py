"""Tests for the party gear and the party coins: the `gear_found` event, party edits on the party sheet and by
the Referee, and the state note (ADR 0009).
"""
import pytest
from harness_fixtures import HAND_MADE_MAP, make_campaign, open_engine

from solo_roll.harness.campaign import create_campaign
from solo_roll.harness.engine import open_campaign
from solo_roll.harness.errors import IllegalActionError, PluginError
from solo_roll.harness.gear import gear_found
from solo_roll.rng import ScriptedDice


class CoinRuleset:
    name = "coins"
    kind = "ruleset"

    def register(self, registry):
        registry.add_member_fields(self, {"name": {"type": "string", "label": "Name", "edit": "free"}})
        registry.set_coins(self, {"gp": "Gold", "sp": "Silver"})


class FinderGenerator:
    """A generator that knows nothing of the party gear: its `find` command only returns a `gear_found` event."""

    name = "finder"
    kind = "generator"

    def register(self, registry):
        registry.add_command("find", lambda state, command, ctx: [gear_found(command["coins"], command["items"])])


def gear_engine(tmp_path, plugins=("coins", "finder")):
    campaign = create_campaign(
        tmp_path / "gear", plugins=list(plugins), map_data=HAND_MADE_MAP, start="gate", party=[{"name": "Wren"}],
    )
    return open_campaign(campaign, ScriptedDice([]), {"coins": CoinRuleset, "finder": FinderGenerator})


def party(engine):
    return engine.state()["party"]


def test_a_new_party_has_no_gear_and_zero_of_each_coin_of_the_ruleset(tmp_path):
    engine = gear_engine(tmp_path)
    assert party(engine)["gear"] == []
    assert party(engine)["coins"] == {"gp": 0, "sp": 0}


def test_a_plugin_adds_found_treasure_with_gear_found_and_the_engine_applies_it(tmp_path):
    engine = gear_engine(tmp_path)
    engine.act({"type": "find", "coins": {"gp": 12}, "items": [{"name": "Agate", "quantity": 2}]})
    events = engine.act({"type": "find", "coins": {"gp": 3, "sp": 5}, "items": [
        {"name": "Agate", "quantity": 1}, {"name": "Rope", "quantity": 1}]})

    assert party(engine)["coins"] == {"gp": 15, "sp": 5}
    assert party(engine)["gear"] == [{"name": "Agate", "quantity": 3}, {"name": "Rope", "quantity": 1}]
    assert events[0]["type"] == "gear_found"
    assert events[0]["text"] == "Found: 3 gp, 5 sp, Agate x1, Rope x1."


def test_the_party_sheet_lists_the_gear_and_the_ruleset_coins_as_correction_fields(tmp_path):
    specs = gear_engine(tmp_path).field_specs()["party"]
    assert [(s["key"], s["type"], s["edit"]) for s in specs] == [("gear", "list", "correction"), ("coins", "group", "correction")]
    assert [p["key"] for p in specs[1]["parts"]] == ["gp", "sp"]
    assert specs[0]["row_key"] == "name"


def test_the_player_edits_a_coin_on_the_party_sheet_with_a_player_edit_card(tmp_path):
    engine = gear_engine(tmp_path)
    events = engine.act({"type": "set_field", "who": "party", "field": "coins", "part": "gp", "value": 40})

    assert party(engine)["coins"] == {"gp": 40, "sp": 0}
    assert [(e["type"], e["outcome_label"]) for e in events] == [("mechanics", "Player edit")]
    assert events[0]["text"] == "Player edit. Party: Coins Gold 0 → 40"


def test_the_player_adds_changes_and_removes_a_gear_row_with_a_card_each(tmp_path):
    engine = gear_engine(tmp_path)
    added = engine.act({"type": "set_field", "who": "party", "field": "gear", "op": "add", "value": {"name": "Rope", "quantity": 1}})
    changed = engine.act({"type": "set_field", "who": "party", "field": "gear", "row": "Rope", "cell": "quantity", "value": 2})
    assert party(engine)["gear"] == [{"name": "Rope", "quantity": 2}]
    removed = engine.act({"type": "set_field", "who": "party", "field": "gear", "op": "remove", "row": "Rope"})

    assert party(engine)["gear"] == []
    assert [e[0]["outcome_label"] for e in (added, changed, removed)] == ["Player edit"] * 3
    assert changed[0]["text"] == "Player edit. Party: Party gear Rope Quantity 1 → 2"


def test_a_member_field_is_not_a_party_field(tmp_path):
    engine = gear_engine(tmp_path)
    with pytest.raises(IllegalActionError, match="party has no field 'name'"):
        engine.act({"type": "set_field", "who": "party", "field": "name", "value": "Crew"})


def test_a_member_cannot_take_the_name_party(tmp_path):
    engine = gear_engine(tmp_path)
    with pytest.raises(IllegalActionError, match="party"):
        engine.act({"type": "set_field", "who": "Wren", "field": "name", "value": "Party"})


def referee_edit(engine, change, value):
    return engine.act({"type": "edit", "who": "party", "change": change, "value": value, "reason": "Found in the crypt."},
                      actor="referee")


def test_the_referee_edit_adds_an_item_to_the_party_gear_with_its_card(tmp_path):
    engine = gear_engine(tmp_path)
    events = referee_edit(engine, "add_item", "silver chalice")

    assert party(engine)["gear"] == [{"name": "silver chalice", "quantity": 1}]
    assert events[0]["outcome_label"] == "Referee edit"
    assert events[0]["text"] == "The party gains silver chalice. Reason: Found in the crypt."
    assert (events[1]["type"], events[1]["side"]) == ("item_added", "party")


def test_the_referee_edit_removes_an_item_from_the_party_gear(tmp_path):
    engine = gear_engine(tmp_path)
    referee_edit(engine, "add_item", "rope")
    referee_edit(engine, "remove_item", "rope")
    assert party(engine)["gear"] == []
    with pytest.raises(IllegalActionError, match="no rope"):
        referee_edit(engine, "remove_item", "rope")


def test_the_referee_edit_changes_the_party_coins(tmp_path):
    engine = gear_engine(tmp_path)
    referee_edit(engine, "coins", "+30 gp")
    events = referee_edit(engine, "coins", "-5 gp")

    assert party(engine)["coins"] == {"gp": 25, "sp": 0}
    assert events[0]["text"] == "The party loses 5 gp. Reason: Found in the crypt."
    with pytest.raises(IllegalActionError, match="only 25 gp"):
        referee_edit(engine, "coins", "-26 gp")
    with pytest.raises(IllegalActionError, match="no coin 'zz'"):
        referee_edit(engine, "coins", "+1 zz")


def test_the_party_takes_no_hp_condition_or_light_edit(tmp_path):
    engine = gear_engine(tmp_path)
    for change, value in (("hp", "-1"), ("condition", "tired")):
        with pytest.raises(IllegalActionError, match=f"the party takes only .*, not {change}"):
            referee_edit(engine, change, value)
    lit = open_engine(make_campaign(tmp_path / "lit"))
    with pytest.raises(IllegalActionError, match="the party takes only .*, not light"):
        referee_edit(lit, "light", "torch")


def test_coins_is_an_edit_only_for_the_party(tmp_path):
    engine = gear_engine(tmp_path)
    with pytest.raises(IllegalActionError, match="party"):
        engine.act({"type": "edit", "who": "Wren", "change": "coins", "value": "+1 gp", "reason": "x"}, actor="referee")


def test_the_state_note_shows_the_party_gear_and_coins(tmp_path):
    engine = gear_engine(tmp_path)
    engine.act({"type": "find", "coins": {"gp": 12}, "items": [{"name": "Agate", "quantity": 2}, {"name": "Rope", "quantity": 1}]})

    note = engine.paths.state_note.read_text()
    assert "## Party gear\n\nCoins: 12 gp, 0 sp\n- Agate x2\n- Rope x1\n" in note


def test_only_the_ruleset_names_the_coins(tmp_path):
    from solo_roll.harness.registry import Registry

    with pytest.raises(PluginError, match="only the ruleset"):
        Registry().set_coins(FinderGenerator(), {"gp": "Gold"})


def test_a_ruleset_party_field_cannot_take_the_key_of_the_engine_gear(tmp_path):
    class Squatter(CoinRuleset):
        def register(self, registry):
            registry.add_party_fields(self, {"gear": {"type": "text", "label": "Gear", "edit": "free"}})

    campaign = create_campaign(tmp_path / "s", ["squat"], HAND_MADE_MAP, "gate", party=[])
    with pytest.raises(PluginError, match="engine owns the party field 'gear'"):
        open_campaign(campaign, ScriptedDice([]), {"squat": Squatter})
