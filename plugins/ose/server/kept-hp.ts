/**
 * The hit points that a monster group keeps from one fight to the next, in `state.ose.kept_hp` (ADR 0022). The engine
 * never heals a monster.
 */
import type { Track } from '@solo-rpg/shared/protocol'
import { inFight, type Combat } from '../../../packages/server/src/combat.ts'
import type { EngineEvent } from '../../../packages/server/src/events.ts'
import { findToken } from '../../../packages/server/src/mapstate.ts'
import type { PlayerView, Registry, Trigger } from '../../../packages/server/src/registry.ts'
import type { State } from '../../../packages/server/src/state.ts'
import { timeOf } from '../../../packages/server/src/time.ts'
import { oseData, type OseData } from './data.ts'

export function register(registry: Registry): void {
  registry.addTrigger('token', removedTrigger)
  registry.addPlayerView('ose', withoutKept)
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

/** A later token can get the id of a removed one, so the hit points go with the token. */
const removedTrigger: Trigger<EngineEvent<'token'>> = (state, { change, token }) => {
  if (change === 'removed') delete oseData(state).kept_hp?.[token.id]
  return []
}

const withoutKept: PlayerView = (data) => {
  delete (data as OseData).kept_hp
}
