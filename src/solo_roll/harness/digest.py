"""The digest: one short line for each command whose events the Referee has not seen (ADR 0005).

It reads the `events` entries of the chat history, so the events have no second log.
"""
from typing import Any

from .registry import Event

__all__ = ["DIGEST_HEAD", "digest"]

DIGEST_HEAD = "What changed after your last turn, without you:"

SKIPPED = {"session_ended", "session_started"}
"""Event types that say nothing about the game."""


def digest(entries: list[dict[str, Any]]) -> str | None:
    """The digest of chat history `entries`, or None when none of them holds an event worth a line."""
    lines = [line for entry in entries if entry["type"] == "events" if (line := group_line(entry["events"]))]
    if not lines:
        return None
    return "\n".join([DIGEST_HEAD, *(f"- {line}" for line in lines)])


def group_line(events: list[Event]) -> str:
    """The texts of one command's events in order, without a text that an earlier one already holds.

    An edit's mechanics card says "Brannoc gains rope. Reason: ..." and its next event "Brannoc gains rope.".
    The `moved` events of a route are left out, because its route card names every area.
    """
    texts: list[str] = []
    for event in events:
        text = str(event.get("text") or "").strip()
        if event["type"] in SKIPPED or event.get("route") or not text or any(text.rstrip(".") in kept for kept in texts):
            continue
        texts.append(text)
    return " ".join(texts)
