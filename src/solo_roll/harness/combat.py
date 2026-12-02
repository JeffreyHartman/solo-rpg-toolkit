"""The combat frame that the engine owns (ADR 0009).

`state["combat"]` is None outside a fight. In a fight it is
`{map, round, phase_label, rows, plugins}`:

  map           the id of the map the fight is on
  round         the round number, which the ruleset counts
  phase_label   what the ruleset says happens now, for example "party acts"
  rows          one row per foe: `{id, name, token, out}` plus the ruleset's columns, which it
                describes with `Registry.add_combat_fields`
  plugins       `plugin name -> dict` of data that only that plugin reads

A row's `token` is the id of its group token, so one fight can hold several groups. The engine
removes a group token once every row of the group is `out`. While only some rows are out, the
ruleset sends the new token label as a `token_label` event, which the engine applies.
The engine has no initiative model.
"""
from typing import Any

from . import mapstate
from .errors import IllegalActionError
from .registry import Event
from .tokens import remove_group

__all__ = ["TOKEN_LABEL", "add_row", "apply_token_label", "begin_round", "end", "find_row", "group_rows",
           "in_fight", "plugin_data", "set_out", "start", "sweep", "token_label"]

TOKEN_LABEL = "token_label"


def start(state: dict[str, Any], phase_label: str = "") -> dict[str, Any]:
    """Open a fight on the active map with no rows, and return its frame."""
    state["combat"] = {"map": mapstate.active_map_id(state), "round": 0, "phase_label": phase_label,
                       "rows": [], "plugins": {}}
    return state["combat"]


def begin_round(combat: dict[str, Any]) -> Event:
    """Count the next round and return the `round_started` event, which the chat draws as a divider."""
    combat["round"] += 1
    return {"type": "round_started", "round": combat["round"], "text": f"Round {combat['round']} starts."}


def add_row(combat: dict[str, Any], name: str, token: str | None, **columns: Any) -> dict[str, Any]:
    """Add a foe that stands in `token`'s group, with the next free id (`m1`, `m2`, ...), and return its row."""
    taken = {r["id"] for r in combat["rows"]}
    number = len(combat["rows"]) + 1
    while f"m{number}" in taken:
        number += 1
    row = {"id": f"m{number}", "name": name, "token": token, "out": False, **columns}
    combat["rows"].append(row)
    return row


def find_row(combat: dict[str, Any], row_id: str) -> dict[str, Any] | None:
    return next((r for r in combat["rows"] if r["id"] == row_id), None)


def in_fight(combat: dict[str, Any]) -> list[dict[str, Any]]:
    """The rows that are not out."""
    return [r for r in combat["rows"] if not r["out"]]


def group_rows(combat: dict[str, Any], token: str | None) -> list[dict[str, Any]]:
    """The rows of the group that `token` marks."""
    return [r for r in combat["rows"] if r["token"] == token]


def plugin_data(combat: dict[str, Any], plugin: str) -> dict[str, Any]:
    """The dict of `combat["plugins"][plugin]`, made empty when it is missing."""
    return combat.setdefault("plugins", {}).setdefault(plugin, {})


def set_out(state: dict[str, Any], row_id: str, why: str) -> list[Event]:
    """Mark the row `row_id` out of the fight, and remove its group token when the whole group is out."""
    row = find_row(state["combat"], row_id)
    if row is None:
        raise IllegalActionError(f"no foe '{row_id}' in this fight")
    row["out"] = True
    return sweep(state, why)


def sweep(state: dict[str, Any], why: str = "every foe of the group is out of the fight") -> list[Event]:
    """Remove each group token that is still on a map and whose rows are all out. Returns the token events."""
    combat = state.get("combat")
    if not combat:
        return []
    events: list[Event] = []
    for token in dict.fromkeys(r["token"] for r in combat["rows"] if r["token"]):
        rows = group_rows(combat, token)
        if all(r["out"] for r in rows) and mapstate.find_token(state, token) is not None:
            events.append(remove_group(state, token, why))
    return events


def end(state: dict[str, Any], why: str) -> list[Event]:
    """Close the fight: remove the tokens of groups that are all out, then set `state["combat"]` to None."""
    events = sweep(state, why)
    state["combat"] = None
    return events


def token_label(token: str, label: str, text: str) -> Event:
    """The event a ruleset sends when some rows of a group are out, to give its token a new `label`."""
    return {"type": TOKEN_LABEL, "token": token, "label": label, "text": text}


def apply_token_label(state: dict[str, Any], event: Event) -> None:
    """Set the label of the token that a `token_label` event names. A token that is gone is skipped."""
    found = mapstate.find_token(state, str(event.get("token") or ""))
    if found is not None:
        found[1]["label"] = event["label"]
