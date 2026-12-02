"""OSE narrative combat: side initiative, attack throws and damage, with no grid.

The fight uses the engine's combat frame (`harness/combat.py`). Each row adds the columns of
`COMBAT_FIELDS`: `hp`, a track, and `status`, "alive", "dead" or "fled". A row is `out` once it is
dead or fled. The data only OSE reads is in `combat["plugins"]["ose"]`:
`{phase, first, acted, waiting, outcomes, stats}`. `phase` is "party" or "monsters". `outcomes`
lists the indexes of the encounter outcomes behind the fight. `stats` maps a row id to
`{ac, thac0, damage, generic}`.

A rolled combat encounter starts a fight. The Referee's `start_fight` starts one against monster tokens
that it placed. An encounter or a `start_fight` during a fight adds its group to the fight.

Stat blocks come from `<data_dir>/bestiary.json`, keyed by monster name. The combat table's
result text names the monsters: the first bestiary key found in it picks the stat block, and
a leading number or number word gives the count. Text with no bestiary key becomes a
generic block (HD 1, AC 9, THAC0 19, 1d6) flagged `generic`.

This module fires `monster_turn` for each living monster and resolves the `monster_decision`
event that answers it. When a plugin triggers on `monster_turn` (the FlexTale Simple AI), it
decides. When none does, the monsters' turns wait in `combat["plugins"]["ose"]["waiting"]` until the Referee picks
each one's action with the `monster_action` command (ADR 0004).
"""
import json
import re
from pathlib import Path
from typing import Any

from ....character import UNARMORED_AC, ability_modifier
from ....dice import parse_dice, roll_dice
from ...edits import edit_card
from ...errors import IllegalActionError
from ...fieldedits import MEMBER_RENAMED
from ...mapstate import find_token, party_area
from ... import combat as frame
from ... import party
from ...tokens import place_group
from ...registry import AUTO, CONFIRM, REFEREE, Action, CommandContext, Event, Registry, Target, wake

__all__ = [
    "ASCENDING_AC", "COMBAT_FIELDS", "DEFAULT_DAMAGE", "OPTIONAL_RULES", "VARIABLE_WEAPON_DAMAGE", "attack_ability", "attack_bonus",
    "attack_rule", "attack_target", "attack_throw", "combat_actions", "optional_rules", "register",
    "weapon_damage",
]

