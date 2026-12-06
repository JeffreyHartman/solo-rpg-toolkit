/** The typed errors of the harness. Only `cli.ts` turns one into an exit code; the server sends its message to the browser. */

export class HarnessError extends Error {
  override name = 'HarnessError'
}
export class CampaignFileError extends HarnessError {}
export class CampaignVersionError extends CampaignFileError {}
export class UnknownCommandError extends HarnessError {}
export class IllegalActionError extends HarnessError {}
export class ActorError extends IllegalActionError {}
export class RefereeTurnError extends IllegalActionError {}
export class MoveError extends IllegalActionError {}
export class NoConnectionError extends MoveError {}
export class CombatMoveError extends MoveError {}
export class MoveBlockedError extends MoveError {}
export class DoorLockedError extends MoveError {}
export class NoRouteError extends MoveError {}
export class PreferenceError extends HarnessError {}
