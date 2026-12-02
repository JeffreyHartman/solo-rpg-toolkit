"""Tests for narrative combat: a combat encounter starts a fight that runs through engine procedures.

Every table here is a small fake written in `tmp_path`; the dice are scripted.
"""
import json

import pytest

from flextale_fakes import DEFAULT_TABLES, MAP, enter, write_tables
from solo_roll.harness.campaign import create_campaign
from solo_roll.harness.engine import open_campaign
from solo_roll.harness.errors import DerivedFieldError, FlextaleDataError, IllegalActionError
from solo_roll.harness.plugins.flextale import FlextalePlugin
from solo_roll.harness.plugins.ose import OsePlugin
from solo_roll.rng import ScriptedDice

BESTIARY = {
    "goblin": {"hd": 1, "ac": 6, "thac0": 19, "damage": "1d6"},
    "ogre": {"hd": 4, "ac": 5, "thac0": 16, "damage": "1d10"},
}
AI_ACTION = [(1, 10, "Attack the nearest"), (11, 15, "Maneuver for position"), (16, 19, "Defend"), (20, 20, "Flee")]
AI_TARGET = [(1, 10, "Closest foe"), (11, 20, "Weakest foe")]
TABLES = {**DEFAULT_TABLES, "simple-ai-action": AI_ACTION, "simple-ai-target": AI_TARGET}
BRANNOC = {"name": "Brannoc", "class": "Fighter", "level": 1, "hp": {"value": 6, "max": 6}, "ac": 5,
           "abilities": {"STR": 14, "DEX": 12}, "saves": {"breath": 15, "death": 12}}

# the first entry to a hall: encounter d20 (combat), combat table d20 (goblins).
TO_COMBAT = [16, 1]
# goblin hit points (1d8 each), then initiative d6: party, monsters.
GOBLIN_HP = [4, 3]
PARTY_FIRST = [5, 2]
MONSTERS_FIRST = [2, 5]


class AmbushPlugin:
    """A test generator whose `ambush` command sends a combat encounter of `monsters`, which OSE answers."""

    name = "ambush"
    kind = "generator"

    def register(self, registry):
        registry.add_command("ambush", lambda state, command, ctx: [
            {"type": "combat_encounter", "area": "start", "outcome": None, "monsters": command["monsters"],
             "text": "An ambush."}])
        registry.add_command("rout", rout)


def rout(state, command, ctx):
    """Set every row of the fight out directly, as a ruleset may, with no engine helper."""
    for row in state["combat"]["rows"]:
        row["out"] = True
    return [{"type": "routed", "text": "The foes scatter."}]


def make(tmp_path, rolls, drop=(), party=None, rules=frozenset(), tables=TABLES):
    data = tmp_path / "data"
    write_tables(data, tables, drop)
    (data / "bestiary.json").write_text(json.dumps(BESTIARY))
    root = create_campaign(tmp_path / "campaign", ["ose", "flextale", "ambush"], MAP, "start",
                           [dict(BRANNOC)] if party is None else party, settings={"ose": {rule: "on" for rule in rules}})
    factories = {"ose": lambda: OsePlugin(data_dir=data, wandering=None), "flextale": lambda: FlextalePlugin(data),
                 "ambush": AmbushPlugin}
    return open_campaign(root, ScriptedDice(rolls), factories)


def start(tmp_path, tail, drop=(), party=None, rules=frozenset()):
    engine = make(tmp_path, TO_COMBAT + GOBLIN_HP + tail, drop=drop, party=party, rules=rules)
    events = enter(engine)
    return engine, events


def attack(engine, target="m1", member="Brannoc"):
    return engine.act({"type": "procedure", "name": "attack", "inputs": {"member": member, "monster": target}})


def types(events):
    return [e["type"] for e in events]


def rows(engine):
    return engine.state()["combat"]["rows"]


def ose(engine):
    return engine.state()["combat"]["plugins"]["ose"]


