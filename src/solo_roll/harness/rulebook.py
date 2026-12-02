"""The rules library (ADR 0008): the player's local markdown copy of the books, read one section at a time.

The library holds one folder for each plugin, `<root>/<plugin>/`, and a rule's `file` is relative
to that folder. A rule page never reads a file outside it.
"""
import re
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from .errors import PageNotFoundError
from .rules import Rule

__all__ = ["NO_LOCAL_TEXT", "default_rules_dir", "inside", "rule_page", "section"]

NO_LOCAL_TEXT = "No local text. See the book."

_HEADING = re.compile(r"^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$")
_FENCE = re.compile(r"^\s*(```|~~~)")


def default_rules_dir(env: Mapping[str, str], home: Path) -> Path:
    """`$XDG_DATA_HOME/solo-rpg-toolkit/rules`, which is `~/.local/share/solo-rpg-toolkit/rules` by default."""
    base = Path(env["XDG_DATA_HOME"]) if env.get("XDG_DATA_HOME") else home / ".local" / "share"
    return base / "solo-rpg-toolkit" / "rules"


def inside(base: Path, relative: str) -> Path | None:
    """The file `relative` names under `base`, or None when it resolves to a path outside `base` or is no file.

    Both paths are resolved first, so neither `..` nor a symlink leaves `base`.
    """
    root = base.resolve()
    target = (root / relative).resolve()
    if not target.is_relative_to(root) or not target.is_file():
        return None
    return target


def section(text: str, heading: str) -> str | None:
    """The markdown section under the first ATX heading whose text is `heading`, up to the next heading
    of the same or a higher level, or None. Headings inside code fences do not count."""
    wanted = _normal(heading)
    lines = text.splitlines()
    start = level = None
    fenced = False
    for i, line in enumerate(lines):
        if _FENCE.match(line):
            fenced = not fenced
            continue
        found = None if fenced else _HEADING.match(line)
        if not found:
            continue
        depth = len(found.group(1))
        if start is None and _normal(found.group(2)) == wanted:
            start, level = i, depth
        elif start is not None and depth <= level:
            return "\n".join(lines[start:i]).strip()
    return None if start is None else "\n".join(lines[start:]).strip()


def rule_page(rules: Mapping[str, Rule], key: str, root: Path | None) -> dict[str, Any]:
    """What the markdown panel shows for rule `key`, and what `read_rule` returns.

    `{source: "rule", key, book, section, pages, text, uses}`: `text` is the section from the rules
    library under `root`, or the `about` text of a toolkit procedure. With no local text, `text`
    is None and `message` says to see the book; a book rule also has `folder`, the plugin's folder in the
    rules library, when the toolkit knows the library. `uses` holds the citations of the rules a toolkit
    procedure uses. Raises `PageNotFoundError` for a key that no rule index holds.
    """
    rule = rules.get(key)
    if rule is None:
        raise PageNotFoundError(f"no rule '{key}' in the rule index")
    text = rule.about if rule.pages is None else _book_text(rule, root)
    page: dict[str, Any] = {
        "source": "rule", **rule.cite(), "key": key, "text": text,
        "uses": [rules[used].cite() for used in rule.uses if used in rules],
    }
    del page["rule"]
    if text is None:
        page["message"] = NO_LOCAL_TEXT
        if rule.pages is not None and root is not None and rule.plugin is not None:
            page["folder"] = str(root / rule.plugin)
    return page


def _book_text(rule: Rule, root: Path | None) -> str | None:
    if root is None or rule.plugin is None or rule.file is None or rule.heading is None:
        return None
    path = inside(root / rule.plugin, rule.file)
    if path is None:
        return None
    try:
        text = path.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError):
        return None
    return section(text, rule.heading)


def _normal(text: str) -> str:
    return " ".join(text.split()).casefold()
