"""The party gear and the party coins, which the engine owns (ADR 0009).

`state["party"]["gear"]` is a list of `{name, quantity}` rows that no one member carries.
`state["party"]["coins"]` is `coin -> integer`, with the coins that the ruleset names with `Registry.set_coins`.
Any plugin reports found treasure with a `gear_found` event, which `gear_found` builds, and the engine applies it
with `apply_gear_found` before the triggers of that event run.
"""
from collections.abc import Mapping, Sequence
from typing import Any

from .errors import IllegalActionError, PluginError
from .fields import FieldSpec, parse_fields
from .registry import Event

__all__ = [
    "GEAR_FIELDS", "GEAR_FOUND", "PARTY", "add_gear", "apply_gear_found", "gear_found", "party_field_specs",
    "remove_gear", "start_party_gear",
]

GEAR_FOUND = "gear_found"
PARTY = "party"
"""The `who` of a `set_field` or `edit` command whose subject is the party, not one member."""

GEAR_FIELDS = {
    "gear": {
        "type": "list", "label": "Party gear", "edit": "correction", "row_key": "name",
        "fields": {"name": {"type": "string", "label": "Item"}, "quantity": {"type": "integer", "label": "Quantity"}},
    },
}


def party_field_specs(coins: Sequence[tuple[str, str]], ruleset_fields: Sequence[FieldSpec]) -> list[FieldSpec]:
    """The party sheet: the engine's gear spec, a `coins` group of the ruleset's coins, then the ruleset's own party fields."""
    taken = [f.key for f in ruleset_fields if f.key in ("gear", "coins")]
    if taken:
        raise PluginError(f"the engine owns the party field '{taken[0]}'; a ruleset names its coins with set_coins")
    specs = dict(GEAR_FIELDS)
    if coins:
        specs["coins"] = {"type": "group", "label": "Coins", "edit": "correction", "parts": dict(coins)}
    return [*parse_fields(specs), *ruleset_fields]


def start_party_gear(state: dict[str, Any], coins: Sequence[tuple[str, str]]) -> None:
    """Give the party an empty gear list and zero of each ruleset coin that it does not hold yet."""
    party = state["party"]
    party.setdefault("gear", [])
    held = party.setdefault("coins", {})
    for key, _label in coins:
        held.setdefault(key, 0)


def gear_found(coins: Mapping[str, int] | None = None, items: Sequence[Mapping[str, Any]] = (), text: str | None = None) -> Event:
    """The event that puts found treasure into the party gear: `coins` as `coin -> amount`, `items` as `{name, quantity}`.

    `text` replaces the default log line, "Found: 3 gp, Agate x2."
    """
    coins = {str(k): v for k, v in (coins or {}).items() if v}
    rows = [{"name": str(i["name"]), "quantity": i.get("quantity", 1)} for i in items]
    for key, amount in coins.items():
        if type(amount) is not int or amount < 0:
            raise PluginError(f"gear_found: the amount of {key} must be a whole number of 0 or more, got {amount!r}")
    for row in rows:
        if not row["name"].strip() or type(row["quantity"]) is not int or row["quantity"] < 1:
            raise PluginError(f"gear_found: an item needs a name and a quantity of 1 or more, got {row!r}")
    if text is None:
        parts = [f"{amount} {key}" for key, amount in coins.items()] + [f"{r['name']} x{r['quantity']}" for r in rows]
        text = f"Found: {', '.join(parts) or 'nothing'}."
    return {"type": GEAR_FOUND, "coins": coins, "items": rows, "text": text}


def apply_gear_found(state: dict[str, Any], event: Event) -> None:
    """Add the coins and the items of a `gear_found` event to the party. A coin that the ruleset does not name
    becomes a gear row named after it, so no plugin loses treasure to a ruleset with other coins.
    """
    party = state["party"]
    held = party.setdefault("coins", {})
    for key, amount in event.get("coins", {}).items():
        if key in held:
            held[key] += amount
        else:
            add_gear(party, key, amount)
    for row in event.get("items", []):
        add_gear(party, row["name"], row["quantity"])


def add_gear(party: dict[str, Any], name: str, quantity: int = 1) -> None:
    """Add `quantity` of `name` to the party gear, to its row when one has that name."""
    gear = party.setdefault("gear", [])
    row = next((r for r in gear if r["name"] == name), None)
    if row is None:
        gear.append({"name": name, "quantity": quantity})
    else:
        row["quantity"] += quantity


def remove_gear(party: dict[str, Any], name: str) -> None:
    """Take one `name` from the party gear and drop its row at 0."""
    gear = party.get("gear", [])
    row = next((r for r in gear if r["name"] == name), None)
    if row is None:
        raise IllegalActionError(f"the party gear has no {name}")
    row["quantity"] -= 1
    if row["quantity"] <= 0:
        gear.remove(row)
