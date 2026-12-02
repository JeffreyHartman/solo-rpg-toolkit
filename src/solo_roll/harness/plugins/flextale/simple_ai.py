"""The FlexTale Simple AI: each monster's turn rolls an action table and, for an attack, a target table.

`decide` appends the two mechanics cards and a `monster_decision` event for the ruleset to
resolve. The result text is read by keyword: "attack" attacks, "flee" flees, and any other
action is reported without a mechanical effect. A target text with "weak" or "lowest" picks
the member with the fewest HP, "strong" or "highest" the most, and anything else the first
member still standing.
"""
from pathlib import Path
from typing import Any

from ... import combat as combat_frame
from ... import party
from ...errors import IllegalActionError
from ...registry import AUTO, REFEREE, CommandContext, Event, Registry
from .tabledata import card, roll

__all__ = ["register"]

ACTION_TABLE = "simple-ai-action"
TARGET_TABLE = "simple-ai-target"


def register(registry: Registry, data_dir: Path) -> None:
    def run(state: dict[str, Any], monster_id: str, ctx: CommandContext) -> list[Event]:
        return decide(state, monster_id, data_dir, ctx)

    registry.add_procedure(
        "simple_ai", lambda state, command, ctx: run(state, command["inputs"]["monster"], ctx), AUTO,
        label="Monster action", inputs={"monster": {"type": "string", "label": "Monster id"}},
        starters=(REFEREE,),
    )
    registry.add_trigger("monster_turn", lambda state, event, ctx: run(state, event["monster"], ctx))


def decide(state: dict[str, Any], monster_id: str, data_dir: Path, ctx: CommandContext) -> list[Event]:
    combat = state.get("combat")
    monster = combat_frame.find_row(combat, monster_id) if combat else None
    if monster is None or monster["out"]:
        return []
    who = party.monster_label(monster)
    action = roll(data_dir, ACTION_TABLE, ctx.dice)
    text = action["result"]
    kind = "attack" if "attack" in text.lower() else "flee" if "flee" in text.lower() else "other"
    events = [card("simple-ai-action", action, who, kind)]
    decision: Event = {"type": "monster_decision", "monster": monster_id, "kind": kind, "action": text,
                       "target": None, "text": f"{who} chooses: {text}."}
    if kind == "attack":
        target = roll(data_dir, TARGET_TABLE, ctx.dice)
        pick = _pick(target["result"])
        events.append({**card("simple-ai-target", target, who, pick), "fold": True})
        decision["target"] = _pick_member(state, pick)
    return [*events, decision]


def _pick(text: str) -> str:
    low = text.lower()
    if "weak" in low or "lowest" in low:
        return "weakest"
    if "strong" in low or "highest" in low:
        return "strongest"
    return "first"


def _pick_member(state: dict[str, Any], pick: str) -> str:
    members = party.standing(state)
    if not members:
        raise IllegalActionError("no party member is standing to be attacked")
    if pick == "weakest":
        return min(members, key=party.hit_points)["name"]
    if pick == "strongest":
        return max(members, key=party.hit_points)["name"]
    return members[0]["name"]