def test_a_combat_encounter_starts_a_fight_in_the_engine_frame(tmp_path):
    engine, events = start(tmp_path, PARTY_FIRST)
    combat = engine.state()["combat"]
    [token] = group_tokens(engine)
    assert (combat["map"], combat["round"], combat["phase_label"]) == (engine.state()["active_map"], 1, "party acts")
    assert [(r["id"], r["name"], r["token"], r["out"], r["hp"], r["status"]) for r in combat["rows"]] == [
        ("m1", "goblin", token["id"], False, {"value": 4, "max": 4}, "alive"),
        ("m2", "goblin", token["id"], False, {"value": 3, "max": 3}, "alive")]
    assert (ose(engine)["phase"], ose(engine)["first"], ose(engine)["stats"]["m1"]["ac"]) == ("party", "party", 6)
    assert {"combat_started", "phase_changed"} <= set(types(events))
    initiative = next(e for e in events if e.get("procedure") == "initiative")
    assert initiative["rolls"] == [5, 2]
    assert engine.state()["encounter"]["current"]["outcomes"][0]["status"] == "started"


def test_attack_actions_come_before_move_actions_in_a_fight(tmp_path):
    engine, _ = start(tmp_path, PARTY_FIRST)
    ids = [a["id"] for a in engine.available_actions()]
    attacks = [n for n, i in enumerate(ids) if i.startswith("attack:")]
    moves = [n for n, i in enumerate(ids) if i.startswith("move:")]
    assert attacks and moves
    assert attacks == list(range(attacks[0], attacks[0] + len(attacks)))
    assert attacks[0] == 0 and attacks[-1] < moves[0]


def test_an_unlisted_monster_gets_a_generic_stat_block(tmp_path):
    tables = {**TABLES, "combat-encounter-a": [(1, 20, "A fake wisp")]}
    data = tmp_path / "data"
    write_tables(data, tables)
    root = create_campaign(tmp_path / "c", ["ose", "flextale"], MAP, "start", [dict(BRANNOC)])
    factories = {"ose": lambda: OsePlugin(data_dir=data, wandering=None), "flextale": lambda: FlextalePlugin(data)}
    engine = open_campaign(root, ScriptedDice(TO_COMBAT + [4] + PARTY_FIRST), factories)
    enter(engine)
    [monster] = rows(engine)
    stats = ose(engine)["stats"]["m1"]
    assert (monster["name"], stats["ac"], stats["damage"], stats["generic"]) == ("fake wisp", 9, "1d6", True)


def test_a_full_fight_runs_to_victory_through_the_engine(tmp_path):
    tail = PARTY_FIRST + [
        15, 4,        # attack m1: needs 13, rolls 15, damage 4+1 kills the 4 hp goblin
        1, 1, 10,     # m2 acts: attack, closest foe, rolls 10 against need 14: miss
        5, 2,         # round 2 initiative: party first
        18, 2,        # attack m2: needs 13, rolls 18, damage 2+1 kills the 3 hp goblin
    ]
    engine, _ = start(tmp_path, tail)
    first = attack(engine)
    assert types(first).count("mechanics") == 6  # attack, damage, ai action, ai target, goblin attack, initiative
    assert (rows(engine)[0]["status"], rows(engine)[0]["out"]) == ("dead", True)
    assert engine.state()["combat"]["round"] == 2
    assert [e["round"] for e in first if e["type"] == "round_started"] == [2]
    assert [e.get("fold") for e in first if e.get("procedure") == "simple-ai-target"] == [True]
    assert not any(e.get("fold") for e in first if e.get("procedure") == "simple-ai-action")
    last = attack(engine, "m2")
    assert "combat_ended" in types(last)
    state = engine.state()
    assert state["combat"] is None
    assert state["encounter"]["current"]["outcomes"][0]["status"] == "resolved"
    assert state["party"]["members"][0]["hp"] == {"value": 6, "max": 6}
    assert any(e["type"] == "combat_ended" and e["result"] == "victory" for e in last)


