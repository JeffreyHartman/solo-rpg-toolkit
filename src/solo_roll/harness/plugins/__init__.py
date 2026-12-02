"""Plugins that ship with the toolkit, by the name a `campaign.json` uses."""
from pathlib import Path

from ..registry import PluginFactory
from .fake import FakeRuleset
from .flextale import FlextalePlugin
from .ose import OsePlugin

__all__ = ["builtin_plugins"]


def builtin_plugins(flextale_data: Path, ose_data: Path) -> dict[str, PluginFactory]:
    """The shipped plugin factories. `flextale_data` is the folder the FlexTale importer wrote.

    A plugin with `hidden = True`, such as the fake test ruleset, is left out of the plugin lists of the Main menu.
    """
    return {
        "ose": lambda: OsePlugin(ose_data),
        "flextale": lambda: FlextalePlugin(flextale_data),
        "fake": FakeRuleset,
    }
