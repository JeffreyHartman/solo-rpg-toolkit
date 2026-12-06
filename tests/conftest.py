from collections.abc import Callable

import pytest

from solo_roll.rng import ScriptedDice


@pytest.fixture
def scripted_dice() -> Callable[[list[int]], ScriptedDice]:
    def _make(values: list[int]) -> ScriptedDice:
        return ScriptedDice(values)
    return _make


@pytest.fixture(autouse=True)
def private_config_home(tmp_path_factory, monkeypatch):
    """Point `XDG_CONFIG_HOME` at a temp folder, so no test reads or writes the real `~/.config`."""
    monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path_factory.mktemp("config")))