def test_the_attack_target_number_comes_from_thac0_and_armor_class(tmp_path):
    engine, _ = start(tmp_path, PARTY_FIRST + [15, 4, 1, 1, 10, 5, 2])
    card = next(e for e in attack(engine) if e.get("procedure") == "attack")
    assert card["target"]["value"] == 13
    assert "AC 6" in card["target"]["source"]
    assert card["outcome"] == "hit"


def test_the_damage_card_of_a_hit_has_no_target_number(tmp_path):
    engine, _ = start(tmp_path, PARTY_FIRST + [15, 4, 1, 1, 10, 5, 2])
    card = next(e for e in attack(engine) if e.get("procedure") == "damage")
    assert "target" not in card


def test_a_miss_does_no_damage(tmp_path):
    engine, _ = start(tmp_path, PARTY_FIRST + [11, 1, 1, 10, 1, 1, 10, 5, 2])
    events = attack(engine)
    assert rows(engine)[0]["hp"]["value"] == 4
    assert not any(e["type"] == "damage" and e["target"] == "m1" for e in events)


def test_monsters_that_win_initiative_act_first_and_hurt_through_the_engine(tmp_path):
    tail = MONSTERS_FIRST + [
        1, 1, 15, 4,   # m1: attack, closest, rolls 15 against need 14: hits for 4
        1, 1, 3,       # m2: attack, closest, misses
    ]
    engine, events = start(tmp_path, tail)
    state = engine.state()
    assert state["party"]["members"][0]["hp"] == {"value": 2, "max": 6}
    assert (state["combat"]["plugins"]["ose"]["phase"], state["combat"]["phase_label"]) == ("party", "party acts")
    assert any(e["type"] == "damage" and e["target"] == "Brannoc" and e["hp"] == 2 for e in events)


def test_the_party_loses_when_every_member_is_down(tmp_path):
    party = [{**BRANNOC, "hp": {"value": 3, "max": 6}}]
    engine = make(tmp_path, TO_COMBAT + GOBLIN_HP + MONSTERS_FIRST + [1, 1, 20, 6], party=party)
    events = enter(engine)
    state = engine.state()
    assert state["party"]["members"][0]["hp"]["value"] == 0
    assert state["combat"] is None
    assert any(e["type"] == "combat_ended" and e["result"] == "defeat" for e in events)


def test_a_monster_that_flees_leaves_the_fight_and_the_last_one_ends_it(tmp_path):
    tail = MONSTERS_FIRST + [20, 20]  # both goblins roll Flee
    engine, events = start(tmp_path, tail)
    assert engine.state()["combat"] is None
    assert any(e["type"] == "combat_ended" and e["result"] == "victory" for e in events)


def test_a_non_attack_action_changes_nothing_but_is_reported(tmp_path):
    engine, events = start(tmp_path, MONSTERS_FIRST + [12, 17, 5, 2])
    acts = [e for e in events if e["type"] == "monster_acted"]
    assert [a["action"] for a in acts] == ["Maneuver for position", "Defend"]
    assert engine.state()["party"]["members"][0]["hp"]["value"] == 6


def test_a_missing_ai_target_table_raises_the_typed_error_and_changes_nothing(tmp_path):
    engine = make(tmp_path, TO_COMBAT + GOBLIN_HP + MONSTERS_FIRST + [1], drop=("simple-ai-target",))
    # The move itself fails: the fight cannot start without the table.
    before = engine.state()
    with pytest.raises(FlextaleDataError, match="simple-ai-target"):
        enter(engine)
    assert engine.state() == before


def test_available_actions_list_attacks_in_the_party_phase_only(tmp_path):
    engine, _ = start(tmp_path, PARTY_FIRST + [11, 1, 1, 10, 1, 1, 10, 5, 2])
    labels = [a["label"] for a in engine.available_actions() if a["command"].get("name") == "attack"]
    assert labels == ["Brannoc attacks goblin m1 (4 HP)", "Brannoc attacks goblin m2 (3 HP)"]


