/** The typed errors of the harness, ported from `errors.py`. Only an entry point turns one into an exit code. */

/** Base class for every harness error. */
export class HarnessError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = new.target.name
  }
}

/** A campaign folder or one of its files is missing or invalid. */
export class CampaignFileError extends HarnessError {}

/** The campaign state has no `version`, or a version this harness does not read. */
export class CampaignVersionError extends CampaignFileError {}

/** A plugin is unknown or registers something that clashes. */
export class PluginError extends HarnessError {}

/** No plugin handles the command type. */
export class UnknownCommandError extends HarnessError {}

/** The command is known but the current state does not allow it. */
export class IllegalActionError extends HarnessError {}

/** The actor may not run the command: a procedure whose starters leave it out, or a player change outside the party. */
export class ActorError extends IllegalActionError {}

/** A player command arrived while a Referee turn runs. */
export class RefereeTurnError extends IllegalActionError {}

/** An edit of a field, or a track maximum, that the ruleset calculates. */
export class DerivedFieldError extends IllegalActionError {}

/** A map names a stocker that no plugin of the campaign registered. */
export class StockerError extends IllegalActionError {}

/** The engine refuses a step of the party token. */
export class MoveError extends IllegalActionError {}

/** No connection leads from the area of the party to the target, or the party is on no map. */
export class NoConnectionError extends MoveError {}

/** The party cannot step while combat runs. */
export class CombatMoveError extends MoveError {}

/** The step crosses a door that the party knows is locked. */
export class DoorLockedError extends MoveError {}

/** The drop point of the party token is on no area that the party knows of. */
export class DropError extends MoveError {}

/** No route through explored areas and open ways leads from the area of the party to the drop area. */
export class NoRouteError extends MoveError {}

/** The FlexTale tables are missing from the data folder. */
export class FlextaleDataError extends HarnessError {}

/** A campaign setting change names an unknown section or key, or a value that is not allowed. */
export class SettingError extends HarnessError {}

/** A table preference change holds a value of the wrong shape. */
export class PreferenceError extends HarnessError {}

/** A session control that the current session does not allow, for example a close with no play. */
export class SessionError extends HarnessError {}

/** The markdown panel has no page for an `open_page` source or key: an unknown source, rule, or record. */
export class PageNotFoundError extends HarnessError {}

/** The harness user config or the campaigns folder cannot be read or written. */
export class UserConfigError extends HarnessError {}

/** The Books screen cannot do what the browser asked: an unknown importer, a bad path, or a pick that is not there. */
export class BookError extends HarnessError {}

/** The message of `caught`, or its text when a library threw something that is no `Error`. */
export function errorText(caught: unknown): string {
  return caught instanceof Error ? caught.message : String(caught)
}
