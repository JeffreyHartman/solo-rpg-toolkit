"""The `encounter_check` procedure: a check against the open trap or obstacle, with its DC from the DC table.

The FlexTale DC table gives a modifier that the d20 gets. A roll-under ability check
succeeds when `d20 + modifier <= score`, and a save when `d20 + modifier >= save`, so
the target number shown to the player is the base score or save minus the DC modifier.
"""
from typing import Any

from ....character import ABILITIES
from ... import party
from ...errors import IllegalActionError
from ...registry import CONFIRM, CommandContext, Event, Registry, Target, wake
from .outcomes import OUTCOMES
from .rule_index import CARD_RULES

__all__ = ["register"]


def register(registry: Registry) -> None:
    registry.add_procedure(
        "encounter_check",
        encounter_check,
        CONFIRM,
        label="Check against the encounter",
        inputs={
            "member": {"type": "string", "label": "Character"},
            "against": {"type": "string", "label": "Ability or the name of a save"},
            "modifier": {"type": "integer", "label": "Modifier added to the d20", "default": 0},
        },
        target=True,
        outcomes=OUTCOMES["encounter_check"],
        rule=CARD_RULES["encounter_check"],
    )
    registry.add_target_source("encounter_check", _dc_target)


def open_challenge(state: dict[str, Any]) -> dict[str, Any] | None:
    """The first trap or obstacle of the current encounter that still waits for a check."""
    current = state.get("encounter", {}).get("current")
    for outcome in (current or {}).get("outcomes", []):
        if outcome["kind"] in ("trap", "obstacle") and outcome["status"] == "open":
            return outcome
    return None


def _score(state: dict[str, Any], inputs: dict[str, Any]) -> tuple[dict[str, Any], int | None]:
    found = party.member(state, inputs["member"])
    field = "abilities" if inputs["against"] in ABILITIES else "saves"
    if inputs["against"] not in ABILITIES and inputs["against"] not in found.get("saves", {}):
        raise IllegalActionError(f"{found['name']} has no ability or save named '{inputs['against']}'")
    return found, found.get(field, {}).get(inputs["against"])


def _dc_target(state: dict[str, Any], inputs: dict[str, Any], ctx: CommandContext) -> Target | None:
    challenge = open_challenge(state)
    if challenge is None:
        return None
    member, base = _score(state, inputs)
    if base is None:
        return None
    dc = challenge["dc"]
    return {
        "value": base - dc["modifier"],
        "source": f"FlexTale DC table {dc['table']}: {dc['modifier']:+d} on the roll, applied to {member['name']}'s {inputs['against']}",
    }


def encounter_check(state: dict[str, Any], command: dict[str, Any], ctx: CommandContext) -> list[Event]:
    challenge = open_challenge(state)
    if challenge is None:
        raise IllegalActionError("no trap or obstacle waits for a check")
    inputs, target = command["inputs"], command["target"]
    member, _ = _score(state, inputs)
    under = inputs["against"] in ABILITIES
    rolls = [ctx.dice.roll(1, 20) for _ in range(1 if challenge["edge"] == 0 else 2)]
    # Advantage keeps the roll that helps: the lower for roll-under, the higher for roll-over.
    helps_low = under == (challenge["edge"] > 0)
    natural = min(rolls) if helps_low else max(rolls)
    total = natural + inputs["modifier"]
    if under:
        success = natural == 1 or (natural != 20 and total <= target["value"])
        need = f"{target['value']} or less"
        ranges = [{"outcome": "success", "max": target["value"]}, {"outcome": "failure", "min": target["value"] + 1}]
    else:
        success = total >= target["value"]
        need = f"{target['value']} or more"
        ranges = [{"outcome": "success", "min": target["value"]}, {"outcome": "failure", "max": target["value"] - 1}]
    result = "Success" if success else "Failure"
    challenge["status"] = "resolved" if success else "failed"
    challenge.pop("hidden", None)
    sprung = [] if success else [wake(f"{member['name']} fails the check against the {challenge['kind']}")]
    return [
        {
            "type": "mechanics", "procedure": "encounter_check", "outcome": result.lower(), "dice": "d20", "rolls": rolls,
            "total": total, "target": {"compare": "<=" if under else ">="}, "ranges": ranges,
            "detail": f"d20 {', '.join(map(str, rolls))}, kept {natural}, modifier {inputs['modifier']:+d} = {total} vs {target['value']}",
            "text": f"{member['name']} checks {inputs['against']} against the {challenge['kind']}: rolled {total}, needs {need}. {result}.",
        },
        *sprung,
    ]
