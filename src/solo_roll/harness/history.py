"""The chat history: every chat entry of a campaign, across sessions, in play order.

The engine appends to `engine/chat.jsonl`, one JSON object per line, and nothing rewrites it.
Each entry has `session` and `type`:
  player     {text}     the player's free text
  narration  {text}     the Referee's narration of one turn, the text after its last tool call
  events     {events}   the engine events of one command, with hidden events kept
"""
import json
from typing import TYPE_CHECKING, Any

from .playerview import player_events

if TYPE_CHECKING:
    from .campaign import CampaignPaths

__all__ = ["player_history", "read_history", "record_history"]


def record_history(paths: "CampaignPaths", session: int, entries: list[dict[str, Any]]) -> None:
    path = paths.chat_history
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a") as log:
        for entry in entries:
            log.write(json.dumps({"session": session, **entry}) + "\n")


def read_history(paths: "CampaignPaths") -> list[dict[str, Any]]:
    if not paths.chat_history.exists():
        return []
    return [json.loads(line) for line in paths.chat_history.read_text().splitlines() if line.strip()]


def player_history(paths: "CampaignPaths") -> list[dict[str, Any]]:
    """The chat history for the browser: hidden events are left out, and an entry left with no events is dropped."""
    shown = []
    for entry in read_history(paths):
        if entry["type"] == "events":
            entry = {**entry, "events": player_events(entry["events"])}
            if not entry["events"]:
                continue
        shown.append(entry)
    return shown
