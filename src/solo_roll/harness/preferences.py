"""The table preferences of one campaign: the panel layout, the map display options, the snap of each map, and the theme.

They live in `preferences.json` in the campaign folder. They are not engine state: a change
writes no state file, no raw log entry, and no chat history entry. The store checks the shape
of each value, not its meaning: the web app owns the panel ids, the option names, and the theme names.
"""
import re
from pathlib import Path
from typing import Any

from .campaign import load_json, write_json
from .errors import CampaignFileError, PreferenceError

__all__ = ["TablePreferences"]

THEME_NAME = re.compile(r"[a-z0-9-]{1,32}")
KEYS = ("layout", "map_options", "map_snap", "theme")


class TablePreferences:
    def __init__(self, path: Path):
        self._path = Path(path)

    def read(self) -> dict[str, Any]:
        """The saved preferences. A value never saved is None, or `{}` for the map options and the snap of each map.

        A file that is not valid JSON counts as nothing saved, because preferences must not stop a campaign from opening.
        """
        try:
            saved = load_json(self._path) if self._path.exists() else {}
        except CampaignFileError:
            saved = {}
        layout, options, theme = saved.get("layout"), saved.get("map_options"), saved.get("theme")
        snap = saved.get("map_snap")
        return {
            "layout": layout if isinstance(layout, dict) else None,
            "map_options": options if isinstance(options, dict) else {},
            "map_snap": snap if isinstance(snap, dict) else {},
            "theme": theme if isinstance(theme, str) else None,
        }

    def change(self, changes: dict[str, Any]) -> None:
        """Saves the keys of `changes` that are layout, map_options, map_snap, or theme. Keys left out keep their value.

        `map_snap` maps a map id to whether a drop of the party token on that map snaps to the grid.

        Raises `PreferenceError`, and saves nothing, when a value has the wrong shape.
        """
        given = {key: changes[key] for key in KEYS if key in changes}
        if "layout" in given and not isinstance(given["layout"], dict):
            raise PreferenceError("The layout must be an object.")
        options = given.get("map_options", {})
        if not isinstance(options, dict) or not all(isinstance(v, bool) for v in options.values()):
            raise PreferenceError("The map options must be an object of true and false values.")
        snap = given.get("map_snap", {})
        if not isinstance(snap, dict) or not all(isinstance(v, bool) for v in snap.values()):
            raise PreferenceError("The snap of each map must be an object of map ids to true and false values.")
        theme = given.get("theme", "lantern")
        if not isinstance(theme, str) or not THEME_NAME.fullmatch(theme):
            raise PreferenceError("The theme must be a name of lowercase letters, digits, and hyphens.")
        write_json(self._path, {**self.read(), **given})
