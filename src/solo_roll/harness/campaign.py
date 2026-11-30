"""The campaign folder: where the engine keeps its state and writes into the vault.

Layout under the campaign folder:
  campaign.json          plugin list
  settings.json          campaign settings, changed by the player during play
  preferences.json       table preferences (layout, map display options, theme), written by `preferences.TablePreferences`
  engine/state.json      engine state, written only by the engine
  engine/chat.jsonl      the chat history of every session, written only by the engine
  vault/                 the Obsidian vault, laid out by `vault.create_vault`
  vault/State.md         read-only state note, rewritten after every command
  vault/Sessions/Raw/    one raw log per session
  referee/               the Referee's secret notes, outside the vault
  referee/conversations/ the saved Referee conversations, one JSONL file each (ADR 0007)
"""
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .errors import CampaignFileError, CampaignVersionError
from .mapstate import add_map, place_party
from .vault import create_vault, write_character_notes, write_state_note

__all__ = ["STATE_VERSION", "CampaignPaths", "create_campaign", "load_json", "load_state", "write_json"]

STATE_VERSION = 1
"""The version of the `state.json` format, the many-maps format of ADR 0006."""


@dataclass(frozen=True)
class CampaignPaths:
    root: Path

    @property
    def settings(self) -> Path:
        return self.root / "campaign.json"

    @property
    def campaign_settings(self) -> Path:
        return self.root / "settings.json"

    @property
    def preferences(self) -> Path:
        return self.root / "preferences.json"

    @property
    def state(self) -> Path:
        return self.root / "engine" / "state.json"

    @property
    def chat_history(self) -> Path:
        return self.root / "engine" / "chat.jsonl"

    @property
    def vault(self) -> Path:
        return self.root / "vault"

    @property
    def state_note(self) -> Path:
        return self.vault / "State.md"

    @property
    def referee(self) -> Path:
        return self.root / "referee"

    @property
    def conversations(self) -> Path:
        return self.referee / "conversations"

    def raw_log(self, session: int) -> Path:
        return self.vault / "Sessions" / "Raw" / f"Session {session:03d}.md"

    def is_engine_written(self, resolved: Path) -> bool:
        """True for a vault file that only the engine writes. `resolved` must be a resolved path."""
        vault = self.vault.resolve()
        return resolved == vault / "State.md" or resolved.is_relative_to(vault / "Sessions" / "Raw")


def load_json(path: Path) -> dict[str, Any]:
    if not path.exists():
        raise CampaignFileError(f"not found: {path}")
    try:
        return json.loads(path.read_text())
    except json.JSONDecodeError as exc:
        raise CampaignFileError(f"invalid JSON in {path}: {exc}") from exc


def load_state(paths: CampaignPaths) -> dict[str, Any]:
    """The engine state of the campaign. Raises `CampaignVersionError` for a state in another format."""
    state = load_json(paths.state)
    version = state.get("version")
    if version is None:
        raise CampaignVersionError(
            f"The campaign at {paths.root} uses the old one-map save format, which this harness cannot open. "
            "Start a new campaign."
        )
    if version != STATE_VERSION:
        raise CampaignVersionError(
            f"The campaign at {paths.root} has save format version {version}; this harness reads version {STATE_VERSION}."
        )
    return state


def write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(payload, indent=2) + "\n")
    tmp.replace(path)


def create_campaign(
    root: Path,
    plugins: list[str],
    map_data: dict[str, Any] | None,
    start: str | None,
    party: list[dict[str, Any]],
    name: str | None = None,
    settings: dict[str, dict[str, Any]] | None = None,
    map_id: str = "level-1",
    extra_maps: dict[str, dict[str, Any]] | None = None,
    premise: str = "",
) -> Path:
    """Write a new campaign folder with `map_data` as its active map `map_id` and the party token in `start`.

    `map_data` is one map in the save format of `mapstate`; `start` becomes explored. With `map_data` None
    the campaign holds no map and no active map, so the Referee's opening turn makes them.

    It also writes the vault and the referee folder. `name` defaults to the folder name.
    `settings` is the starting `settings.json`, `section -> key -> value`; with none the file is not written.
    `extra_maps` holds more maps by id, stored as they are, hidden unless they set their own `fog`.
    `premise` goes into the campaign note; an empty one leaves it for the Referee to write.
    """
    paths = CampaignPaths(Path(root))
    if paths.settings.exists():
        raise CampaignFileError(f"a campaign already exists at {paths.root}")
    if map_data is not None and start not in map_data["areas"]:
        raise CampaignFileError(f"start area '{start}' is not on the map")
    write_json(paths.settings, {"plugins": list(plugins), "name": name or paths.root.name})
    if settings:
        write_json(paths.campaign_settings, settings)
    state: dict[str, Any] = {
        "version": STATE_VERSION,
        "session": 1,
        "party": {"members": list(party)},
        "maps": {},
        "active_map": None,
    }
    if map_data is not None:
        add_map(state, map_id, map_data)
    for extra_id, extra in (extra_maps or {}).items():
        add_map(state, extra_id, extra)
    if map_data is not None:
        place_party(state, map_id, start)
    write_json(paths.state, state)
    create_vault(paths, name or paths.root.name, list(plugins), premise)
    write_state_note(paths, state)
    write_character_notes(paths, state)
    return paths.root