def test_an_attack_outside_the_party_phase_or_on_a_dead_monster_is_refused(tmp_path):
    engine, _ = start(tmp_path, PARTY_FIRST + [15, 4, 1, 1, 10, 5, 2])
    attack(engine)
    with pytest.raises(IllegalActionError, match="dead"):
        attack(engine, "m1")
    with pytest.raises(IllegalActionError, match="no monster"):
        attack(engine, "m9")


def test_a_special_action_uses_the_members_turn(tmp_path):
    engine, events = start(tmp_path, PARTY_FIRST + [1, 1, 10, 1, 1, 10, 5, 2])
    result = engine.act({"type": "procedure", "name": "special_action",
                         "inputs": {"member": "Brannoc", "description": "Kicks over the brazier"}})
    assert any(e["type"] == "special_action" for e in result)
    assert engine.state()["combat"]["round"] == 2


def test_a_renamed_member_who_has_acted_cannot_act_again_this_round(tmp_path):
    engine, _ = start(tmp_path, PARTY_FIRST + [11], party=[dict(BRANNOC), {**BRANNOC, "name": "Aldo"}])
    attack(engine)

    engine.act({"type": "set_field", "who": "Brannoc", "field": "name", "value": "Bran"})

    assert ose(engine)["acted"] == ["Bran"]
    with pytest.raises(IllegalActionError, match="already acted"):
        attack(engine, member="Bran")


def test_movement_is_refused_during_combat(tmp_path):
    engine, _ = start(tmp_path, PARTY_FIRST)
    with pytest.raises(IllegalActionError, match="combat"):
        engine.act({"type": "move", "to": "start"})


def test_the_referee_proposal_of_an_attack_waits_for_the_player(tmp_path):
    engine, _ = start(tmp_path, PARTY_FIRST + [15, 4, 1, 1, 10, 5, 2])
    proposed = engine.act({"type": "propose", "procedure": "attack", "reason": "He lunges",
                           "inputs": {"member": "Brannoc", "monster": "m1"}}, actor="referee")
    assert types(proposed) == ["proposal"]
    assert rows(engine)[0]["hp"]["value"] == 4
    engine.act({"type": "answer_proposal", "id": "p1", "answer": "confirm"})
    assert rows(engine)[0]["hp"]["value"] == 0


def test_a_monster_ai_procedure_runs_as_auto(tmp_path):
    engine, _ = start(tmp_path, PARTY_FIRST)
    levels = {p["name"]: p["confirm"] for p in engine.procedures()}
    assert levels["simple_ai"] == "auto"
    assert levels["initiative"] == "auto"
    assert levels["attack"] == "confirm"


def test_a_defeat_logs_combat_ended_after_the_monsters_act_and_nothing_after_it(tmp_path):
    party = [{**BRANNOC, "hp": {"value": 3, "max": 6}}]
    engine = make(tmp_path, TO_COMBAT + GOBLIN_HP + MONSTERS_FIRST + [1, 1, 20, 6], party=party)
    events = enter(engine)
    ended = next(i for i, e in enumerate(events) if e["type"] == "combat_ended")
    assert not any(e["type"] == "phase_changed" for e in events[ended:])


def test_a_fight_with_no_standing_member_is_refused_and_changes_nothing(tmp_path):
    engine = make(tmp_path, TO_COMBAT + GOBLIN_HP + MONSTERS_FIRST + [1, 1], party=[])
    before = engine.state()
    with pytest.raises(IllegalActionError, match="standing"):
        enter(engine)
    assert engine.state() == before


def test_exploring_takes_a_dungeon_turn(tmp_path):
    engine, events = start(tmp_path, PARTY_FIRST)
    assert "turn" in types(events)
    assert engine.state()["dungeon"]["turn"] == 1


def test_a_monster_attack_uses_the_targets_armor_class_and_names_it(tmp_path):
    party = [{**BRANNOC, "ac": 3}]
    engine = make(tmp_path, TO_COMBAT + GOBLIN_HP + MONSTERS_FIRST + [1, 1, 20, 1, 1, 1, 3], party=party)
    events = enter(engine)
    card = next(e for e in events if e.get("procedure") == "monster_attack")
    assert card["target"]["value"] == 16
    assert "Brannoc's AC 3" in card["target"]["source"]