GENERIC = {"hd": 1, "ac": 9, "thac0": 19, "damage": "1d6"}
NUMBER_WORDS = {"a": 1, "an": 1, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5,
                "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10}
ASCENDING_AC = "ascending_ac"
VARIABLE_WEAPON_DAMAGE = "variable_weapon_damage"
OPTIONAL_RULES = (ASCENDING_AC, VARIABLE_WEAPON_DAMAGE)
"""The optional rules a campaign can choose. Each is a campaign setting in section `ose`, "on" or "off"."""
RULE_LABELS = {ASCENDING_AC: "Ascending Armour Class", VARIABLE_WEAPON_DAMAGE: "Variable Weapon Damage"}
DEFAULT_DAMAGE = "1d6"
MONSTERS_DONE = "monsters_done"
ATTACK_OUTCOMES = [{"id": "hit", "label": "Hit", "tone": "good"}, {"id": "miss", "label": "Miss", "tone": "bad"}]
"""The outcomes of an attack throw, from the attacker's side. A monster's card turns the tone round for the party."""
INITIATIVE_OUTCOMES = [
    {"id": "party", "label": "Party first", "tone": "good"},
    {"id": "monsters", "label": "Monsters first", "tone": "bad"},
]
DAMAGE_OUTCOMES = [{"id": "damage", "label": "Damage", "tone": "mixed"}]
"""Damage has one outcome; the card's tone says which side took it."""
MEMBER_THAC0 = ((3, 19), (6, 17), (9, 14), (12, 12), (99, 10))
"""Attack value by level for every class, a simplification of the per-class OSE tables."""
PLUGIN = "ose"
STATUSES = ["alive", "dead", "fled"]
COMBAT_FIELDS = {
    "hp": {"type": "track", "label": "HP", "min": 0},
    "status": {"type": "choice", "label": "Status", "choices": STATUSES},
}
"""The columns OSE adds to each combat row."""
PHASE_LABELS = {"party": "party acts", "monsters": "monsters act"}


def register(registry: Registry, data_dir: Path) -> None:
    registry.add_state_default("combat", lambda _state: None)
    for rule in OPTIONAL_RULES:
        registry.add_setting("ose", rule, RULE_LABELS[rule], ["off", "on"], "off")
    registry.add_procedure("initiative", initiative, AUTO, label="Roll initiative", starters=(REFEREE,),
                           outcomes=INITIATIVE_OUTCOMES, rule="ose.initiative")
    registry.add_procedure(
        "attack", attack, CONFIRM, label="Attack", target=True,
        inputs={"member": {"type": "string", "label": "Attacker"},
                "monster": {"type": "string", "label": "Monster id"}},
        outcomes=ATTACK_OUTCOMES, rule="ose.attack_rolls",
    )
    registry.add_target_source("attack", _attack_target)
    registry.add_outcomes("monster_attack", ATTACK_OUTCOMES, rule="ose.attack_rolls")
    registry.add_outcomes("damage", DAMAGE_OUTCOMES, rule="ose.damage")
    registry.add_procedure(
        "special_action", special_action, CONFIRM, label="Special action",
        inputs={"member": {"type": "string", "label": "Character"},
                "description": {"type": "string", "label": "What the character does"}},
    )
    registry.add_trigger("combat_encounter", _encounter_trigger(Path(data_dir)))
    registry.add_trigger("wandering_encounter", _encounter_trigger(Path(data_dir)))
    registry.add_trigger("phase_changed", _phase_trigger(registry))
    registry.add_command("monster_action", monster_action, starters=(REFEREE,))
    registry.add_command("start_fight", _start_fight(Path(data_dir)), starters=(REFEREE,))
    registry.add_trigger("hp_changed", _hp_trigger)
    registry.add_trigger(MEMBER_RENAMED, _rename_trigger)
    registry.add_trigger(MONSTERS_DONE, _monsters_done_trigger)
    registry.add_trigger("round_ended", _round_trigger)
    registry.add_trigger("monster_decision", _decision_trigger)
    registry.add_action_provider(combat_actions)


# Starting a fight

def _encounter_trigger(data_dir: Path):
    """An encounter places one monster token for its group, in its area or the party's, and starts a fight or joins it.

    A combat encounter names `monsters` and its `area` and `outcome`; a wandering encounter names `monster` only.
    """
    def trigger(state: dict[str, Any], event: Event, ctx: CommandContext) -> list[Event]:
        text = event.get("monsters") or event.get("monster")
        bestiary = _bestiary(data_dir)
        key, name, count = _group(text, bestiary)
        area_id = event.get("area") or party_area(state)
        placed = place_group(state, area_id, key or name, _group_label(name, count), f"the encounter roll: {text}")
        return [placed, *_join(state, text, placed["token"]["id"], event.get("outcome"), bestiary, ctx)]
    return trigger


def _start_fight(data_dir: Path):
    """The Referee's `start_fight`: the monster tokens of `tokens`, all in the party's area, start a fight or join it.

    A token's `ref` picks the stat block when it names a bestiary key, and its label gives the count.
    """
    def command(state: dict[str, Any], command: dict[str, Any], ctx: CommandContext) -> list[Event]:
        reason = str(command.get("reason") or "").strip()
        if not reason:
            raise IllegalActionError("start_fight needs a reason")
        tokens = [_fight_token(state, token_id) for token_id in command.get("tokens") or []]
        if not tokens:
            raise IllegalActionError("start_fight needs at least one monster token id in tokens")
        bestiary = _bestiary(data_dir)
        events: list[Event] = []
        for token in tokens:
            ref = token["ref"].replace("_", " ")
            text = f"{_group(token['label'], bestiary)[2]} {ref}" if ref in bestiary else token["label"]
            events.extend(_join(state, text, token["id"], None, bestiary, ctx))
        events[0] = {**events[0], "reason": reason, "text": f"{events[0]['text']} Reason: {reason}"}
        return events
    return command


def _fight_token(state: dict[str, Any], token_id: Any) -> dict[str, Any]:
    found = find_token(state, str(token_id or ""))
    if found is None or found[1]["kind"] != "monster":
        raise IllegalActionError(f"no token {token_id!r} is a monster token")
    token = found[1]
    if token["area"] != party_area(state):
        raise IllegalActionError(f"token {token['id']!r} is not in the party's area")
    if state.get("combat") and frame.group_rows(state["combat"], token["id"]):
        raise IllegalActionError(f"token {token['id']!r} is already in the fight")
    return token


def _join(state: dict[str, Any], text: str, token: str, outcome: int | None,
          bestiary: dict[str, dict[str, Any]], ctx: CommandContext) -> list[Event]:
    combat = state.get("combat")
    started = combat is None
    if started:
        combat = frame.start(state, PHASE_LABELS["party"])
        _ose(combat).update(phase="party", first="party", acted=[], waiting=[], outcomes=[], stats={})
    if outcome is not None:
        state["encounter"]["current"]["outcomes"][outcome]["status"] = "started"
        _ose(combat)["outcomes"].append(outcome)
    rows = _monsters(combat, text, bestiary, token, ctx)
    names = ", ".join(f"{m['name']} ({party.hit_points(m)} HP)" for m in rows)
    if not started:
        return [{"type": "combat_joined", "rows": rows, "text": f"{names} join the fight."}]
    return [{"type": "combat_started", "rows": rows, "text": f"Combat begins against {names}."},
            *_initiative(state, ctx)]


def _group_label(name: str, count: int) -> str:
    """The label of a group token, for example "goblin" or "3 goblins"."""
    return name if count == 1 else f"{count} {name if name.endswith('s') else name + 's'}"


def _ose(combat: dict[str, Any]) -> dict[str, Any]:
    return frame.plugin_data(combat, PLUGIN)


def _bestiary(data_dir: Path) -> dict[str, dict[str, Any]]:
    path = data_dir / "bestiary.json"
    return json.loads(path.read_text()) if path.exists() else {}


def _group(text: str, bestiary: dict[str, dict[str, Any]]) -> tuple[str | None, str, int]:
    """The bestiary key or None, the name, and the count of the monster group that `text` names."""
    words = re.findall(r"[a-z0-9']+", text.lower())
    count = 1
    if words and words[0].isdigit():
        count, words = int(words[0]), words[1:]
    elif words and words[0] in NUMBER_WORDS:
        count, words = NUMBER_WORDS[words[0]], words[1:]
    lowered = text.lower()
    key = next((k for k in bestiary if k in lowered), None)
    return key, key or " ".join(words) or "monster", count


def _monsters(combat: dict[str, Any], text: str, bestiary: dict[str, dict[str, Any]], token: str,
              ctx: CommandContext) -> list[dict[str, Any]]:
    """Add a row and a stat block for each monster that `text` names, all in the group of `token`."""
    key, name, count = _group(text, bestiary)
    stats = bestiary[key] if key else GENERIC
    rows = []
    for _ in range(count):
        hp = max(1, sum(ctx.dice.roll(1, 8) for _ in range(stats["hd"])))
        row = frame.add_row(combat, name, token, hp={"value": hp, "max": hp}, status="alive")
        _ose(combat)["stats"][row["id"]] = {"ac": stats["ac"], "thac0": stats["thac0"], "damage": stats["damage"],
                                            "generic": key is None}
        rows.append(row)
    return rows


# Initiative and phases

def initiative(state: dict[str, Any], command: dict[str, Any], ctx: CommandContext) -> list[Event]:
    """Roll a d6 for each side. The higher side acts first; on a tie the party acts first."""
    _require_combat(state)
    return _initiative(state, ctx)


def _initiative(state: dict[str, Any], ctx: CommandContext) -> list[Event]:
    combat = state["combat"]
    party, monsters = ctx.dice.roll(1, 6), ctx.dice.roll(1, 6)
    first = "monsters" if monsters > party else "party"
    started = frame.begin_round(combat)
    _ose(combat)["first"] = first
    _set_phase(combat, first)
    side = "The monsters" if first == "monsters" else "The party"
    return [
        started,
        {"type": "mechanics", "procedure": "initiative", "dice": "d6", "rolls": [party, monsters],
         "total": party, "outcome": first, "detail": f"d6 for each side: party {party}, monsters {monsters}",
         "text": f"Round {combat['round']} initiative: party {party}, monsters {monsters}. {side} act first."},
        {"type": "phase_changed", "phase": first, "round": combat["round"],
         "text": f"Round {combat['round']}: {first} act."},
    ]


def _phase_trigger(registry: Registry):
    def trigger(state: dict[str, Any], event: Event, ctx: CommandContext) -> list[Event]:
        combat = state.get("combat")
        if combat is None or event["phase"] != "monsters":
            return []
        living = frame.in_fight(combat)
        if registry.triggers.get("monster_turn"):
            out: list[Event] = [
                {"type": "monster_turn", "monster": m["id"], "text": f"{party.monster_label(m)} acts."} for m in living
            ]
            return [*out, _monsters_done()]
        _ose(combat)["waiting"] = [m["id"] for m in living]
        names = ", ".join(party.monster_label(m) for m in living)
        return [
            *({"type": "monster_turn", "monster": m["id"], "referee": True,
               "text": f"{party.monster_label(m)} acts: the Referee picks its action with monster_action."}
              for m in living),
            wake(f"the monsters wait for the Referee to act: {names}"),
        ]
    return trigger


def monster_action(state: dict[str, Any], command: dict[str, Any], ctx: CommandContext) -> list[Event]:
    """The Referee's choice for a waiting monster: `kind` attack (at `target`), flee, or other.

    The `monster_decision` trigger resolves it, so an attack rolls with the engine's dice and the
    campaign's attack rules. The monsters' side ends when no monster is left waiting.
    """
    combat = _require_combat(state)
    monster_id = str(command.get("monster") or "")
    if monster_id not in _ose(combat).get("waiting", []):
        raise IllegalActionError(f"monster '{monster_id}' is not waiting for the Referee to act")
    monster = _monster(combat, monster_id)
    reason = str(command.get("reason") or "").strip()
    if not reason:
        raise IllegalActionError("a monster action needs a reason")
    kind = command.get("kind")
    if kind not in ("attack", "flee", "other"):
        raise IllegalActionError(f"kind must be attack, flee or other, got {kind!r}")
    action = str(command.get("action") or "").strip() or str(kind)
    target = str(command.get("target") or "") if kind == "attack" else None
    who = party.monster_label(monster)
    if target is not None:
        member = party.member(state, target)
        if party.hit_points(member, missing=1) <= 0:
            raise IllegalActionError(f"{target} is down")
        did = f"{who} attacks {target}: {action}"
    else:
        did = f"{who} {'flees' if kind == 'flee' else 'acts'}: {action}"
    _ose(combat)["waiting"].remove(monster_id)
    decision: Event = {"type": "monster_decision", "monster": monster_id, "kind": kind, "action": action,
                       "target": target, "text": f"{who} chooses: {action}."}
    return [edit_card(did, reason), decision, *_waiting_done(combat)]


def _waiting_done(combat: dict[str, Any]) -> list[Event]:
    """`monsters_done` once no living monster waits for the Referee."""
    data = _ose(combat)
    alive = {m["id"] for m in frame.in_fight(combat)}
    data["waiting"] = [m for m in data.get("waiting", []) if m in alive]
    if data["phase"] != "monsters" or data["waiting"]:
        return []
    return [_monsters_done()]


def _monsters_done() -> Event:
    return {"type": MONSTERS_DONE, "text": "The monsters have acted."}


def _rename_trigger(state: dict[str, Any], event: Event, ctx: CommandContext) -> list[Event]:
    """Carry a renamed member's place in the round's `acted` list over to the new name."""
    if state.get("combat"):
        acted = _ose(state["combat"])["acted"]
        acted[:] = [event["new"] if name == event["old"] else name for name in acted]
    return []


def _hp_trigger(state: dict[str, Any], event: Event, ctx: CommandContext) -> list[Event]:
    """An edit that takes a member or a monster to 0 HP drops it, as damage does."""
    combat = state.get("combat")
    if event["hp"] > 0 or combat is None:
        return []
    if event["side"] == "monster":
        monster = _monster(combat, event["who"])
        label = party.monster_label(monster)
        events: list[Event] = [{"type": "monster_down", "monster": monster["id"], "text": f"{label} is dead."},
                               *_drop(state, monster, "dead")]
    else:
        events = [{"type": "member_down", "member": event["who"], "text": f"{event['who']} falls."}]
    waited = bool(_ose(combat).get("waiting"))
    ended = _end_if_over(state)
    if ended or not waited:
        return [*events, *ended]
    return [*events, *_waiting_done(combat)]


def _monsters_done_trigger(state: dict[str, Any], event: Event, ctx: CommandContext) -> list[Event]:
    combat = state.get("combat")
    return [] if combat is None else [_side_done(combat, "monsters")]


def _round_trigger(state: dict[str, Any], event: Event, ctx: CommandContext) -> list[Event]:
    if state.get("combat") is None:
        return []
    return _initiative(state, ctx)


def _set_phase(combat: dict[str, Any], phase: str) -> None:
    """Start the phase of side `phase` with nobody acted and nobody waiting, and name it in the frame."""
    _ose(combat).update(phase=phase, acted=[], waiting=[])
    combat["phase_label"] = PHASE_LABELS[phase]


def _side_done(combat: dict[str, Any], side: str) -> Event:
    """The event after a side finishes: the other side's phase, or the end of the round."""
    if side != _ose(combat)["first"]:
        return {"type": "round_ended", "round": combat["round"], "text": f"Round {combat['round']} ends."}
    other = "party" if side == "monsters" else "monsters"
    _set_phase(combat, other)
    return {"type": "phase_changed", "phase": other, "round": combat["round"], "text": f"Round {combat['round']}: {other} act."}


# The party's actions

def attack(state: dict[str, Any], command: dict[str, Any], ctx: CommandContext) -> list[Event]:
    """A melee attack throw: d20 plus the STR modifier at or over THAC0 minus the target's AC. A natural 20 hits and a 1 misses."""
    combat = _require_party_turn(state)
    inputs, target = command["inputs"], command["target"]
    member = _readymember(state, combat, inputs["member"])
    monster = _monster(combat, inputs["monster"])
    ability = attack_ability(member)
    thac0 = _thac0(member)
    rules = optional_rules(ctx)
    throw = attack_throw(rules, thac0, _stats(combat, monster)["ac"], ability[1], ctx)
    natural, total, result = throw["natural"], throw["total"], "Hit" if throw["hit"] else "Miss"
    bonus = attack_bonus(rules, thac0)
    parts = [str(natural)]
    if bonus:
        parts.append(f"attack bonus {bonus:+d}")
    if named := _modifier_text(ability):
        parts.append(named)
    shown = f" ({', '.join(parts)})" if len(parts) > 1 else ""
    card = _card(
        "attack", "d20", [natural], total, "hit" if throw["hit"] else "miss", attack_rule(rules),
        f"d20 {', '.join(parts)} = {total} vs {target['value']}",
        f"{member['name']} attacks {party.monster_label(monster)}: rolled {total}{shown}, "
        f"needs {target['value']}. {result}.")
    card.update(target={"compare": ">="}, ranges=_throw_ranges(target["value"]),
                attacker=member["name"], defender=party.monster_label(monster))
    if natural in (1, 20):
        card["flags"] = [f"natural {natural}"]
    events: list[Event] = [card]
    if throw["hit"]:
        notation, used_default_die = weapon_damage(rules, member)
        events += _damage(state, monster, notation, ctx, "monster", used_default_die, ability)
    events += _finish_party_action(state, combat, member)
    return events


def special_action(state: dict[str, Any], command: dict[str, Any], ctx: CommandContext) -> list[Event]:
    """A non-attack action that takes the member's turn. Any effect runs through other procedures."""
    combat = _require_party_turn(state)
    member = _readymember(state, combat, command["inputs"]["member"])
    what = command["inputs"]["description"]
    event: Event = {"type": "special_action", "member": member["name"], "description": what,
                    "text": f"{member['name']}: {what}"}
    ruling = wake(f"{member['name']} tries an action the Referee rules on: {what}")
    return [event, ruling, *_finish_party_action(state, combat, member)]


def _finish_party_action(state: dict[str, Any], combat: dict[str, Any], member: dict[str, Any]) -> list[Event]:
    _ose(combat)["acted"].append(member["name"])
    ended = _end_if_over(state)
    if ended:
        return ended
    waiting = [m for m in party.standing(state) if m["name"] not in _ose(combat)["acted"]]
    return [] if waiting else [_side_done(combat, "party")]


def _attack_target(state: dict[str, Any], inputs: dict[str, Any], ctx: CommandContext) -> Target | None:
    combat = _require_combat(state)
    ac = _stats(combat, _monster(combat, inputs["monster"]))["ac"]
    member = party.member(state, inputs["member"])
    return attack_target(optional_rules(ctx), _thac0(member), ac, f"AC {ac}",
                         attack_ability(member))


def optional_rules(ctx: CommandContext) -> frozenset[str]:
    """The optional rules the campaign settings turn on. A campaign with no setting uses none."""
    if ctx.settings is None:
        return frozenset()
    return frozenset(rule for rule in OPTIONAL_RULES if ctx.settings.get("ose", rule, "off") == "on")


def attack_ability(member: dict[str, Any]) -> tuple[str, int]:
    """The ability that modifies a member's attack and its modifier. Only melee exists, so always STR.

    The modifier is 0 for a member with no ability scores.
    """
    scores = member.get("abilities")
    if not scores:
        return "STR", 0
    return "STR", ability_modifier(scores.get("STR", 10), "STR")


def _modifier_text(ability: tuple[str, int] | None) -> str:
    """`ability` as card text, for example "STR +1", or "" when there is no modifier."""
    return f"{ability[0]} {ability[1]:+d}" if ability and ability[1] else ""


def attack_bonus(rules: frozenset[str], thac0: int) -> int:
    """The attack bonus of an attacker with this THAC0: 19 minus THAC0 under ascending AC, 0 otherwise."""
    return 19 - thac0 if ASCENDING_AC in rules else 0


def attack_rule(rules: frozenset[str]) -> str:
    """The rule key an attack card cites: the ascending AC rule when the campaign uses it."""
    return "ose.ascending_ac" if ASCENDING_AC in rules else "ose.attack_rolls"


def attack_target(rules: frozenset[str], thac0: int, ac: int, defender: str | None = None,
                  ability: tuple[str, int] | None = None) -> Target:
    """The number an attack throw must reach. Descending AC: THAC0 minus AC. Ascending AC: 19 minus AC.

    `ac` is the defender's descending AC, which is how every stat block and character stores it.
    Any attacker can use it, so a Referee-driven monster attack shares the rule. `defender` names
    the defender in the descending source text; the ascending source names the bonus and the AC.
    `ability` is the (name, modifier) added to the roll. The source names it when the modifier is
    not 0; the target value never includes it.
    """
    named = f", {text}" if (text := _modifier_text(ability)) else ""
    if ASCENDING_AC in rules:
        bonus = attack_bonus(rules, thac0)
        return {"value": 19 - ac,
                "source": f"OSE attack throw, ascending AC: attack bonus {bonus:+d}{named} vs ascending AC {19 - ac}"}
    return {"value": thac0 - ac,
            "source": f"OSE attack throw: THAC0 {thac0}{named} vs {defender or f'AC {ac}'}"}


def attack_throw(rules: frozenset[str], thac0: int, ac: int, modifier: int, ctx: CommandContext) -> dict[str, Any]:
    """Roll a d20 attack throw. `modifier` is the ability modifier. A natural 20 hits and a natural 1 misses.

    Returns `{natural, total, need, hit}`; `total` includes the attack bonus under ascending AC.
    """
    natural = ctx.dice.roll(1, 20)
    total = natural + modifier + attack_bonus(rules, thac0)
    need = attack_target(rules, thac0, ac)["value"]
    return {"natural": natural, "total": total, "need": need,
            "hit": natural == 20 or (natural != 1 and total >= need)}


def weapon_damage(rules: frozenset[str], member: dict[str, Any]) -> tuple[str, bool]:
    """The damage die of a character's attack and whether it is the default.

    Under variable weapon damage the die comes from `member["weapon"]["damage"]`; with no weapon
    data, or without the rule, the attack uses `DEFAULT_DAMAGE`. The flag is True only when the
    rule asked for a weapon die and none was found.
    """
    if VARIABLE_WEAPON_DAMAGE not in rules:
        return DEFAULT_DAMAGE, False
    die = (member.get("weapon") or {}).get("damage")
    return (die, False) if die else (DEFAULT_DAMAGE, True)


def combat_actions(state: dict[str, Any]) -> list[Action]:
    combat = state.get("combat")
    if not combat or _ose(combat)["phase"] != "party":
        return []
    return [
        {"id": f"attack:{member['name']}:{monster['id']}",
         "label": f"{member['name']} attacks {party.monster_label(monster)} ({party.hit_points(monster)} HP)",
         "command": {"type": "procedure", "name": "attack",
                     "inputs": {"member": member["name"], "monster": monster["id"]}}}
        for member in party.standing(state) if member["name"] not in _ose(combat)["acted"]
        for monster in frame.in_fight(combat)
    ]


# The monsters' actions

def _decision_trigger(state: dict[str, Any], event: Event, ctx: CommandContext) -> list[Event]:
    combat = state.get("combat")
    if combat is None:
        return []
    monster = _monster(combat, event["monster"])
    if event["kind"] == "flee":
        return [{"type": "monster_fled", "monster": monster["id"], "text": f"{party.monster_label(monster)} flees."},
                *_drop(state, monster, "fled"), *_end_if_over(state)]
    if event["kind"] != "attack":
        return [{"type": "monster_acted", "monster": monster["id"], "action": event["action"],
                 "text": f"{party.monster_label(monster)}: {event['action']}."}]
    member = party.member(state, event["target"])
    ac = member.get("ac", UNARMORED_AC)
    rules = optional_rules(ctx)
    stats = _stats(combat, monster)
    throw = attack_throw(rules, stats["thac0"], ac, 0, ctx)
    natural, need, hit = throw["natural"], throw["need"], throw["hit"]
    result = "Hit" if hit else "Miss"
    card = _card("monster_attack", "d20", [natural], throw["total"], "hit" if hit else "miss", attack_rule(rules),
                 f"d20 {natural} = {throw['total']} vs {need}",
                 f"{party.monster_label(monster)} attacks {member['name']}: rolled {throw['total']}, needs {need}. {result}.")
    card.update(tone="bad" if hit else "good", ranges=_throw_ranges(need),
                attacker=party.monster_label(monster), defender=member["name"],
                target={**attack_target(rules, stats["thac0"], ac, f"{member['name']}'s AC {ac}"), "compare": ">="})
    if natural in (1, 20):
        card["flags"] = [f"natural {natural}"]
    events = [card]
    if hit:
        events += _damage(state, member, stats["damage"], ctx, "member")
    return [*events, *_end_if_over(state)]


# Damage and the end of the fight

def _damage(state: dict[str, Any], victim: dict[str, Any], notation: str, ctx: CommandContext, side: str,
            used_default_die: bool = False, ability: tuple[str, int] | None = None) -> list[Event]:
    """Roll `notation` plus the modifier of `ability`, at least 1 damage, and drop the victim at 0 HP."""
    bonus = ability[1] if ability else 0
    rolled = roll_dice(parse_dice(notation), ctx.dice)
    amount = max(1, rolled["total"] + bonus)
    hp = party.set_hit_points(victim, party.hit_points(victim) - amount)
    name = victim.get("name")
    default = ", default die, no weapon data" if used_default_die else ""
    label = party.monster_label(victim) if side == "monster" else name
    named = _modifier_text(ability)
    card = _card("damage", rolled["dice"], rolled["rolls"], amount, "damage", "ose.damage",
                 ", ".join(filter(None, [notation, named, "at least 1"])),
                 f"{label} takes {amount} damage ({notation}{bonus:+d} {ability[0]}{default})." if ability and bonus else f"{label} takes {amount} damage ({notation}{default}).")
    card["tone"] = "good" if side == "monster" else "bad"
    events: list[Event] = [
        card,
        {"type": "damage", "target": victim["id"] if side == "monster" else name, "amount": amount,
         "hp": hp, "text": f"{label} has {hp} HP left."},
    ]
    if hp == 0:
        if side == "monster":
            events += [{"type": "monster_down", "monster": victim["id"], "text": f"{label} is dead."},
                       *_drop(state, victim, "dead")]
        else:
            events.append({"type": "member_down", "member": name, "text": f"{name} falls."})
    return events


def _drop(state: dict[str, Any], monster: dict[str, Any], status: str) -> list[Event]:
    """Take a monster out of the fight as `status`. The engine removes the token of a group that is all out;
    a group with monsters left gets a new token label.
    """
    combat = state["combat"]
    monster["status"] = status
    events = frame.set_out(state, monster["id"], f"no {monster['name']} of the group is left in the fight")
    left = [r for r in frame.group_rows(combat, monster["token"]) if not r["out"]]
    if left and monster["token"]:
        label = _group_label(monster["name"], len(left))
        events.append(frame.token_label(monster["token"], label, f"The group of {monster['name']}s is now {label}."))
    return events


def _end_if_over(state: dict[str, Any]) -> list[Event]:
    """Close the fight when no monster is in it (victory) or no member is standing (defeat)."""
    combat = state["combat"]
    if not party.standing(state):
        result = "defeat"
    elif not frame.in_fight(combat):
        result = "victory"
    else:
        return []
    for outcome in _ose(combat)["outcomes"]:
        state["encounter"]["current"]["outcomes"][outcome]["status"] = "resolved"
    removed = frame.end(state, f"the fight ends in {result}")
    return [*removed, {"type": "combat_ended", "result": result, "text": f"Combat ends: {result}."},
            wake(f"the fight ends in {result}")]


# Lookups

def _require_combat(state: dict[str, Any]) -> dict[str, Any]:
    combat = state.get("combat")
    if combat is None:
        raise IllegalActionError("there is no combat")
    return combat


def _require_party_turn(state: dict[str, Any]) -> dict[str, Any]:
    combat = _require_combat(state)
    if _ose(combat)["phase"] != "party":
        raise IllegalActionError("it is not the party's turn in combat")
    return combat


def _readymember(state: dict[str, Any], combat: dict[str, Any], name: str) -> dict[str, Any]:
    member = party.member(state, name)
    if party.hit_points(member, missing=1) <= 0:
        raise IllegalActionError(f"{name} is down")
    if name in _ose(combat)["acted"]:
        raise IllegalActionError(f"{name} has already acted this round")
    return member


def _monster(combat: dict[str, Any], monster_id: str) -> dict[str, Any]:
    """The row of a monster still in the fight."""
    monster = frame.find_row(combat, monster_id)
    if monster is None:
        raise IllegalActionError(f"no monster '{monster_id}' in this fight")
    if monster["out"]:
        raise IllegalActionError(f"monster {monster_id} is {monster.get('status') or 'out'}")
    return monster


def _stats(combat: dict[str, Any], monster: dict[str, Any]) -> dict[str, Any]:
    return _ose(combat)["stats"][monster["id"]]


def _thac0(member: dict[str, Any]) -> int:
    if "thac0" in member:
        return member["thac0"]
    level = member.get("level", 1)
    return next(value for top, value in MEMBER_THAC0 if level <= top)


def _card(procedure: str, dice: str, rolls: list[int], total: int, outcome: str, rule: str, detail: str,
          text: str) -> Event:
    return {"type": "mechanics", "procedure": procedure, "outcome": outcome, "dice": dice, "rolls": rolls,
            "total": total, "rule": rule, "detail": detail, "text": text}


def _throw_ranges(need: int) -> list[dict[str, Any]]:
    """The totals that hit and miss. A natural 20 or 1 overrides them, which the card flags."""
    return [{"outcome": "hit", "min": need}, {"outcome": "miss", "max": need - 1}]
