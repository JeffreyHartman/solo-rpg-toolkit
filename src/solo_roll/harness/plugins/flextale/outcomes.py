"""The outcomes of each FlexTale table roll, by the `procedure` name of its card.

The plugin reads the outcome from the table text with the same keywords that decide what the roll does.
"""
from ...registry import Registry
from .rule_index import CARD_RULES

__all__ = ["OUTCOMES", "register"]


def _o(outcome_id: str, label: str, tone: str) -> dict[str, str]:
    return {"id": outcome_id, "label": label, "tone": tone}


OUTCOMES = {
    "map-generator": [_o("chamber", "Chamber", "mixed"), _o("hall", "Hallway", "mixed"), _o("dead-end", "Dead end", "mixed")],
    "encounter": [
        _o("none", "No encounter", "good"), _o("trap", "Trap", "bad"), _o("obstacle", "Obstacle", "mixed"),
        _o("secret", "Secret", "good"), _o("combat", "Combat", "bad"),
        _o("combat+treasure", "Combat and treasure", "mixed"), _o("twice", "Roll twice", "mixed"),
    ],
    "encounter-detail": [
        _o("trap", "Trap", "bad"), _o("obstacle", "Obstacle", "mixed"), _o("secret", "Secret", "good"),
        _o("combat", "Monsters", "bad"), _o("reroll", "Reroll", "mixed"),
    ],
    "difficulty-class": [
        _o("normal", "Normal difficulty", "mixed"), _o("modified", "Modified roll", "mixed"),
        _o("susceptible", "Susceptible", "bad"), _o("resistant", "Resistant", "good"),
    ],
    "encounter_check": [_o("success", "Success", "good"), _o("failure", "Failure", "bad")],
    "simple-ai-action": [_o("attack", "Attack", "bad"), _o("flee", "Flee", "good"), _o("other", "Other action", "mixed")],
    "simple-ai-target": [
        _o("weakest", "Weakest member", "bad"), _o("strongest", "Strongest member", "bad"),
        _o("first", "First member standing", "bad"),
    ],
    "treasure": [
        _o("nothing", "No treasure", "mixed"), _o("poison", "Contact poison", "bad"),
        _o("more", "Additional treasure", "good"), _o("favorable", "Favorable treasure", "good"),
        _o("coins", "Coins", "good"), _o("gems", "Gems", "good"), _o("item", "Item", "good"),
    ],
}

PROCEDURES = ("encounter_check", "treasure")
"""Outcomes that `add_procedure` registers with the procedure itself."""


def register(registry: Registry) -> None:
    """Register the outcomes of every table roll that is not a procedure of its own."""
    for name, outcomes in OUTCOMES.items():
        if name not in PROCEDURES:
            registry.add_outcomes(name, outcomes, rule=CARD_RULES[name])