ASCENDING = frozenset({"ascending_ac"})
VARIABLE = frozenset({"variable_weapon_damage"})
# Goblin AC 6 is ascending AC 13; a level 1 attacker has attack bonus +0 and STR 14 adds 1.


def test_ascending_ac_hits_at_the_ascending_target_and_names_the_rule(tmp_path):
    engine, _ = start(tmp_path, PARTY_FIRST + [12, 4, 1, 1, 10, 5, 2], rules=ASCENDING)
    card = next(e for e in attack(engine) if e.get("procedure") == "attack")
    assert card["target"]["value"] == 13
    assert card["outcome"] == "hit"
    assert card["total"] == 13
    assert "ascending AC 13" in card["target"]["source"]
    assert "attack bonus +0" in card["target"]["source"]
    assert card["cite"]["rule"] == "ose.ascending_ac"


def test_ascending_ac_misses_one_below_the_target(tmp_path):
    engine, _ = start(tmp_path, PARTY_FIRST + [11, 1, 1, 10, 1, 1, 10, 5, 2], rules=ASCENDING)
    card = next(e for e in attack(engine) if e.get("procedure") == "attack")
    assert card["outcome"] == "miss"
    assert card["total"] == 12


def test_ascending_attack_bonus_comes_from_thac0(tmp_path):
    party = [{**BRANNOC, "thac0": 17}]
    engine, _ = start(tmp_path, PARTY_FIRST + [10, 4, 1, 1, 10, 5, 2], party=party, rules=ASCENDING)
    card = next(e for e in attack(engine) if e.get("procedure") == "attack")
    assert card["total"] == 13
    assert card["outcome"] == "hit"
    assert "attack bonus +2" in card["target"]["source"]


def test_a_monster_attack_uses_the_ascending_ac_of_the_target(tmp_path):
    party = [{**BRANNOC, "ac": 3}]
    engine = make(tmp_path, TO_COMBAT + GOBLIN_HP + MONSTERS_FIRST + [1, 1, 16, 1, 1, 1, 3], party=party, rules=ASCENDING)
    events = enter(engine)
    card = next(e for e in events if e.get("procedure") == "monster_attack")
    assert card["target"]["value"] == 16
    assert "ascending AC 16" in card["target"]["source"]
    assert card["cite"]["rule"] == "ose.ascending_ac"
    assert card["outcome"] == "hit"


def test_a_weapon_die_is_rolled_with_variable_weapon_damage(tmp_path):
    party = [{**BRANNOC, "weapon": {"name": "sword", "damage": "1d8"}}]
    engine, _ = start(tmp_path, PARTY_FIRST + [15, 8, 1, 1, 10, 5, 2], party=party, rules=VARIABLE)
    events = attack(engine)
    card = next(e for e in events if e.get("procedure") == "damage")
    assert card["dice"] == "1d8"
    assert card["rolls"] == [8]
    assert "default" not in card["text"]


def test_no_weapon_data_rolls_the_default_die_and_the_card_says_so(tmp_path):
    engine, _ = start(tmp_path, PARTY_FIRST + [15, 4, 1, 1, 10, 5, 2], rules=VARIABLE)
    card = next(e for e in attack(engine) if e.get("procedure") == "damage")
    assert card["dice"] == "1d6"
    assert "default" in card["text"]


def test_without_the_rule_a_weapon_die_is_ignored(tmp_path):
    party = [{**BRANNOC, "weapon": {"name": "sword", "damage": "1d8"}}]
    engine, _ = start(tmp_path, PARTY_FIRST + [15, 4, 1, 1, 10, 5, 2], party=party)
    card = next(e for e in attack(engine) if e.get("procedure") == "damage")
    assert card["dice"] == "1d6"


