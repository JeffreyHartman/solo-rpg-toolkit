"""The light: the engine's list of light sources, its burn on the turn clock, and the `light` command (ADR 0009).

`state["light"]` is a list of `{id, source, bearer, remaining: {value, max}}`. `bearer` is the name of a party
member, or None for a source that no member holds yet. The ruleset keeps the turn clock in phase 2 and emits the
`turn` event; the engine burns one from each `remaining` on that event, and a source at 0 leaves the list.

A ruleset answers the `light_requested` event with a `light_lit` event,
`{"type": "light_lit", "source", "bearer", "turns", "text"}`, and the engine adds the source to the list.

A `light` command is `{"type": "light", "op", ...}`, from the player:
  {"op": "light", "who", "source"}                    a party member lights a source: a direct action, which
                                                      emits `light_requested`
  {"op": "remove", "id"}                              a `free` edit: one `field_edited` event
  {"op": "set", "id", "cell": "bearer", "value"}      a `free` edit: one `field_edited` event
  {"op": "set", "id", "cell": "remaining", "part", "value"}
                                                      a `correction` of `value` or `max`: one "Player edit" card;
                                                      a source corrected to 0 leaves the list
"""
from typing import Any

from .errors import IllegalActionError
from .fieldedits import FIELD_EDITED, PLAYER_EDIT
from .registry import Event

__all__ = [
    "LIGHT",
    "LIGHT_LIT",
    "LIGHT_OUT",
    "LIGHT_REQUESTED",
    "TURN",
    "burn",
    "light_command",
    "lit",
    "new_source",
    "renamed",
    "status",
]

LIGHT = "light"
LIGHT_REQUESTED = "light_requested"
LIGHT_LIT = "light_lit"
LIGHT_OUT = "light_out"
TURN = "turn"
REMAINING_PARTS = ("value", "max")


def new_source(sources: list[dict[str, Any]], source: str, bearer: str | None, turns: int) -> dict[str, Any]:
    """A source with a full track of `turns` and an id that no source in `sources` holds."""
    taken = [int(s["id"][1:]) for s in sources if str(s.get("id", "")).startswith("l") and s["id"][1:].isdigit()]
    return {"id": f"l{max(taken, default=0) + 1}", "source": source, "bearer": bearer,
            "remaining": {"value": turns, "max": turns}}


def burn(state: dict[str, Any], event: Event) -> list[Event]:
    """Burn one from each source on a `turn` event, and drop each source that reaches 0 with a `light_out` event."""
    sources = state.setdefault(LIGHT, [])
    out: list[Event] = []
    for source in list(sources):
        source["remaining"]["value"] -= 1
        if source["remaining"]["value"] <= 0:
            sources.remove(source)
            out.append(_out_event(source))
    return out


def lit(state: dict[str, Any], event: Event) -> list[Event]:
    """Add the source of a ruleset's `light_lit` event to the list, and write its new id into the event."""
    turns = event.get("turns")
    if type(turns) is not int or turns <= 0:
        raise IllegalActionError(f"a light source burns for a positive whole number of turns, got {turns!r}")
    _member(state, event.get("bearer"))
    sources = state.setdefault(LIGHT, [])
    source = new_source(sources, str(event["source"]), event["bearer"], turns)
    sources.append(source)
    event["id"] = source["id"]
    return []


def light_command(state: dict[str, Any], command: dict[str, Any]) -> list[Event]:
    op = command.get("op")
    if op == "light":
        who = _member(state, command.get("who"))
        name = str(command.get("source") or "").strip()
        if not name:
            raise IllegalActionError("name the light source to light, for example a torch")
        return [{"type": LIGHT_REQUESTED, "who": who, "source": name, "text": f"{who} lights a {name}."}]
    sources = state.setdefault(LIGHT, [])
    source = next((s for s in sources if s["id"] == command.get("id")), None)
    if source is None:
        raise IllegalActionError(f"no light source {command.get('id')!r}")
    label = _label(source)
    if op == "remove":
        sources.remove(source)
        return [_edited(source, "remove", None, None, source, None, f"Light − {label}")]
    if op != "set":
        raise IllegalActionError(f"a light edit lights, removes, or changes a source, not {op!r}")
    cell = command.get("cell")
    if cell == "bearer":
        old, new = source["bearer"], _member(state, command.get("value"))
        source["bearer"] = new
        return [_edited(source, "set", "bearer", None, old, new, f"Light {label} bearer {old or 'nobody'} → {new}")]
    if cell != "remaining":
        raise IllegalActionError(f"a light source has a bearer and a remaining time, not {cell!r}")
    return _correct(sources, source, command.get("part"), command.get("value"))


def renamed(state: dict[str, Any], event: Event) -> list[Event]:
    """Give each source that the renamed member of a `member_renamed` event bears the member's new name."""
    for source in state.get(LIGHT, []):
        if source["bearer"] == event["old"]:
            source["bearer"] = event["new"]
    return []


def status(sources: list[dict[str, Any]]) -> str:
    """Each source as "torch 4/6 (Aldo)", joined with commas, or "darkness" when none burns."""
    return ", ".join(_label(s) for s in sources) or "darkness"


def _correct(sources: list[dict[str, Any]], source: dict[str, Any], part: Any, value: Any) -> list[Event]:
    if part not in REMAINING_PARTS:
        raise IllegalActionError(f"a correction of the remaining time sets its value or its max, not {part!r}")
    if type(value) is not int:
        try:
            value = int(str(value).strip())
        except ValueError:
            raise IllegalActionError(f"the remaining time is a whole number of turns, got {value!r}") from None
    track = source["remaining"]
    if value < 0 or (part == "value" and value > track["max"]):
        raise IllegalActionError(f"the remaining time must be from 0 to {track['max']}, got {value}")
    before, old = _label(source), dict(track)
    track[part] = value
    track["value"] = min(track["value"], track["max"])
    card: Event = {
        "type": "mechanics", "procedure": "set_field", "outcome": "edit", "dice": "", "rolls": [], "total": None,
        "who": source["bearer"], "field": LIGHT, "op": "set", "row": source["id"],
        "cell": "remaining", "part": part, "old": old, "new": dict(track),
        "text": f"{PLAYER_EDIT}. Light: {before} → {_label(source)}",
    }
    if track["value"] > 0:
        return [card]
    sources.remove(source)
    return [card, _out_event(source)]


def _edited(source: dict[str, Any], op: str, cell: str | None, part: str | None, old: Any, new: Any, text: str) -> Event:
    return {"type": FIELD_EDITED, "who": source["bearer"], "field": LIGHT, "op": op, "row": source["id"],
            "cell": cell, "part": part, "old": old, "new": new, "text": text}


def _out_event(source: dict[str, Any]) -> Event:
    holder = f"{source['bearer']}'s" if source["bearer"] else "The"
    return {"type": LIGHT_OUT, "id": source["id"], "source": source["source"], "bearer": source["bearer"],
            "text": f"{holder} {source['source']} burns out."}


def _member(state: dict[str, Any], name: Any) -> str:
    if not any(m["name"] == name for m in state["party"]["members"]):
        raise IllegalActionError(f"a light source is held by a party member, and there is none named {name!r}")
    return str(name)


def _label(source: dict[str, Any]) -> str:
    track = source["remaining"]
    held = f" ({source['bearer']})" if source["bearer"] else ""
    return f"{source['source']} {track['value']}/{track['max']}{held}"
