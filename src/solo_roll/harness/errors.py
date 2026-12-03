"""Typed exceptions for the harness. Only entry points translate them."""

__all__ = [
    "HarnessError",
    "CampaignFileError",
    "CampaignVersionError",
    "PluginError",
    "UnknownCommandError",
    "IllegalActionError",
    "ActorError",
    "RefereeTurnError",
    "DerivedFieldError",
    "StockerError",
    "MoveError",
    "NoConnectionError",
    "CombatMoveError",
    "MoveBlockedError",
    "DoorLockedError",
    "DropError",
    "NoRouteError",
    "FlextaleDataError",
    "SettingError",
    "PreferenceError",
    "SessionError",
    "PageNotFoundError",
    "UserConfigError",
    "BookError",
]


class HarnessError(Exception):
    """Base class for every harness error."""


class CampaignFileError(HarnessError):
    """A campaign folder or one of its files is missing or invalid."""


class CampaignVersionError(CampaignFileError):
    """The campaign state has no `version`, or a version this harness does not read."""


class PluginError(HarnessError):
    """A plugin is unknown or registers something that clashes."""


class UnknownCommandError(HarnessError):
    """No plugin handles the command type."""


class IllegalActionError(HarnessError):
    """The command is known but the current state does not allow it."""


class ActorError(IllegalActionError):
    """The actor may not run the command: a procedure whose starters leave it out, or a player change outside the party."""


class RefereeTurnError(IllegalActionError):
    """A player command arrived while a Referee turn runs."""


class DerivedFieldError(IllegalActionError):
    """An edit of a field, or a track maximum, that the ruleset calculates."""


class StockerError(IllegalActionError):
    """A map names a stocker that no plugin of the campaign registered."""


class MoveError(IllegalActionError):
    """The engine refuses a step of the party token."""


class NoConnectionError(MoveError):
    """No connection leads from the area of the party to the target, or the party is on no map."""


class CombatMoveError(MoveError):
    """The party cannot step while combat runs."""


class MoveBlockedError(MoveError):
    """A block that a plugin registered refuses the step."""


class DoorLockedError(MoveError):
    """The step crosses a door that the party knows is locked."""


class DropError(MoveError):
    """The drop point of the party token is on no area that the party knows of."""


class NoRouteError(MoveError):
    """No route through explored areas and open ways leads from the area of the party to the drop area."""


class FlextaleDataError(HarnessError):
    """The FlexTale tables are missing from the data folder."""


class SettingError(HarnessError):
    """A campaign setting change names an unknown section or key, or a value that is not allowed."""


class PreferenceError(HarnessError):
    """A table preference change holds a value of the wrong shape."""


class SessionError(HarnessError):
    """A session control that the current session does not allow, for example a close with no play."""


class PageNotFoundError(HarnessError):
    """The markdown panel has no page for an `open_page` source or key: an unknown source, rule, or record."""


class UserConfigError(HarnessError):
    """The harness user config or the campaigns folder cannot be read or written."""


class BookError(HarnessError):
    """The Books screen cannot do what the browser asked: an unknown importer, a bad path, or a pick that is not there."""