def test_the_cards_name_the_strength_modifier_in_descending_ac(tmp_path):
    engine, _ = start(tmp_path, PARTY_FIRST + [12, 4, 1, 1, 10, 5, 2])
    events = attack(engine)
    card = next(e for e in events if e.get("procedure") == "attack")
    damage = next(e for e in events if e.get("procedure") == "damage")
    assert card["target"]["value"] == 13
    assert card["target"]["source"] == "OSE attack throw: THAC0 19, STR +1 vs AC 6"
    assert card["rolls"] == [12]
    assert card["total"] == 13
    assert card["outcome"] == "hit"
    assert "rolled 13 (12, STR +1)" in card["text"]
    assert damage["rolls"] == [4]
    assert damage["total"] == 5
    assert "(1d6+1 STR)" in damage["text"]
    assert damage["detail"] == "1d6, STR +1, at least 1"
    assert damage["cite"]["rule"] == "ose.damage"


def test_the_cards_name_the_strength_modifier_in_ascending_ac(tmp_path):
    engine, _ = start(tmp_path, PARTY_FIRST + [12, 4, 1, 1, 10, 5, 2], rules=ASCENDING)
    events = attack(engine)
    card = next(e for e in events if e.get("procedure") == "attack")
    damage = next(e for e in events if e.get("procedure") == "damage")
    assert card["target"]["value"] == 13
    assert card["target"]["source"] == "OSE attack throw, ascending AC: attack bonus +0, STR +1 vs ascending AC 13"
    assert "(12, STR +1)" in card["text"]
    assert "(1d6+1 STR)" in damage["text"]


def test_the_attack_card_shows_the_attack_bonus_beside_the_strength_modifier(tmp_path):
    party = [{**BRANNOC, "thac0": 17}]
    engine, _ = start(tmp_path, PARTY_FIRST + [12, 4, 1, 1, 10, 5, 2], party=party, rules=ASCENDING)
    card = next(e for e in attack(engine) if e.get("procedure") == "attack")
    assert card["total"] == 15
    assert "rolled 15 (12, attack bonus +2, STR +1)" in card["text"]


def test_a_zero_strength_modifier_leaves_str_off_the_cards(tmp_path):
    party = [{**BRANNOC, "abilities": {"STR": 10, "DEX": 12}}]
    engine, _ = start(tmp_path, PARTY_FIRST + [15, 4, 1, 1, 10, 5, 2], party=party)
    events = attack(engine)
    card = next(e for e in events if e.get("procedure") == "attack")
    damage = next(e for e in events if e.get("procedure") == "damage")
    assert "STR" not in card["target"]["source"]
    assert "STR" not in card["text"]
    assert "STR" not in damage["text"]
    assert "(1d6)" in damage["text"]
    assert damage["detail"] == "1d6, at least 1"


def test_a_member_without_abilities_leaves_str_off_the_cards(tmp_path):
    party = [{k: v for k, v in BRANNOC.items() if k != "abilities"}]
    engine, _ = start(tmp_path, PARTY_FIRST + [15, 4, 1, 1, 10, 5, 2], party=party)
    events = attack(engine)
    card = next(e for e in events if e.get("procedure") == "attack")
    assert "STR" not in card["target"]["source"]
    assert "STR" not in card["text"]
    assert "STR" not in next(e for e in events if e.get("procedure") == "damage")["text"]


def test_a_monster_attack_card_never_names_strength(tmp_path):
    engine = make(tmp_path, TO_COMBAT + GOBLIN_HP + MONSTERS_FIRST + [1, 1, 20, 1, 1, 1, 3])
    events = enter(engine)
    card = next(e for e in events if e.get("procedure") == "monster_attack")
    assert "STR" not in card["target"]["source"]
    assert "STR" not in card["text"]


def wakes(events):
    return [e for e in events if e["type"] == "wake"]


def test_exploring_a_new_area_wakes_the_referee(tmp_path):
    _, events = start(tmp_path, PARTY_FIRST)

    assert wakes(events)


def test_an_attack_that_leaves_the_fight_going_raises_no_wake_and_the_one_that_ends_it_wakes_the_referee(tmp_path):
    tail = PARTY_FIRST + [15, 4, 1, 1, 10, 5, 2, 18, 2]
    engine, _ = start(tmp_path, tail)

    assert wakes(attack(engine)) == []
    [woken] = wakes(attack(engine, "m2"))
    assert "victory" in woken["reason"]


