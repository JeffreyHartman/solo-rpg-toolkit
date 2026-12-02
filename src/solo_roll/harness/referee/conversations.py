"""`Conversations`: the saved Referee conversations of one campaign, in `referee/conversations/` (ADR 0007).

It is an Agent SDK session store. The SDK appends each transcript line of the
conversation to `<conversation id>.jsonl` as the turn runs, and loads that file
to resume the conversation. `sessions.json` maps each session number to the
conversation that a resume of that session continues.
"""
import json
import uuid
from pathlib import Path
from typing import Any

from ..campaign import CampaignPaths, load_json, write_json

__all__ = ["Conversations"]


class Conversations:
    def __init__(self, paths: CampaignPaths):
        self._folder = paths.conversations
        self._index = paths.conversations / "sessions.json"
        self._saved: dict[str, set[str]] = {}

    async def append(self, key: dict[str, Any], entries: list[dict[str, Any]]) -> None:
        """Add `entries` to the conversation file. An entry whose `uuid` is already saved is skipped.

        The SDK retries a failed batch, so a batch can repeat entries that already reached the file.
        """
        path = self._file(key)
        if path is None:
            return
        conversation = key["session_id"]
        if conversation not in self._saved:
            self._saved[conversation] = {e["uuid"] for e in await self.load(key) or [] if "uuid" in e}
        saved = self._saved[conversation]
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("a") as log:
            for entry in entries:
                if "uuid" in entry:
                    if entry["uuid"] in saved:
                        continue
                    saved.add(entry["uuid"])
                log.write(json.dumps(entry) + "\n")

    async def load(self, key: dict[str, Any]) -> list[dict[str, Any]] | None:
        path = self._file(key)
        if path is None or not path.is_file():
            return None
        return [json.loads(line) for line in path.read_text().splitlines() if line.strip()]

    def of(self, session: int) -> str | None:
        """The id of the conversation saved for `session`, or None."""
        if not self._index.is_file():
            return None
        return load_json(self._index).get(str(session))

    def has(self, conversation: str) -> bool:
        path = self._file({"session_id": conversation})
        return path is not None and path.is_file()

    def length(self, conversation: str) -> int:
        """The number of entries saved for `conversation`, 0 when it has no file."""
        path = self._file({"session_id": conversation})
        if path is None or not path.is_file():
            return 0
        return sum(1 for line in path.read_text().splitlines() if line.strip())

    def rewind(self, conversation: str, length: int) -> None:
        """Keep the first `length` entries of `conversation` and drop the rest; a `length` of 0 deletes the file."""
        path = self._file({"session_id": conversation})
        if path is None or not path.is_file():
            return
        self._saved.pop(conversation, None)
        if length == 0:
            path.unlink()
            return
        lines = [line for line in path.read_text().splitlines() if line.strip()][:length]
        path.write_text("".join(line + "\n" for line in lines))

    def begin(self, session: int, conversation: str) -> None:
        """Make `conversation` the one that a resume of `session` continues. The file of an earlier one stays."""
        index = load_json(self._index) if self._index.is_file() else {}
        write_json(self._index, {**index, str(session): conversation})

    def _file(self, key: dict[str, Any]) -> Path | None:
        """The file of a main transcript, or None for any other key.

        The Referee has no Agent tool, so a subagent key (one with a `subpath`) should never arrive.
        """
        if key.get("subpath") or not _is_uuid(key["session_id"]):
            return None
        return self._folder / f"{key['session_id']}.jsonl"


def _is_uuid(text: str) -> bool:
    try:
        return str(uuid.UUID(text)) == text
    except ValueError:
        return False
