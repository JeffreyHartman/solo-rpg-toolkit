"""Reads the player's table corrections and applies them to the tables of one booklet.

`<library>/ose/overrides.json` maps a booklet file to a list of overrides. Each names a table by
the heading above it (`heading`, and `table` to pick the nth table under that heading, from 1)
and lists `ops`: `cell` (`row`, `column`, `text`), `row` (`row`, `cells`), `header` (`cells`) and
`replace` (`header`, `rows`). Rows and columns count from 1; row 1 is the first row under the header.
"""
from __future__ import annotations

import json
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

from .tables import Table

__all__ = ["FILE", "OverridesError", "apply_overrides", "load_overrides"]

FILE = "overrides.json"

Overrides = Mapping[str, Sequence[Mapping[str, Any]]]


class OverridesError(Exception):
    """Raised when the overrides file cannot be read or an override does not fit its table."""


def load_overrides(path: Path) -> Overrides:
    """The overrides in `path`, or none when the file does not exist."""
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise OverridesError(f"cannot read {path}: {exc}") from exc
    if not isinstance(data, dict) or not all(isinstance(v, list) for v in data.values()):
        raise OverridesError(f"{path} must be a JSON object of booklet file to a list of overrides")
    return data


def apply_overrides(tables: Sequence[Table], overrides: Sequence[Mapping[str, Any]]) -> list[str]:
    """Applies each override to its table and returns the overrides that matched no table."""
    unmatched = []
    for override in overrides:
        heading = str(override.get("heading", ""))
        number = override.get("table", 1)
        matches = [t for t in tables if t.heading == heading]
        if not isinstance(number, int) or not 1 <= number <= len(matches):
            unmatched.append(heading if number == 1 else f"{heading} (table {number})")
            continue
        for op in override.get("ops", []):
            _apply(matches[number - 1], op, heading)
    return unmatched


def _apply(table: Table, op: Mapping[str, Any], heading: str) -> None:
    kind = op.get("op")
    if kind == "replace":
        table.header = _cells(op.get("header"), heading)
        table.rows = [_cells(row, heading) for row in op.get("rows", [])]
        table.caption = []
    elif kind == "header":
        table.header = _cells(op.get("cells"), heading)
    elif kind == "row":
        table.rows[_row(table, op, heading)] = _cells(op.get("cells"), heading)
    elif kind == "cell":
        row = table.rows[_row(table, op, heading)]
        column = op.get("column")
        if not isinstance(column, int) or not 1 <= column <= len(row):
            raise OverridesError(f"override for {heading}: no column {column}")
        row[column - 1] = str(op.get("text", ""))
    else:
        raise OverridesError(f"override for {heading}: unknown op {kind!r}")


def _row(table: Table, op: Mapping[str, Any], heading: str) -> int:
    row = op.get("row")
    if not isinstance(row, int) or not 1 <= row <= len(table.rows):
        raise OverridesError(f"override for {heading}: no row {row}")
    return row - 1


def _cells(value: Any, heading: str) -> list[str]:
    if not isinstance(value, list):
        raise OverridesError(f"override for {heading}: cells must be a list")
    return [str(cell) for cell in value]