def test_a_special_action_wakes_the_referee_to_rule_on_it(tmp_path):
    engine, _ = start(tmp_path, PARTY_FIRST + [1, 1, 10, 1, 1, 10, 5, 2])

    result = engine.act({"type": "procedure", "name": "special_action",
                         "inputs": {"member": "Brannoc", "description": "Kicks over the brazier"}})

    [woken] = wakes(result)
    assert "Kicks over the brazier" in woken["reason"]


def group_tokens(engine):
    state = engine.state()
    return [t for t in state["maps"][state["active_map"]]["tokens"] if t["kind"] == "monster"]


def test_a_combat_encounter_places_one_group_token_with_a_label_in_its_area(tmp_path):
    engine, events = start(tmp_path, PARTY_FIRST)

    [token] = group_tokens(engine)
    assert (token["ref"], token["label"], token["area"]) == ("goblin", "2 goblins", "area-2")
    shown = next(e for e in events if e["type"] == "token")
    assert not shown.get("hidden")
    assert types(events).index("token") < types(events).index("combat_started")


THREE_GOBLINS = {**TABLES, "combat-encounter-a": [(1, 20, "Three fake goblins")]}
MISS = [1, 1, 10]  # a goblin's turn: attack, closest foe, rolls 10 against need 14


def test_when_one_of_three_goblins_dies_the_token_label_changes_and_when_all_are_out_the_token_goes(tmp_path):
    tail = [4, 3, 2] + PARTY_FIRST + [15, 4] + MISS * 2 + PARTY_FIRST + [18, 2] + MISS + PARTY_FIRST + [18, 1]
    engine = make(tmp_path, TO_COMBAT + tail, tables=THREE_GOBLINS)
    enter(engine)
    [token] = group_tokens(engine)
    assert token["label"] == "3 goblins"

    first = attack(engine)
    assert group_tokens(engine)[0]["label"] == "2 goblins"
    assert any(e["type"] == "token_label" and e["label"] == "2 goblins" for e in first)
    attack(engine, "m2")
    assert group_tokens(engine)[0]["label"] == "goblin"

    last = attack(engine, "m3")
    assert group_tokens(engine) == []
    removed = next(e for e in last if e["type"] == "token")
    assert (removed["change"], removed["token"]["id"]) == ("removed", token["id"])
    assert types(last).index("token") < types(last).index("combat_ended")


def test_a_fight_with_two_groups_keeps_two_tokens_and_each_row_names_its_token(tmp_path):
    engine = make(tmp_path, TO_COMBAT + GOBLIN_HP + PARTY_FIRST + [5, 5, 5, 5])
    enter(engine)
    joined = engine.act({"type": "ambush", "monsters": "One fake ogre"})

    goblins, ogre = group_tokens(engine)
    assert (goblins["label"], ogre["label"]) == ("2 goblins", "ogre")
    assert [(r["id"], r["name"], r["token"]) for r in rows(engine)] == [
        ("m1", "goblin", goblins["id"]), ("m2", "goblin", goblins["id"]), ("m3", "ogre", ogre["id"])]
    assert "combat_joined" in types(joined)
    assert engine.state()["combat"]["round"] == 1


def test_a_group_that_is_all_out_loses_its_token_while_the_fight_goes_on(tmp_path):
    engine = make(tmp_path, TO_COMBAT + GOBLIN_HP + PARTY_FIRST + [5, 5, 5, 5])
    enter(engine)
    engine.act({"type": "ambush", "monsters": "One fake ogre"})
    engine.act({"type": "edit", "who": "m3", "change": "hp", "value": "-20", "reason": "A falling stone"},
               actor="referee")

    [goblins] = group_tokens(engine)
    assert goblins["label"] == "2 goblins"
    assert engine.state()["combat"]["rows"][2]["out"] is True


