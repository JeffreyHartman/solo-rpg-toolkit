"""A small hand-made map for trying the harness before any generator exists."""

__all__ = ["DEMO_MAP", "DEMO_START", "DEMO_PARTY"]


def _room(name: str, x: int, y: int, w: int, h: int) -> dict:
    return {"name": name, "shape": [{"rect": [x, y, w, h]}]}


DEMO_MAP = {
    "name": "The Old Keep",
    "areas": {
        "gate": _room("Gatehouse", 0, 60, 40, 30),
        "hall": _room("Long Hall", 60, 60, 80, 30),
        "well": _room("Well Room", 160, 50, 40, 50),
        "crypt": _room("Crypt", 80, 0, 40, 40),
        "cells": _room("Cells", 80, 110, 50, 30),
    },
    "connections": [
        {"id": "gate-hall", "a": "gate", "b": "hall", "label": "east arch"},
        {"id": "hall-crypt", "a": "hall", "b": "crypt", "label": "north stair"},
        {"id": "hall-well", "a": "hall", "b": "well", "label": "east door"},
        {"id": "hall-cells", "a": "hall", "b": "cells", "label": "south passage"},
        {"id": "well-crypt", "a": "well", "b": "crypt", "label": "narrow crawl"},
    ],
    "plugins": {"flextale": {"open_exits": [
        {"id": "gate-n", "area": "gate", "side": "n", "label": "north gate"},
        {"id": "gate-s", "area": "gate", "side": "s", "label": "south gate"},
    ]}},
}
DEMO_START = "gate"
DEMO_PARTY = [{"name": "Brannoc"}]
