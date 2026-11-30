"""Two small hand-made maps joined by a staircase, for trying the harness before any generator exists.

They show each part of the styled render: rectangles and a polygon, terrain tags, a ground, features
(one of them of a kind that the render does not know), an open gap, one door of each state, a secret door,
a trapped door, and links.
"""

__all__ = ["DEMO_MAP", "DEMO_MAPS", "DEMO_START", "DEMO_PARTY"]


def _room(name: str, x: int, y: int, w: int, h: int, **extra) -> dict:
    return {"name": name, "shape": [{"rect": [x, y, w, h]}], **extra}


DEMO_MAP = {
    "name": "The Old Keep",
    "ground": "rock",
    "areas": {
        "gate": _room("Gatehouse", 0, 60, 40, 30, terrain="stone"),
        "hall": _room("Long Hall", 60, 60, 80, 30, terrain="stone", features=[
            {"label": "pillar", "at": [80, 75], "kind": "pillar"},
            {"label": "pillar", "at": [120, 75], "kind": "pillar"},
        ]),
        "well": _room("Well Room", 160, 50, 40, 50, features=[{"label": "old well", "at": [180, 75], "kind": "well"}]),
        "crypt": {
            "name": "Crypt",
            "terrain": "cavern",
            "shape": [{"poly": [[80, 0], [120, 4], [128, 22], [114, 40], [84, 38], [72, 18]]}],
            "features": [{"label": "altar", "at": [100, 14], "kind": "altar"}],
        },
        "vault": _room("Hidden Vault", 0, 100, 40, 30),
        "cells": _room("Cells", 80, 110, 50, 30, terrain="water", features=[
            {"label": "chains", "at": [120, 125], "kind": "shackles"},
        ]),
    },
    "connections": [
        {"id": "gate-hall", "a": "gate", "b": "hall", "label": "east arch"},
        {"id": "hall-crypt", "a": "hall", "b": "crypt", "label": "north door", "door": {"state": "open"}},
        {"id": "hall-well", "a": "hall", "b": "well", "label": "east door", "door": {
            "state": "closed", "trap": {"state": "hidden", "text": "A blade swings from the lintel.", "resets": True},
        }},
        {"id": "hall-cells", "a": "hall", "b": "cells", "label": "iron door", "door": {"state": "locked"}},
        {"id": "gate-vault", "a": "gate", "b": "vault", "label": "loose stone",
         "door": {"state": "closed", "secret": "hidden"}},
        {"id": "well-crypt", "a": "well", "b": "crypt", "label": "narrow crawl"},
    ],
    "links": [{"id": "crypt-down", "area": "crypt", "label": "stairs down", "at": [110, 28],
               "target": {"map": "level-2", "area": "landing"}}],
    "plugins": {"flextale": {"open_exits": [
        {"id": "gate-n", "area": "gate", "side": "n", "label": "north gate"},
        {"id": "gate-s", "area": "gate", "side": "s", "label": "south gate"},
    ]}},
}
DEMO_MAPS = {
    "level-2": {
        "name": "The Undercroft",
        "ground": "rock",
        "facts": {"dungeon_level": 2},
        "areas": {
            "landing": _room("Stair Landing", 0, 20, 40, 30, terrain="stone"),
            "ossuary": _room("Ossuary", 60, 0, 50, 40, terrain="stone"),
            "cistern": _room("Cistern", 60, 60, 50, 40, terrain="water"),
        },
        "connections": [
            {"id": "landing-ossuary", "a": "landing", "b": "ossuary", "label": "bone arch"},
            {"id": "landing-cistern", "a": "landing", "b": "cistern", "label": "wet steps"},
        ],
        "links": [{"id": "landing-up", "area": "landing", "label": "stairs up", "at": [9, 40],
                   "target": {"map": "level-1", "area": "crypt"}}],
    },
}
"""The maps of the demo beside `DEMO_MAP`, by map id. They start hidden."""
DEMO_START = "gate"
DEMO_PARTY = [{"name": "Brannoc"}]
