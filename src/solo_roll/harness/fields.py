"""Field specs: how a plugin describes the character sheet, the party, and its campaign data as data (ADR 0009).

A plugin writes each spec as a dict, `key -> {type, label, edit, ...}`, in display order.
`parse_fields` checks the dicts and returns `FieldSpec`s; the web app and the mechanical block
draw from them, and `FieldSpec.as_json` is the form the browser gets.

Keys of a spec dict:
  type          one of `FIELD_TYPES`
  label         what the sheet calls the field
  edit          one of `EDIT_KINDS`, required: `free` (logged, no card), `correction` (a "Player edit"
                card with the old and the new value), or `derived` (the engine refuses an edit)
  card          true when the character card shows the field (default false)
  choices       a `choice` field: the list of allowed values
  parts         a `group` field: `key -> label` of its named integers, in order
  min           a `track` field: the lowest value; a track's value in the state is `{value, max}`
  max_derived   a `track` field: true when the ruleset calculates `max` (default false)
  fields        a `list` field: `key -> sub-field spec` of each row, in column order. A sub-field spec takes
                `type` (one of `ROW_TYPES`), `label`, and the `choices`, `min` and `max_derived` of its type,
                and no `edit`: the edit kind of the list covers every cell
  row_key       a `list` field: the `string` or `integer` sub-field that names a row; two rows cannot share it
  roll          the roll button: `{procedure, member?, part?}`, where `member` names the procedure input
                that gets the member's name, and `part`, on a `group` field only, the input that gets
                the key of the clicked part; `build_registry` checks it against the procedure
"""
from collections.abc import Callable, Mapping
from dataclasses import dataclass, replace
from typing import Any

from .errors import PluginError

__all__ = ["EDIT_KINDS", "FIELD_TYPES", "ROW_TYPES", "FieldSpec", "cell_text", "parse_fields", "row_text"]

FIELD_TYPES = ("string", "text", "integer", "boolean", "choice", "group", "track", "list")
ROW_TYPES = ("string", "integer", "boolean", "choice", "track")
EDIT_KINDS = ("free", "correction", "derived")
_KEYS = {"type", "label", "edit", "card", "choices", "parts", "min", "max_derived", "fields", "row_key", "roll"}
_ROLL_KEYS = {"procedure", "member", "part"}
_ROW_KEYS = {"type", "label", "choices", "min", "max_derived", "default"}


@dataclass(frozen=True)
class FieldSpec:
    key: str
    type: str
    label: str
    edit: str
    card: bool = False
    choices: tuple[str, ...] = ()
    parts: tuple[tuple[str, str], ...] = ()
    """A group's named integers as `(key, label)` pairs."""
    min: int | None = None
    max_derived: bool = False
    plugin: str | None = None
    """The plugin that owns a campaign field, whose state lives under `state[plugin]`. None for member and party fields."""
    fields: tuple["FieldSpec", ...] = ()
    """A list's sub-fields, in column order. Each carries the edit kind of the list."""
    row_key: str | None = None
    roll: tuple[tuple[str, str], ...] = ()
    """The roll button as `(key, value)` pairs of `procedure`, `member` and `part`, or empty for none."""
    default: int | None = None
    """The value of an integer sub-field in a new list row that does not give one. None means 0."""

    def sub_field(self, key: Any) -> "FieldSpec | None":
        return next((f for f in self.fields if f.key == key), None)

    def as_json(self) -> dict[str, Any]:
        out: dict[str, Any] = {"key": self.key, "type": self.type, "label": self.label, "edit": self.edit, "card": self.card}
        if self.plugin is not None:
            out["plugin"] = self.plugin
        if self.type == "choice":
            out["choices"] = list(self.choices)
        if self.type == "group":
            out["parts"] = [{"key": k, "label": label} for k, label in self.parts]
        if self.type == "track":
            out["min"] = self.min
            out["max_derived"] = self.max_derived
        if self.type == "list":
            out["row_key"] = self.row_key
            out["fields"] = [f.as_json() for f in self.fields]
        if self.default is not None:
            out["default"] = self.default
        if self.roll:
            out["roll"] = dict(self.roll)
        return out


def cell_text(spec: FieldSpec, value: Any) -> str:
    """One value of a `string`, `integer`, `boolean`, `choice` or `track` field as text, for example `3/5` or `yes`."""
    if spec.type == "track" and isinstance(value, dict):
        return f"{value.get('value')}/{value.get('max')}"
    if spec.type == "boolean":
        return "yes" if value else "no"
    return str(value)


