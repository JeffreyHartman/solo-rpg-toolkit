"""The records of the vault as the markdown panel shows them (ADR 0008): one record by link or name, a title
search, and the index of every record the player may read.

A record is a markdown file in the vault. The panel never reads the raw logs in `Sessions/Raw/`, a hidden
folder such as `.obsidian/`, the Referee folder, or a file that resolves outside the vault, for example
through a symlink.
"""
import os
import re
from pathlib import Path
from typing import Any

from .errors import PageNotFoundError
from .rulebook import inside

__all__ = ["record_page", "record_paths", "record_search"]

SEARCH_LIMIT = 50

_FRONT_MATTER = re.compile(r"\A---\n.*?\n---\n", re.DOTALL)
_COMMENT = re.compile(r"%%.*?%%\n?", re.DOTALL)


def record_paths(vault: Path, referee: Path) -> list[str]:
    """The vault path of every record the player may read, without `.md`, sorted."""
    root = vault.resolve()
    found = []
    for folder, dirs, files in os.walk(root):
        dirs[:] = [d for d in dirs if not d.startswith(".")]
        for file in files:
            if not file.endswith(".md"):
                continue
            target = (Path(folder) / file).resolve()
            if _readable(root, referee, target):
                found.append(target.relative_to(root).with_suffix("").as_posix())
    return sorted(set(found))


def record_page(vault: Path, referee: Path, target: str) -> dict[str, Any]:
    """What the panel shows for the wiki link `target`, `Folder/Name` or a bare `Name`, with any `#heading` cut off.

    A path names one note: `{source: "record", key, name, path, text}`. A bare name with one match opens that
    note; with several, the page is `{source: "matches", key, matches}`, each match `{name, path}`. `text` loses
    its front matter and its `%% %%` comments. Raises `PageNotFoundError` for no match or a record the panel may not
    show, with one message for both.
    """
    name = target.split("#", 1)[0].strip().removesuffix(".md")
    if "/" in name:
        path = _path(vault, referee, name)
        if path is None:
            raise PageNotFoundError(f"no record '{target}'")
        return _page(vault, target, path)
    matches = [p for p in record_paths(vault, referee) if _name(p).casefold() == name.casefold()] if name else []
    if not matches:
        raise PageNotFoundError(f"no record '{target}'")
    if len(matches) > 1:
        return {"source": "matches", "key": target, "matches": [_match(p) for p in matches]}
    return _page(vault, target, matches[0])


def record_search(vault: Path, referee: Path, query: str) -> dict[str, Any]:
    """`{source: "search", key, matches}`: the records whose title holds `query`, at most `SEARCH_LIMIT`."""
    wanted = " ".join(query.split()).casefold()
    matches = [p for p in record_paths(vault, referee) if wanted and wanted in _name(p).casefold()]
    return {"source": "search", "key": query, "matches": [_match(p) for p in matches[:SEARCH_LIMIT]]}


def _path(vault: Path, referee: Path, name: str) -> str | None:
    if "\0" in name:
        return None
    root = vault.resolve()
    target = inside(root, f"{name}.md")
    if target is None or not _readable(root, referee, target):
        return None
    return target.relative_to(root).with_suffix("").as_posix()


def _readable(root: Path, referee: Path, target: Path) -> bool:
    """True for a resolved `target` that is a record file under the resolved vault `root`."""
    if not target.is_relative_to(root) or target.is_relative_to(referee.resolve()) or not target.is_file():
        return False
    parts = target.relative_to(root).parts
    return parts[:2] != ("Sessions", "Raw") and not any(part.startswith(".") for part in parts)


def _page(vault: Path, target: str, path: str) -> dict[str, Any]:
    try:
        text = (vault.resolve() / f"{path}.md").read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError) as exc:
        raise PageNotFoundError(f"no record '{target}'") from exc
    text = _COMMENT.sub("", _FRONT_MATTER.sub("", text, count=1))
    return {"source": "record", "key": target, "name": _name(path), "path": path, "text": text}


def _match(path: str) -> dict[str, str]:
    return {"name": _name(path), "path": path}


def _name(path: str) -> str:
    return path.rsplit("/", 1)[-1]
