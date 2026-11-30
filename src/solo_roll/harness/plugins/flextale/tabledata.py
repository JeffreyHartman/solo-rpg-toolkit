"""Rolls FlexTale tables from the imported data folder and turns a missing table into `FlextaleDataError`."""
from pathlib import Path
from typing import Any

from ....rng import DiceSource
from ....tables import TableNotFoundError, roll_table
from ...errors import FlextaleDataError
from ...registry import Event
from .rule_index import table_rule

__all__ = ["CONTEXTS", "CONTEXT_FACT", "card", "context_letter", "roll"]

CONTEXTS = ["A", "B", "C", "D"]


def roll(data_dir: Path, name: str, dice: DiceSource) -> dict[str, Any]:
    """Roll `quickstart/<name>`. A table the importer did not write raises `FlextaleDataError`."""
    try:
        return roll_table(f"quickstart/{name}", data_dir, dice)
    except TableNotFoundError as exc:
        raise FlextaleDataError(
            f"FlexTale table quickstart/{name} not found in {data_dir}; run `solo-flextale-import <pdf>`. "
            "The importer skips a table whose book ranges are wrong; correct it in overrides.json and import again."
        ) from exc


CONTEXT_FACT = "difficulty_context"
"""The map fact that sets the difficulty context of one map. With None the campaign setting applies."""


def context_letter(state: dict[str, Any], ctx: Any) -> str:
    """The difficulty context as a lowercase table suffix: the map fact of the active map, else the campaign setting."""
    value = ctx.fact(state, CONTEXT_FACT)
    if value is None:
        value = ctx.settings.get("difficulty", "context", "A") if ctx.settings is not None else "A"
    return str(value).lower()


def card(procedure: str, rolled: dict[str, Any], label: str, outcome: str) -> Event:
    """A mechanics card for one table roll. The table text goes into `text`, and `outcome` is what the plugin read from it.

    The card cites the rule that the table names, else the QuickStart section of the table, else the rule of `procedure`.
    """
    event: Event = {
        "type": "mechanics",
        "text": f"{label}: rolled {rolled['roll']} on {rolled['dice']}: {rolled['result']}",
        "procedure": procedure,
        "outcome": outcome,
        "dice": rolled["dice"],
        "rolls": rolled["rolls"],
        "total": rolled["roll"],
        "detail": f"{rolled['dice']} {rolled['roll']} on {rolled['table'].removeprefix('quickstart/')}",
    }
    rule = rolled.get("rule") or table_rule(rolled["table"])
    if rule:
        event["rule"] = rule
    return event
