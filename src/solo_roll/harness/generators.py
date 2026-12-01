"""The generator side of `make_map`: run a registered `make` procedure and turn what it returns into a map to store.

A `make_map` command with source `generator` is:

    {"type": "make_map", "source": "generator", "map": map id, "plugin", "procedure", "reason",
     "params"?: {name: value}, "facts"?: {key: value}, "name"?: str, "stocker"?: str | None}

`name` replaces the name that the procedure gives the map. With no `stocker` key, the stocker of the map is the
generator plugin when it is a registered stocker, else none.
"""
import copy
from collections.abc import Collection, Mapping
from typing import Any

from .errors import IllegalActionError
from .mapstate import DEFAULT_GRID
from .registry import CommandContext, MakeProcedure, MakeRequest

__all__ = ["generator_map", "make_procedure_rows"]


def generator_map(
    command: dict[str, Any],
    makers: Mapping[tuple[str, str], MakeProcedure],
    ctx: CommandContext,
    stockers: Collection[str] = (),
) -> tuple[dict[str, Any], str, list[str]]:
    """Run the `make` procedure that `command` names. Return the map, its entrance area, and each problem of the entrance.

    Raises `IllegalActionError` for an unknown procedure or a bad parameter.
    """
    key = (command.get("plugin"), command.get("procedure"))
    maker = makers.get(key)  # type: ignore[arg-type]
    if maker is None:
        known = ", ".join(f"{plugin}/{name}" for plugin, name in makers) or "none"
        raise IllegalActionError(f"no make procedure '{key[0]}/{key[1]}' (make procedures: {known})")
    params = _check_params(maker, command.get("params") or {})
    asked = dict(command.get("facts") or {})
    facts = {k: copy.deepcopy(f.default) for k, f in ctx.map_facts.items()} | asked
    made = maker.handler(MakeRequest(params=params, facts=facts, settings=ctx.settings, dice=ctx.dice))
    map_data = {
        **made["map"],
        "source": {"kind": "generator", "plugin": maker.plugin, "procedure": maker.name},
        "facts": {**made["map"].get("facts", {}), **asked},
        "grid": {**DEFAULT_GRID, **made["map"].get("grid", {})},
        "connections": made["map"].get("connections", []),
        "links": [{**link, "target": link.get("target")} for link in made["map"].get("links", [])],
        "stocker": command["stocker"] if "stocker" in command else maker.plugin if maker.plugin in stockers else None,
    }
    if command.get("name"):
        map_data["name"] = str(command["name"])
    entrance = made.get("entrance")
    problems = [] if entrance in map_data.get("areas", {}) else [
        f"the entrance area {entrance!r} of {maker.plugin}/{maker.name} is not an area of the map"
    ]
    return map_data, entrance, problems


def make_procedure_rows(makers: Mapping[tuple[str, str], MakeProcedure]) -> list[dict[str, Any]]:
    """Each make procedure as `{plugin, procedure, label, params}`, with each parameter as `{name, type, label, required}`
    plus `choices` and `default` when it has them."""
    rows = []
    for maker in makers.values():
        params = []
        for name, spec in maker.params.items():
            row = {"name": name, "type": spec["type"], "label": spec.get("label", name)}
            if "choices" in spec:
                row["choices"] = list(spec["choices"])
            if "default" in spec:
                row["default"] = spec["default"]
            params.append(row | {"required": "default" not in spec})
        rows.append({"plugin": maker.plugin, "procedure": maker.name, "label": maker.label, "params": params})
    return rows


def _check_params(maker: MakeProcedure, raw: dict[str, Any]) -> dict[str, Any]:
    where = f"{maker.plugin}/{maker.name}"
    unknown = sorted(set(raw) - set(maker.params))
    if unknown:
        raise IllegalActionError(f"{where} has no parameter {', '.join(repr(u) for u in unknown)}")
    params: dict[str, Any] = {}
    for name, spec in maker.params.items():
        if name in raw:
            value = _typed(name, spec["type"], raw[name])
        elif "default" in spec:
            value = spec["default"]
        else:
            raise IllegalActionError(f"{where} needs the parameter '{name}'")
        if "choices" in spec and value not in spec["choices"]:
            raise IllegalActionError(f"{where}: {name} must be one of {', '.join(map(str, spec['choices']))}")
        params[name] = value
    return params


def _typed(name: str, kind: str, value: Any) -> Any:
    if kind == "boolean":
        if not isinstance(value, bool):
            raise IllegalActionError(f"{name} must be true or false, got {value!r}")
        return value
    if kind == "integer":
        if isinstance(value, bool) or not isinstance(value, int):
            raise IllegalActionError(f"{name} must be a whole number, got {value!r}")
        return value
    return str(value)
