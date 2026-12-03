"""Plugins that ship with the toolkit, by the name a `campaign.json` uses."""
from pathlib import Path

from ..books import BookImporter
from ..registry import PluginFactory
from .fake import FakeImporter, FakeRuleset
from .flextale import FlextalePlugin
from .ose import OsePlugin

__all__ = ["builtin_importers", "builtin_plugins"]


def builtin_plugins(flextale_data: Path, ose_data: Path) -> dict[str, PluginFactory]:
    """The shipped plugin factories. `flextale_data` is the folder the FlexTale importer wrote.

    A plugin with `hidden = True`, such as the fake test ruleset, is left out of the plugin lists of the Main menu.
    """
    return {
        "ose": lambda: OsePlugin(ose_data),
        "flextale": lambda: FlextalePlugin(flextale_data),
        "fake": FakeRuleset,
    }


def builtin_importers(rules_dir: Path, flextale_data: Path) -> dict[str, BookImporter]:
    """The book importers of the Books screen, by id, in row order.

    The OSE ones write to the rules library at `rules_dir`, and the FlexTale one to the data folder `flextale_data`.

    The hidden `fake` importer has a row only when `solo-harness serve --test-importers` asks for it.
    """
    from ...flextale_books import FlextaleImporter
    from ...ose_import.importer import ADVANCED, CLASSIC, OseImporter

    return {
        "ose-classic": OseImporter("OSE Classic Fantasy", CLASSIC, rules_dir),
        "ose-advanced": OseImporter("OSE Advanced Fantasy", ADVANCED, rules_dir),
        "flextale": FlextaleImporter(flextale_data),
        "fake": FakeImporter(rules_dir),
    }
