"""The Referee command `token`: place, move, or remove a monster or NPC token (ADR 0006, issue #53).

    {"type": "token", "change": "place", "kind": "monster" | "npc", "ref", "label"?, "area", "map"?, "reason"}
    {"type": "token", "change": "move", "id", "area", "reason"}
    {"type": "token", "change": "remove", "id", "reason"}

A monster token needs a `label`. `map` defaults to the active map. The event of a change that the
party cannot see is hidden, so the player gets no card and the raw log keeps it. A move into or out of
the visible area gives a hidden event with both areas and a card that names only the visible one.
"""
from typing import Any

from . import mapstate
from .errors import IllegalActionError
from .registry import Event

__all__ = ["CHANGES", "place_group", "remove_group", "token"]

CHANGES = ("place", "move", "remove")
PLACED_KINDS = ("monster", "npc")


def token(state: dict[str, Any], command: dict[str, Any]) -> list[Event]:
    change = command.get("change")
    if change not in CHANGES:
        raise IllegalActionError(f"token change must be one of {', '.join(CHANGES)}, got {change!r}")
    reason = str(command.get("reason") or "").strip()
    if not reason:
        raise IllegalActionError(f"token {change} needs a reason")
    if change == "place":
        return [_place(state, command, reason)]
    map_id, found = _placed_token(state, command.get("id"))
    if change == "remove":
        mapstate.remove_token(state, found["id"])
        where = _area_name(state, map_id, found["area"])
        return [_event(state, map_id, [found["area"]], "removed", found,
                       f"{_who(found)} leaves {where}. Reason: {reason}", reason)]
    to = command.get("area")
    _check_area(state, map_id, to)
    before = found["area"]
    mapstate.move_token(state, found["id"], to)
    text = f"{_who(found)} moves from {_area_name(state, map_id, before)} to {_area_name(state, map_id, to)}. Reason: {reason}"
    moved = _event(state, map_id, [before, to], "moved", found, text, reason, {"from": before})
    seen = mapstate.visible_area(state, map_id)
    if (before == seen) == (to == seen):
        return [moved]
    return [{**moved, "hidden": True}, _edge_card(state, map_id, found, reason)]


def place_group(state: dict[str, Any], area_id: str, ref: str, label: str, why: str) -> Event:
    """Place a monster token for one group in `area_id` of the active map, for an encounter procedure."""
    return _place(state, {"kind": "monster", "ref": ref, "label": label, "area": area_id}, why)


def remove_group(state: dict[str, Any], token_id: str, why: str) -> Event:
    """Remove the monster or NPC token `token_id`, for a fight whose group is all out, and return its event."""
    map_id, found = _placed_token(state, token_id)
    mapstate.remove_token(state, token_id)
    where = _area_name(state, map_id, found["area"])
    return _event(state, map_id, [found["area"]], "removed", found, f"The token of {_who(found)} leaves {where}: {why}.", why)


def _place(state: dict[str, Any], command: dict[str, Any], reason: str) -> Event:
    kind = command.get("kind")
    if kind not in PLACED_KINDS:
        raise IllegalActionError(
            f"token kind must be monster or npc, got {kind!r}; the party token moves only with move or place_party"
        )
    ref = str(command.get("ref") or "").strip()
    if not ref:
        what = "a bestiary key" if kind == "monster" else "the name of the NPC's vault record"
        raise IllegalActionError(f"a {kind} token needs a ref: {what}")
    label = str(command.get("label") or "").strip()
    if kind == "monster" and not label:
        raise IllegalActionError("a monster token needs a label that says the size of the group, for example '3 goblins'")
    map_id = command.get("map") or mapstate.active_map_id(state)
    if mapstate.find_map(state, map_id) is None:
        raise IllegalActionError(f"no map {map_id!r} (maps: {', '.join(mapstate.maps(state)) or 'none'})")
    _check_area(state, map_id, command.get("area"))
    new = {"kind": kind, "ref": ref, "area": command["area"], **({"label": label} if label else {})}
    placed = mapstate.add_token(state, map_id, new)
    text = f"{_who(placed)} {'appear' if kind == 'monster' else 'appears'} in {_area_name(state, map_id, placed['area'])}. Reason: {reason}"
    return _event(state, map_id, [placed["area"]], "placed", placed, text, reason)


def _placed_token(state: dict[str, Any], token_id: Any) -> tuple[str, dict[str, Any]]:
    found = mapstate.find_token(state, str(token_id or ""))
    if found is None:
        raise IllegalActionError(f"no token {token_id!r}")
    if found[1]["kind"] == "party":
        raise IllegalActionError("the party token moves only with move or place_party")
    return found[0], dict(found[1])


def _check_area(state: dict[str, Any], map_id: str, area_id: Any) -> None:
    areas = mapstate.maps(state)[map_id]["areas"]
    if area_id not in areas:
        raise IllegalActionError(f"map '{map_id}' has no area {area_id!r} (areas: {', '.join(areas)})")


def _event(
    state: dict[str, Any], map_id: str, area_ids: list[str], change: str, the_token: dict[str, Any],
    text: str, reason: str, extra: dict[str, Any] | None = None,
) -> Event:
    current = mapstate.find_token(state, the_token["id"])
    event: Event = {
        "type": "token", "change": change, "map": map_id, "token": dict(current[1]) if current else the_token,
        "reason": reason, "text": text, **(extra or {}),
    }
    if mapstate.visible_area(state, map_id) not in area_ids:
        event["hidden"] = True
    return event


def _edge_card(state: dict[str, Any], map_id: str, before: dict[str, Any], reason: str) -> Event:
    """The card of a token move into or out of the visible area, which says only what the party sees there.

    A token that leaves keeps its position before the move, and one that arrives names no area it came from.
    """
    seen = mapstate.visible_area(state, map_id)
    plural = before["kind"] == "monster"
    if before["area"] == seen:
        shown, verb = before, "leave" if plural else "leaves"
    else:
        shown, verb = dict(mapstate.find_token(state, before["id"])[1]), "arrive in" if plural else "arrives in"
    return {
        "type": "token", "change": "moved", "map": map_id, "token": shown, "reason": reason,
        "text": f"{_who(before)} {verb} {_area_name(state, map_id, seen)}. Reason: {reason}",
    }


def _who(the_token: dict[str, Any]) -> str:
    return the_token.get("label") or the_token["ref"]


def _area_name(state: dict[str, Any], map_id: str, area_id: str) -> str:
    return mapstate.maps(state)[map_id]["areas"][area_id]["name"]
