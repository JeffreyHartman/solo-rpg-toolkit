/**
 * The hit points that a monster group keeps from one fight to the next, in `state.ose.kept_hp` (ADR 0022). The engine
 * never heals a monster: only the Referee changes them, with `ose.monster_hp`.
 */
import type { Track } from '@solo-rpg/shared/protocol'
import { combatOf, inFight, type Combat } from '../../../packages/server/src/combat.ts'
import { editCard } from '../../../packages/server/src/commands/edits.ts'
import { IllegalActionError } from '../../../packages/server/src/errors.ts'
import type { EngineEvent } from '../../../packages/server/src/events.ts'
import { findToken } from '../../../packages/server/src/mapstate.ts'
import { isWholeNumber, pyList, pyOr, pyRepr, pyStr, pyStrip } from '../../../packages/server/src/python.ts'
import { REFEREE, type CommandHandler, type CommandTool, type Registry, type Trigger } from '../../../packages/server/src/registry.ts'
import type { State } from '../../../packages/server/src/state.ts'
import { timeOf } from '../../../packages/server/src/time.ts'
import { oseData, type OseData } from './data.ts'

const MONSTER_HP_TOOL: CommandTool = {
  description:
    'Set the current hit points that a monster group keeps from its last fight, where the ruleset guide says. The state ' +
    'has them in `ose.kept_hp`, by token id. Outside a fight only: in a fight, use the edit tool. The player does not see it.',
  inputs: {
    type: 'object',
    properties: {
      token: { type: 'string', description: 'The id of the monster token.' },
      hp: { type: 'array', items: { type: 'integer' }, description: 'The new current hit points of each monster, in the order of the state, from 1 to its maximum.' },
      reason: { type: 'string', description: 'What happened to the monsters since the fight.' },
    },
    required: ['token', 'hp', 'reason'],
  },
  // The chat shows the label to the player, who must not learn that the monsters recover.
  label: 'Updating the world',
}

export function register(registry: Registry): void {
  registry.addCommand('ose.monster_hp', monsterHp, [REFEREE], MONSTER_HP_TOOL)
  registry.addTrigger('token', removedTrigger)
}

/** Keep the hit points of each monster that is left in `combat`, which ends now. */
export function keepHitPoints(state: State, combat: Combat): void {
  const left = inFight(combat).filter((row) => findToken(state, row.token!) !== null)
  for (const [token, rows] of Object.entries(Object.groupBy(left, (row) => row.token!))) {
    const hp = rows!.map((row) => row.hp as Track)
    oseData(state).kept_hp = { ...oseData(state).kept_hp, [token]: { time: timeOf(state), hp } }
  }
}

/** Take out the kept hit points of the group of `token`, which joins a fight: one track for each monster, or none for a new group. */
export function takeHitPoints(state: State, token: string): Track[] {
  const kept = oseData(state).kept_hp
  const hp = kept?.[token]?.hp ?? []
  delete kept?.[token]
  return hp
}

/** `ose.monster_hp` `{token, hp, reason}`: outside a fight, set the hit points that the group of `token` keeps, one number from 1 to the maximum for each monster. The event is hidden. */
const monsterHp: CommandHandler = (state, command) => {
  if (combatOf(state) !== null) throw new IllegalActionError('kept hit points cannot change during a fight')
  const reason = pyStrip(pyStr(pyOr(command.reason, '')))
  if (!reason) throw new IllegalActionError('monster_hp needs a reason')
  const token = pyStr(command.token)
  const kept = oseData(state).kept_hp?.[token]?.hp
  if (kept === undefined) throw new IllegalActionError(`token ${pyRepr(command.token)} has no kept hit points`)
  const hp = pyList(pyOr(command.hp, []))
  if (hp.length !== kept.length) throw new IllegalActionError(`hp needs ${kept.length} numbers, one for each monster`)
  kept.forEach((track, i) => {
    const value = hp[i]
    if (!isWholeNumber(value) || value < 1 || value > track.max) {
      throw new IllegalActionError(`the hit points of monster ${i + 1} must be a whole number from 1 to ${track.max}, got ${pyRepr(value)}`)
    }
    track.value = value
  })
  return [{ ...editCard(`${findToken(state, token)![1].label}: ${hp.join(', ')} HP`, reason), hidden: true }]
}

/** A later token can get the id of a removed one, so the hit points go with the token. */
const removedTrigger: Trigger<EngineEvent<'token'>> = (state, { change, token }) => {
  if (change === 'removed') delete oseData(state).kept_hp?.[token.id]
  return []
}

/** Take the kept hit points out of the player's copy of the plugin data. */
export function hideHitPoints(shown: OseData): void {
  delete shown.kept_hp
}
