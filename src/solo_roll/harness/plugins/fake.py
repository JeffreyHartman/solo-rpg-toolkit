"""The fake test ruleset: the smallest ruleset that proves the web app draws a character sheet and a card from plugin data alone.

It is left out of the plugin lists of the Main menu, and a campaign uses it by its name, `fake`. `FakeImporter` is its
book importer for the Books screen, shown only when `solo-harness serve --test-importers` asks for hidden importers.
"""
from collections.abc import Sequence
from datetime import date
from pathlib import Path
from typing import Any

from .. import party
from ..errors import IllegalActionError
from ..books import Detection, Found, ImportReport, Progress, BookStatus
from ..registry import CommandContext, Event, Registry

__all__ = ["FAKE_BOOKS", "FakeImporter", "FakeRuleset"]

MEMBER_FIELDS = {
    "name": {"type": "string", "label": "Name", "edit": "free"},
    "grit": {
        "type": "track", "label": "Grit", "edit": "correction", "card": True, "min": 0,
        "roll": {"procedure": "push", "member": "member"},
    },
    "pack": {
        "type": "list", "label": "Pack", "edit": "correction", "row_key": "name",
        "fields": {
            "name": {"type": "string", "label": "Item"},
            "count": {"type": "integer", "label": "Count"},
            "wear": {"type": "track", "label": "Wear", "min": 0},
        },
    },
}

PUSH_OUTCOMES = [
    {"id": "strong", "label": "Strong hit", "tone": "good"},
    {"id": "weak", "label": "Weak hit", "tone": "mixed"},
    {"id": "miss", "label": "Miss", "tone": "bad"},
]
LABELS = {o["id"]: o["label"] for o in PUSH_OUTCOMES}
PUSH_RANGES = [{"outcome": "strong", "min": 5, "max": 6}, {"outcome": "weak", "min": 3, "max": 4},
               {"outcome": "miss", "min": 1, "max": 2}]

RULES = {"fake.push": {"book": "Fake Rules", "section": "Pushing On", "pages": "3", "file": "fake.md", "heading": "Pushing On"}}
"""One rule index entry. No book exists; the rules library of a test holds a synthetic `fake.md`."""


class FakeRuleset:
    name = "fake"
    kind = "ruleset"
    hidden = True

    def register(self, registry: Registry) -> None:
        registry.add_rules(RULES)
        registry.add_member_fields(self, MEMBER_FIELDS)
        registry.add_procedure(
            "make_character", _make_character, label="Make a character",
            inputs={"character_name": {"type": "string", "label": "Name"}},
        )
        registry.set_creation_procedure(self, "make_character")
        registry.add_procedure(
            "push", push, label="Push on", inputs={"member": {"type": "string", "label": "Character"}},
            outcomes=PUSH_OUTCOMES, rule="fake.push",
        )


def _make_character(state: dict[str, Any], command: dict[str, Any], ctx: CommandContext) -> list[Event]:
    name = command["inputs"]["character_name"].strip()
    members = state["party"]["members"]
    if not name:
        raise IllegalActionError("a character needs a name")
    if any(m["name"] == name for m in members):
        raise IllegalActionError(f"the party already has a character named '{name}'")
    members.append({"name": name, "grit": {"value": 3, "max": 3}, "pack": []})
    return [{"type": "character_created", "member": name, "text": f"{name} joins the party."}]


def push(state: dict[str, Any], command: dict[str, Any], ctx: CommandContext) -> list[Event]:
    """Roll a d6: 5 or 6 is a strong hit, 3 or 4 a weak hit, and 1 or 2 a miss."""
    member = party.member(state, command["inputs"]["member"])
    roll = ctx.dice.roll(1, 6)
    outcome = next(r["outcome"] for r in PUSH_RANGES if r["min"] <= roll <= r["max"])
    return [{
        "type": "mechanics", "procedure": "push", "outcome": outcome, "dice": "d6", "rolls": [roll], "total": roll,
        "ranges": [dict(r) for r in PUSH_RANGES], "detail": "d6, no modifier",
        "text": f"{member['name']} pushes on: rolled {roll}. {LABELS[outcome]}.",
    }]


FAKE_BOOKS = {
    "fake.md": ("Fake Rules", "# Fake Rules\n\n## Pushing On\n\nWhen a character presses forward, roll a d6.\n"),
    "fake-extra.md": ("Fake Extras", "# Fake Extras\n\n## Resting\n\nA synthetic section.\n"),
}
"""The books of the fake importer by the file each writes: the name and the synthetic text."""

FAKE_MARK = b"%FAKE "


class FakeImporter:
    """Imports "PDFs" that are small files starting `%FAKE <file>`, where `<file>` is a key of `FAKE_BOOKS`.

    A `%FAKE refused` file is refused, and any other file is not recognised.
    """
    title = "Fake Rules"
    hidden = True

    def __init__(self, rules_dir: Path):
        self.folder = rules_dir / "fake"

    def detect(self, pdfs: Sequence[Path], progress: Progress) -> Detection:
        found, unrecognised, refused = [], [], []
        for done, pdf in enumerate(pdfs, 1):
            mark = _fake_mark(pdf)
            if mark in FAKE_BOOKS:
                found.append(Found(FAKE_BOOKS[mark][0], pdf))
            elif mark == "refused":
                refused.append(f"{pdf.name}: a fake book that this importer refuses")
            else:
                unrecognised.append(pdf)
            progress(done, len(pdfs))
        return Detection(tuple(found), tuple(unrecognised), tuple(refused))

    def run(self, found: Sequence[Found], progress: Progress) -> ImportReport:
        self.folder.mkdir(parents=True, exist_ok=True)
        lines = []
        for done, book in enumerate(found, 1):
            file = _fake_mark(book.pdf)
            (self.folder / file).write_text(FAKE_BOOKS[file][1], encoding="utf-8")
            lines.append(f"{FAKE_BOOKS[file][0]}: written to {self.folder / file}")
            progress(done, len(found))
        return ImportReport(tuple(lines), True)

    def status(self) -> BookStatus:
        files = [self.folder / f for f in FAKE_BOOKS if (self.folder / f).is_file()]
        newest = max((f.stat().st_mtime for f in files), default=None)
        return BookStatus(len(files), len(FAKE_BOOKS), date.fromtimestamp(newest).isoformat() if newest else None)


def _fake_mark(pdf: Path) -> str:
    try:
        with pdf.open("rb") as handle:
            head = handle.readline(80)
    except OSError:
        return ""
    return head[len(FAKE_MARK):].decode("utf-8", "replace").strip() if head.startswith(FAKE_MARK) else ""