def row_text(spec: FieldSpec, row: dict[str, Any]) -> str:
    """One row of the list `spec` on one line: its key, then each other cell, for example `Rope (Count 1, Wear 0/3)`."""
    cells = [f"{f.label} {cell_text(f, row[f.key])}" for f in spec.fields if f.key != spec.row_key and f.key in row]
    key = str(row.get(spec.row_key, ""))
    return f"{key} ({', '.join(cells)})" if cells else key


def parse_fields(specs: Mapping[str, Mapping[str, Any]], plugin: str | None = None) -> list[FieldSpec]:
    """Check each spec dict and return the `FieldSpec`s in order. Raises `PluginError` for the first bad one."""
    return [_parse(key, dict(spec), plugin) for key, spec in specs.items()]


def _parse(key: str, spec: dict[str, Any], plugin: str | None, row_of: FieldSpec | None = None) -> FieldSpec:
    """Check one spec dict. With `row_of`, the dict is a sub-field of that list and takes its edit kind."""
    def fail(problem: str) -> PluginError:
        where = f"field '{row_of.key}', sub-field '{key}'" if row_of else f"field '{key}'"
        return PluginError(f"{where}: {problem}")

    types = ROW_TYPES if row_of else FIELD_TYPES
    unknown = set(spec) - (_ROW_KEYS if row_of else _KEYS)
    if unknown:
        raise fail(f"unknown keys {', '.join(sorted(unknown))}")
    kind = spec.get("type")
    if kind not in types:
        raise fail(f"type {kind!r} is not one of {', '.join(types)}")
    label = spec.get("label")
    if not isinstance(label, str) or not label:
        raise fail("needs a label")
    if row_of:
        spec["edit"] = row_of.edit
    if "edit" not in spec:
        raise fail(f"needs an edit kind, one of {', '.join(EDIT_KINDS)}")
    if spec["edit"] not in EDIT_KINDS:
        raise fail(f"edit kind {spec['edit']!r} is not one of {', '.join(EDIT_KINDS)}")
    choices = tuple(str(c) for c in spec.get("choices") or ())
    if kind == "choice" and not choices:
        raise fail("a choice field needs choices")
    parts = tuple((str(k), str(v)) for k, v in (spec.get("parts") or {}).items())
    if kind == "group" and not parts:
        raise fail("a group field needs parts")
    minimum = spec.get("min")
    if kind == "track" and type(minimum) is not int:
        raise fail("a track field needs an integer min")
    default = spec.get("default")
    if default is not None and (kind != "integer" or type(default) is not int):
        raise fail("a default is an integer, on an integer sub-field")
    field = FieldSpec(
        key=key, type=kind, label=label, edit=spec["edit"], card=bool(spec.get("card", False)), choices=choices,
        parts=parts, min=minimum if kind == "track" else None, max_derived=bool(spec.get("max_derived", False)),
        plugin=plugin, roll=_roll(spec.get("roll"), kind, fail), default=default,
    )
    if kind != "list":
        return field
    rows = spec.get("fields")
    if not isinstance(rows, Mapping) or not rows:
        raise fail("a list field needs fields, its sub-fields")
    subs = tuple(_parse(str(k), dict(v), None, field) for k, v in rows.items())
    row_key = spec.get("row_key")
    keyed = next((f for f in subs if f.key == row_key), None)
    if keyed is None:
        raise fail("a list field needs a row_key that names one of its fields")
    if keyed.type not in ("string", "integer"):
        raise fail(f"the row key '{row_key}' must be a string or an integer sub-field")
    return replace(field, fields=subs, row_key=row_key)


def _roll(roll: Any, kind: str, fail: Callable[[str], PluginError]) -> tuple[tuple[str, str], ...]:
    if roll is None:
        return ()
    if not isinstance(roll, Mapping) or set(roll) - _ROLL_KEYS:
        raise fail(f"a roll is a dict of {', '.join(sorted(_ROLL_KEYS))}")
    if not all(isinstance(v, str) and v for v in roll.values()) or "procedure" not in roll:
        raise fail("a roll needs a procedure name, and each of its keys a string")
    if kind == "group" and "part" not in roll:
        raise fail("the roll of a group field names the input that each part fills")
    if kind != "group" and "part" in roll:
        raise fail("only the roll of a group field has a part input")
    return tuple((k, roll[k]) for k in ("procedure", "member", "part") if k in roll)
