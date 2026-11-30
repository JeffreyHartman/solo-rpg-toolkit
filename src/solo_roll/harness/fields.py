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
"""
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

from .errors import PluginError

__all__ = ["EDIT_KINDS", "FIELD_TYPES", "FieldSpec", "parse_fields"]

FIELD_TYPES = ("string", "text", "integer", "boolean", "choice", "group", "track")
EDIT_KINDS = ("free", "correction", "derived")
_KEYS = {"type", "label", "edit", "card", "choices", "parts", "min", "max_derived"}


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
        return out


def parse_fields(specs: Mapping[str, Mapping[str, Any]], plugin: str | None = None) -> list[FieldSpec]:
    """Check each spec dict and return the `FieldSpec`s in order. Raises `PluginError` for the first bad one."""
    return [_parse(key, dict(spec), plugin) for key, spec in specs.items()]


def _parse(key: str, spec: dict[str, Any], plugin: str | None) -> FieldSpec:
    def fail(problem: str) -> PluginError:
        return PluginError(f"field '{key}': {problem}")

    unknown = set(spec) - _KEYS
    if unknown:
        raise fail(f"unknown keys {', '.join(sorted(unknown))}")
    kind = spec.get("type")
    if kind not in FIELD_TYPES:
        raise fail(f"type {kind!r} is not one of {', '.join(FIELD_TYPES)}")
    label = spec.get("label")
    if not isinstance(label, str) or not label:
        raise fail("needs a label")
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
    return FieldSpec(
        key=key, type=kind, label=label, edit=spec["edit"], card=bool(spec.get("card", False)), choices=choices,
        parts=parts, min=minimum if kind == "track" else None, max_derived=bool(spec.get("max_derived", False)),
        plugin=plugin,
    )