def test_the_engine_refuses_a_player_edit_of_a_combat_field(tmp_path):
    engine, _ = start(tmp_path, PARTY_FIRST)
    before = engine.state()
    with pytest.raises(DerivedFieldError):
        engine.act({"type": "set_field", "who": "m1", "field": "hp", "part": "value", "value": 1})
    assert engine.state() == before


def test_the_combat_field_specs_are_the_ose_columns_and_every_one_is_derived(tmp_path):
    engine, _ = start(tmp_path, PARTY_FIRST)
    columns = engine.field_specs()["combat"]
    assert [(c["key"], c["type"], c["edit"]) for c in columns] == [("hp", "track", "derived"), ("status", "choice", "derived")]


def test_the_engine_removes_the_token_of_a_group_that_a_plugin_sets_out_directly(tmp_path):
    engine, _ = start(tmp_path, PARTY_FIRST)

    events = engine.act({"type": "rout"})

    assert group_tokens(engine) == []
    assert types(events) == ["routed", "token"]


def place(engine, label="2 goblins", ref="goblin", area="start"):
    [event] = engine.act({"type": "token", "change": "place", "kind": "monster", "ref": ref, "label": label,
                          "area": area, "reason": "They guard the room."}, actor="referee")
    return event["token"]["id"]


def start_fight(engine, *tokens, reason="The goblins attack.", actor="referee"):
    return engine.act({"type": "start_fight", "tokens": list(tokens), "reason": reason}, actor=actor)


def test_start_fight_turns_a_placed_monster_token_into_a_fight(tmp_path):
    engine = make(tmp_path, GOBLIN_HP + PARTY_FIRST)
    token = place(engine)

    events = start_fight(engine, token)

    combat = engine.state()["combat"]
    assert [(r["name"], r["token"], r["hp"]) for r in combat["rows"]] == [
        ("goblin", token, {"value": 4, "max": 4}), ("goblin", token, {"value": 3, "max": 3})]
    assert (combat["round"], ose(engine)["phase"], ose(engine)["outcomes"]) == (1, "party", [])
    assert {"combat_started", "phase_changed"} <= set(types(events))
    assert "The goblins attack." in events[0]["text"]


def test_start_fight_takes_the_stat_block_from_the_token_ref(tmp_path):
    engine = make(tmp_path, [6] * 12 + PARTY_FIRST)
    token = place(engine, label="3 goblin-eating brutes", ref="ogre")

    start_fight(engine, token)

    assert [r["name"] for r in rows(engine)] == ["ogre"] * 3
    assert ose(engine)["stats"]["m1"]["damage"] == "1d10"


def test_a_second_token_joins_a_running_fight(tmp_path):
    engine = make(tmp_path, GOBLIN_HP + PARTY_FIRST + [5])
    first, second = place(engine), place(engine, label="goblin")
    start_fight(engine, first)

    events = start_fight(engine, second)

    assert "combat_joined" in types(events)
    assert [r["token"] for r in rows(engine)] == [first, first, second]


@pytest.mark.parametrize("change, match", [
    ({"actor": "player"}, "referee"),
    ({"reason": " "}, "reason"),
    ({"tokens": []}, "token"),
    ({"tokens": ["nope"]}, "no token"),
])
def test_start_fight_refuses_a_bad_call_and_changes_nothing(tmp_path, change, match):
    engine = make(tmp_path, GOBLIN_HP + PARTY_FIRST)
    token = place(engine)
    call = {"tokens": [token], "reason": "x", "actor": "referee", **change}

    with pytest.raises(IllegalActionError, match=match):
        start_fight(engine, *call["tokens"], reason=call["reason"], actor=call["actor"])

    assert engine.state()["combat"] is None


def test_start_fight_refuses_a_token_outside_the_party_area_or_already_fighting(tmp_path):
    engine = make(tmp_path, GOBLIN_HP + PARTY_FIRST)
    away, here = place(engine, area="area-2"), place(engine)

    with pytest.raises(IllegalActionError, match="party's area"):
        start_fight(engine, away)
    start_fight(engine, here)
    with pytest.raises(IllegalActionError, match="already"):
        start_fight(engine, here)
