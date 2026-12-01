"""The Referee adapter interface and the parts every adapter shares."""
import json
from collections.abc import AsyncIterator, Sequence
from dataclasses import dataclass
from typing import Any, Protocol

from ..campaign import CampaignPaths
from ..playerview import player_state
from ..vault import session_note
from .events import RefereeEvent

__all__ = [
    "HIDDEN_PART", "ContextPart", "Referee", "TurnInput", "context_part", "end_session_request", "opening_request", "player_parts", "prompt_parts",
    "recap_request", "session_opening", "turn_prompt",
]

ContextPart = dict[str, Any]
"""One thing the Referee got in a turn, for the context drawer: `{label, chars, text, kind}`.

`kind` is `system`, `opening`, `state`, `digest` or `input` for a part of the prompt, and `tool` for a tool result.
"""

HIDDEN_PART = "(The player does not see this part.)"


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
    digest (`Engine.unseen_digest`), if any, with the player's input, and yields `events.RefereeEvent`s until a `done` event.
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


def context_part(label: str, text: str, kind: str = "tool") -> ContextPart:
    return {"label": label, "chars": len(text), "text": text, "kind": kind}


def player_parts(parts: Sequence[ContextPart], player_input: str, digest: str | None) -> list[dict[str, Any]]:
    """The browser copy of `parts`: `{label, chars, text}`, where `chars` is what the Referee got.

    The state is the player view, the digest and the input are the player copies the caller gives,
    and a tool result shows no text, since its output can hold any secret.
    """
    shown = []
    for part in parts:
        kind = part["kind"]
        if kind in ("system", "opening"):
            text = part["text"]
        elif kind == "state":
            text = json.dumps(player_state(json.loads(part["text"])), indent=2)
        elif kind == "digest":
            text = digest or HIDDEN_PART
        elif kind == "input":
            text = player_input
        else:
            text = HIDDEN_PART
        shown.append({"label": part["label"], "chars": part["chars"], "text": text})
    return shown


def prompt_parts(
    player_input: str,
    snapshot: dict[str, Any],
    opening: str | None,
    system: str | None = None,
    digest: str | None = None,
) -> list[ContextPart]:
    """The parts of `turn_prompt`, plus the system prompt when the adapter has one."""
    parts = [context_part("System prompt", system, "system")] if system is not None else []
    if opening:
        parts.append(context_part("Session opening", opening, "opening"))
    parts.append(context_part("State snapshot", json.dumps(snapshot, indent=2), "state"))
    if digest:
        parts.append(context_part("Digest", digest, "digest"))
    parts.append(context_part("Player input", player_input, "input"))
    return parts


def turn_prompt(
    player_input: str, snapshot: dict[str, Any], opening: str | None = None, digest: str | None = None
) -> str:
    """The user message for one turn: the session opening on a conversation's first turn, the state snapshot,
    the digest when events happened after the Referee's last turn, then the player's input."""
    head = f"<session>\n{opening}\n</session>\n\n" if opening else ""
    changes = f"<digest>\n{digest}\n</digest>\n\n" if digest else ""
    return f"{head}<state>\n{json.dumps(snapshot, indent=2)}\n</state>\n\n{changes}{player_input}"


def end_session_request(paths: CampaignPaths, session: int, current: int | None = None) -> str:
    """The turn input at End session: write the clean session note from the raw log, then update the records.

    `current` is the session about to start when `session` owes its write-up. If sessions were played between
    them, the request says to keep what those later sessions wrote in the records.
    """
    raw = _raw(paths, session)
    later = (
        "Sessions after it already updated the records: where a record says what a later session established, keep that.\n"
        if current is not None and current > session + 1 else ""
    )
    return (
        f"The player ended session {session}. Do not narrate. Do this, then reply with one line that names the note:\n"
        f"1. Read the raw log `{raw}`.\n"
        f"2. Write the clean session note `Sessions/Session {session:03d} - <Title>.md`, with a short title of your choice, "
        f"frontmatter `type: session` and `session: {session}`, a summary of what happened in play order, "
        "and [[wikilinks]] to the records it mentions. Add its line to `Sessions/_index.md`.\n"
        "3. Update the records in `NPCs/` and `Locations/` that the session touched (status, location, what changed), "
        "and write records that are missing, with a line in each folder index.\n"
        f"{later}"
        "Follow `Conventions.md`."
    )


