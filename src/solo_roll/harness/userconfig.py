"""The harness user config: `$XDG_CONFIG_HOME/solo-rpg-toolkit/harness.json`.

`campaigns` is the folder of campaigns that `solo-harness serve` opens when it is given no folder. `books`
holds the pick and the last import report of each importer of the Books screen (`books.BookShelf`).
"""
import json
from collections.abc import Mapping
from pathlib import Path

from .errors import UserConfigError

__all__ = ["config_file", "save_campaigns", "save_value", "saved_campaigns", "saved_value"]


def config_file(env: Mapping[str, str], home: Path) -> Path:
    """`$XDG_CONFIG_HOME/solo-rpg-toolkit/harness.json`, which is `~/.config/solo-rpg-toolkit/harness.json` by default."""
    base = Path(env["XDG_CONFIG_HOME"]) if env.get("XDG_CONFIG_HOME") else home / ".config"
    return base / "solo-rpg-toolkit" / "harness.json"


def saved_campaigns(file: Path) -> Path | None:
    """The campaigns folder saved in `file`, or None when `file` does not exist or saves none."""
    if not file.is_file():
        return None
    folder = _read(file).get("campaigns")
    return Path(folder) if isinstance(folder, str) and folder else None


def save_campaigns(file: Path, folder: Path) -> None:
    """Save `folder` as the campaigns folder in `file`, and keep the other keys of `file` when it parses."""
    save_value(file, "campaigns", str(folder))


def saved_value(file: Path, key: str) -> object:
    """The value of `key` in `file`, or None when `file` does not exist, does not parse, or lacks the key."""
    try:
        return _read(file).get(key) if file.is_file() else None
    except UserConfigError:
        return None


def save_value(file: Path, key: str, value: object) -> None:
    """Save `value` under `key` in `file`, and keep the other keys of `file` when it parses."""
    try:
        config = _read(file) if file.is_file() else {}
    except UserConfigError:
        config = {}
    config[key] = value
    try:
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(json.dumps(config, indent=2) + "\n")
    except OSError as exc:
        raise UserConfigError(f"cannot write the harness config {file}: {exc}") from exc


def _read(file: Path) -> dict:
    try:
        config = json.loads(file.read_text())
    except (OSError, json.JSONDecodeError) as exc:
        raise UserConfigError(f"cannot read the harness config {file}: {exc}") from exc
    if not isinstance(config, dict):
        raise UserConfigError(f"the harness config {file} must be a JSON object")
    return config
