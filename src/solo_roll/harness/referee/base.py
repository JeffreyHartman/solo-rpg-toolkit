"""The Referee adapter interface and the parts every adapter shares."""
import json
from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Any, Protocol

from ..campaign import CampaignPaths
from ..vault import session_note
from .events import RefereeEvent

__all__ = ["ContextPart", "Referee", "TurnInput", "context_part", "end_session_request", "prompt_parts", "recap_request", "session_opening", "turn_prompt"]

ContextPart = dict[str, Any]
"""One thing the Referee got in a turn, for the context drawer: `{label, chars, text}`."""


@dataclass(frozen=True)
class TurnInput:
    player_input: str
    snapshot: dict[str, Any]
    prompt: str
    conversation: int = 1
    model: str = ""
    effort: str = ""
    digest: str | None = None


class Referee(Protocol):
    """The Referee of one campaign, one conversation per session.

    `turn` reads a fresh state snapshot from the engine, sends it and the
    digest (`Engine.take_digest`), if any, with the player's input, and yields `events.RefereeEvent`s until a `done` event.
    The first turn of each conversation also sends `session_opening`.
    """

    def turn(self, player_input: str, digest: str | None = None) -> AsyncIterator[RefereeEvent]: ...

    async def close(self) -> None: ...

    async def new_session(self) -> None:
        """End the conversation. The next turn starts a new one from the engine state and the vault."""

    async def set_model(self, model: str) -> None:
        """Use `model` from the next turn on, in the same conversation."""

    async def set_effort(self, effort: str) -> None:
        """Use `effort` from the next turn on, in the same conversation."""

    async def compact(self) -> None:
        """Summarize the conversation now. The harness never compacts unless the player asks."""

    async def context_usage(self) -> int | None:
        """Tokens in the current conversation, or None before its first turn."""

    def turn_context(self) -> list[ContextPart]:
        """What the Referee got in the latest turn, in order: the prompt parts, then each tool result."""


def context_part(label: str, text: str) -> ContextPart:
    return {"label": label, "chars": len(text), "text": text}


def prompt_parts(
    player_input: str,
    snapshot: dict[str, Any],
    opening: str | None,
    system: str | None = None,
    digest: str | None = None,
) -> list[ContextPart]:
    """The parts of `turn_prompt`, plus the system prompt when the adapter has one."""
    parts = [context_part("System prompt", system)] if system is not None else []
    if opening:
        parts.append(context_part("Session opening", opening))
    parts.append(context_part("State snapshot", json.dumps(snapshot, indent=2)))
    if digest:
        parts.append(context_part("Digest", digest))
    parts.append(context_part("Player input", player_input))
    return parts


def turn_prompt(
    player_input: str, snapshot: dict[str, Any], opening: str | None = None, digest: str | None = None
) -> str:
    """The user message for one turn: the session opening on a conversation's first turn, the state snapshot,
    the digest when events happened after the Referee's last turn, then the player's input."""
    head = f"<session>\n{opening}\n</session>\n\n" if opening else ""
    changes = f"<digest>\n{digest}\n</digest>\n\n" if digest else ""
    return f"{head}<state>\n{json.dumps(snapshot, indent=2)}\n</state>\n\n{changes}{player_input}"


def end_session_request(paths: CampaignPaths, session: int) -> str:
    """The turn input at End session: write the clean session note from the raw log, then update the records."""
    raw = paths.raw_log(session).relative_to(paths.vault).as_posix()
    return (
        f"The player ended session {session}. Do not narrate. Do this, then reply with one line that names the note:\n"
        f"1. Read the raw log `{raw}`.\n"
        f"2. Write the clean session note `Sessions/Session {session:03d} - <Title>.md`, with a short title of your choice, "
        f"frontmatter `type: session` and `session: {session}`, a summary of what happened in play order, "
        "and [[wikilinks]] to the records it mentions. Add its line to `Sessions/_index.md`.\n"
        "3. Update the records in `NPCs/` and `Locations/` that the session touched (status, location, what changed), "
        "and write records that are missing, with a line in each folder index.\n"
        "Follow `Conventions.md`."
    )


def recap_request(paths: CampaignPaths, session: int) -> str:
    """The turn input of the recap at the start of `session`: retell the previous session from its note, or from its raw log."""
    previous = session - 1
    note = session_note(paths, previous)
    if note is not None:
        source = f"the session note `{note.relative_to(paths.vault).as_posix()}` and the records that it links"
    else:
        source = f"the raw log `{paths.raw_log(previous).relative_to(paths.vault).as_posix()}`, since session {previous} has no session note"
    return (
        f"The player starts session {session}. Before play, give a recap of the story so far in 3 to 6 sentences. "
        f"Read {source}. The recap is not play: do not call engine tools, do not move the story on, and end with "
        "where the party stands now."
    )


def session_opening(paths: CampaignPaths, session: int) -> str:
    """What the first turn of a conversation tells the Referee: it remembers nothing, so it reads the vault."""
    reads = ["`Home.md`", "`_Campaign.md`"]
    earlier = [n for n in (session_note(paths, s) for s in range(session - 1, 0, -1)) if n is not None]
    if earlier:
        reads.append(f"`{earlier[0].relative_to(paths.vault).as_posix()}`")
    elif session > 1:
        reads.append("the raw logs in `Sessions/Raw/`")
    return (
        f"Session {session} starts. This is a new conversation: you remember nothing from earlier sessions. "
        f"Before you narrate, learn the story from the vault: read {', '.join(reads)}, "
        "and follow their links to the records you need."
    )