def recap_request(paths: CampaignPaths, session: int, owed: Sequence[int] = ()) -> str:
    """The turn input of the recap at the start of `session`: retell the previous session from its note, or from its raw log.

    The recap also reads the raw log of each earlier session in `owed`, whose write-up has not run.
    """
    previous = session - 1
    note = session_note(paths, previous)
    if note is not None:
        source = f"the session note `{note.relative_to(paths.vault).as_posix()}` and the records that it links"
    else:
        source = f"the raw log `{_raw(paths, previous)}`, since session {previous} has no session note"
    older = [s for s in owed if s < previous]
    if older:
        logs = ", ".join(f"`{_raw(paths, s)}`" for s in older)
        names = ", ".join(map(str, older))
        source += (
            f". Session {names} has no session note yet, so read its raw log too: {logs}" if len(older) == 1
            else f". Sessions {names} have no session note yet, so read their raw logs too: {logs}"
        )
    return (
        f"The player starts session {session}. Before play, give a recap of the story so far in 3 to 6 sentences. "
        f"Read {source}. The recap is not play: do not call engine tools, do not move the story on, and end with "
        "where the party stands now."
    )


def opening_request(make_procedures: Sequence[dict[str, Any]], maps: dict[str, dict[str, Any]]) -> str:
    """The turn input of the opening turn of a campaign, which makes the first maps and places the party.

    `make_procedures` are the rows of `Engine.make_procedures`. `maps` are the maps that exist already, by id,
    which a failed opening turn left, so the Referee goes on from them and does not make them again.
    """
    if make_procedures:
        named = ", ".join(f"`{row['plugin']}/{row['procedure']}`" for row in make_procedures)
        which = "one of the make procedures" if len(make_procedures) > 1 else "the make procedure"
        first = f"Make the first dungeon map with `make_map`, source `generator`, with {which} {named}"
        params = "; ".join(
            f"`{row['plugin']}/{row['procedure']}` takes "
            + ", ".join(f"`{p['name']}` ({p['label']})" for p in row["params"])
            for row in make_procedures if row["params"]
        )
        if params:
            first += f". {params}. When a parameter gives the map a way further down, turn it on"
        first += ". Use the map id `level-1`."
    else:
        first = (
            "This campaign has no generator, so make the first dungeon map by hand with `make_map`, source `referee`, "
            "with the map id `level-1`."
        )
    existing = ""
    if maps:
        rows = "\n".join(f"- `{map_id}`: {data['name']}" for map_id, data in maps.items())
        existing = (
            f"\nThese maps exist already, from an earlier try at this turn. Go on from them, and do not make them again:\n{rows}\n"
        )
    return (
        "The player starts the campaign. This is the opening turn, and it is play. Do these steps in order:\n"
        "1. Read the premise in `_Campaign.md`. If it has none, write one line there under `## Premise`, "
        "in place of the line that says none yet.\n"
        f"2. {first}\n"
        "3. Make a small approach map by hand with `make_map`, source `referee`, with the map id `approach`: "
        "for example a road, a ruined courtyard, and the dungeon mouth. The area at the dungeon mouth holds a link "
        "to the entrance area of the dungeon map, with a label the player can read. Give that area the fog `known`, "
        "so the player sees it and the label of its link.\n"
        "4. Add the return link, from the entrance area of the dungeon map to the dungeon mouth, with `set_map`.\n"
        "5. Put the party on the approach map with `place_party`, then narrate the arrival.\n"
        "The dungeon map stays hidden until the party takes the link."
        f"{existing}"
    )


def _raw(paths: CampaignPaths, session: int) -> str:
    return paths.raw_log(session).relative_to(paths.vault).as_posix()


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
