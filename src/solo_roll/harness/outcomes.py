"""Outcomes of a roll and the check of each mechanics card against them (ADR 0009).

A procedure registers its outcomes in order, each `{id, label, tone}`. A mechanics card is

  procedure      the name its outcomes are registered under
  outcome        the id of one of those outcomes
  tone           `good`, `mixed` or `bad` for the party; the engine fills the outcome's default
  dice, rolls, total, text
  rule, detail   the citation and the numbers of this roll; `rules.py` describes them
  target         optional `{value, compare, source}`, where `compare` is one of `COMPARES`
  flags          optional list of short strings, for example "natural 20"
  ranges         optional `[{outcome, min?, max?}]`: the totals that give each outcome on this roll

The engine adds `outcome_label`, and a `label` to each range, so a card reads alone in the chat history.
"""
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from .errors import PluginError

__all__ = ["COMPARES", "TONES", "Outcome", "check_cards", "parse_outcomes"]

TONES = ("good", "mixed", "bad")
COMPARES = ("<=", ">=", "<", ">", "=")


@dataclass(frozen=True)
class Outcome:
    id: str
    label: str
    tone: str


def parse_outcomes(name: str, specs: Sequence[Mapping[str, Any]]) -> tuple[Outcome, ...]:
    """Check the outcome specs of `name` and return them in order. Raises `PluginError` for a bad spec."""
    if not specs:
        raise PluginError(f"'{name}' registers no outcomes")
    outcomes: list[Outcome] = []
    for spec in specs:
        outcome_id, label, tone = spec.get("id"), spec.get("label"), spec.get("tone")
        if not outcome_id or not label:
            raise PluginError(f"'{name}': an outcome needs an id and a label, got {dict(spec)!r}")
        if tone not in TONES:
            raise PluginError(f"'{name}' outcome '{outcome_id}': tone {tone!r} is not one of {', '.join(TONES)}")
        if any(o.id == outcome_id for o in outcomes):
            raise PluginError(f"'{name}' registers outcome '{outcome_id}' twice")
        outcomes.append(Outcome(str(outcome_id), str(label), tone))
    return tuple(outcomes)


def check_cards(outcomes: Mapping[str, tuple[Outcome, ...]], events: list[dict[str, Any]]) -> None:
    """Check each mechanics card in `events` and fill its tone and labels in place. Raises `PluginError` for a bad card."""
    for card in events:
        if card.get("type") == "mechanics":
            _check(outcomes, card)


def _check(outcomes: Mapping[str, tuple[Outcome, ...]], card: dict[str, Any]) -> None:
    name = card.get("procedure")
    if "result" in card:
        raise PluginError(f"the card of '{name}' carries a free result string; give it an outcome")
    registered = outcomes.get(name or "")
    if registered is None:
        raise PluginError(f"'{name}' registers no outcomes, so its card cannot name one")
    by_id = {o.id: o for o in registered}
    if "outcome" not in card:
        raise PluginError(f"the card of '{name}' has no outcome")
    outcome = by_id.get(card["outcome"])
    if outcome is None:
        raise PluginError(f"'{name}' did not register outcome '{card['outcome']}' (known: {', '.join(by_id)})")
    tone = card.setdefault("tone", outcome.tone)
    if tone not in TONES:
        raise PluginError(f"the card of '{name}': tone {tone!r} is not one of {', '.join(TONES)}")
    card["outcome_label"] = outcome.label
    target = card.get("target")
    if target and "compare" in target and target["compare"] not in COMPARES:
        raise PluginError(f"the card of '{name}': compare {target['compare']!r} is not one of {', '.join(COMPARES)}")
    for roll_range in card.get("ranges") or []:
        if roll_range.get("outcome") not in by_id:
            raise PluginError(f"the card of '{name}' gives a range for outcome '{roll_range.get('outcome')}' that it did not register")
        roll_range["label"] = by_id[roll_range["outcome"]].label
