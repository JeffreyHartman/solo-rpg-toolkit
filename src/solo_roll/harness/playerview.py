"""What the browser may see: the engine state and events without the secrets the Referee keeps.

An encounter outcome with `hidden: True` (an unfound trap or a secret) and an event with `hidden: True`
stay in engine state and in what the Referee reads. A wake is for the server, so the browser never
gets one. `mapstate.player_maps` decides what of the maps is shown.
"""
import copy
from typing import Any

from .mapstate import player_maps
from .registry import WAKE, Event

__all__ = ["player_events", "player_state", "visible_outcomes"]


def visible_outcomes(outcomes: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [o for o in outcomes if not o.get("hidden")]


def player_state(state: dict[str, Any]) -> dict[str, Any]:
    """A copy of `state` for the player."""
    shown = copy.deepcopy(state)
    current = shown.get("encounter", {}).get("current")
    if current:
        current["outcomes"] = visible_outcomes(current["outcomes"])
    player_maps(shown)
    return shown


def player_events(events: list[Event]) -> list[Event]:
    """`events` without the hidden ones and the wakes, and without hidden outcomes inside the rest."""
    shown = []
    for event in events:
        if event.get("hidden") or event["type"] == WAKE:
            continue
        if "outcomes" in event:
            event = {**event, "outcomes": visible_outcomes(event["outcomes"])}
        shown.append(event)
    return shown
