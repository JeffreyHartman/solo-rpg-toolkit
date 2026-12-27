/**
 * The OSE encounter module (ADR 0022): it answers the `encounter` event, whatever stocked the map, and it gives the
 * record of an encounter by the id of its monster token.
 *
 * The answer rolls the distance, the surprise of the party, the surprise of the monsters and the reaction, in that
 * order, places the monster token, shows the encounter card, and starts a fight or joins it. The record is in
 * `state.ose.encounters` while the token is on a map: the engine removes the token of a group that is all out of a fight.
 */
import type { EngineEvent, EngineEventFields } from '../../../packages/server/src/events.ts'
import { partyArea } from '../../../packages/server/src/mapstate.ts'
import type { Registry, Responder, Trigger } from '../../../packages/server/src/registry.ts'
import type { DiceSource } from '../../../packages/server/src/rng.ts'
import type { Event, State, Token } from '../../../packages/server/src/state.ts'
import { rollTable } from '../../../packages/server/src/tables.ts'
import { timeOf } from '../../../packages/server/src/time.ts'
import { placeGroup } from '../../../packages/server/src/commands/tokens.ts'
import { groupToken, joinFight } from './combat.ts'
import { oseData } from './data.ts'

/** The five results of the reaction table. A result text starts with its label. */
const REACTIONS = [
  { id: 'hostile', label: 'Hostile', tone: 'bad' },
  { id: 'unfriendly', label: 'Unfriendly', tone: 'bad' },
  { id: 'neutral', label: 'Neutral', tone: 'mixed' },
  { id: 'indifferent', label: 'Indifferent', tone: 'mixed' },
  { id: 'friendly', label: 'Friendly', tone: 'good' },
] as const

export interface EncounterRecord {
  cause: EngineEventFields['encounter']['cause']
  /** The text of the stocker that names the monsters. */
  monsters: string
  /** The outcome index that the stocker passed in the `encounter` event. */
  outcome?: number
  distance_feet: number
  surprise: { party: boolean; monsters: boolean }
  reaction: (typeof REACTIONS)[number]['id']
  /** The engine time of the rolls. */
  time: number
}

export function register(registry: Registry, dataDir: string): void {
  registry.addOutcomes('ose.encounter', [...REACTIONS], 'ose.encounters')
  registry.addResponder('encounter', encounterResponder(dataDir))
  registry.addTrigger('token', removedTokenTrigger)
}

/** The record of the encounter whose monster token is `tokenId`, or null for a token that no encounter placed. */
export function encounterOf(state: State, tokenId: string): EncounterRecord | null {
  return oseData(state).encounters?.[tokenId] ?? null
}

function encounterResponder(dataDir: string): Responder<EngineEvent<'encounter'>> {
  return (state, event, ctx) => {
    const { cause, monsters, outcome } = event
    const { ref, label } = groupToken(monsters, dataDir)
    const { card, ...rolled } = rollEncounter(label, dataDir, ctx.dice)
    const placed = placeGroup(state, event.area ?? partyArea(state), ref, label, `the encounter roll: ${monsters}`)
    const token = placed.token as Token
    const record: EncounterRecord = { cause, monsters, ...(outcome === undefined ? {} : { outcome }), ...rolled, time: timeOf(state) }
    oseData(state).encounters = { ...oseData(state).encounters, [token.id]: record }
    return [placed, card, ...joinFight(state, token, outcome ?? null, dataDir, ctx)]
  }
}

/** Roll the encounter with the group `label`, and return its part of the record and its card. */
function rollEncounter(
  label: string, dataDir: string, dice: DiceSource,
): Pick<EncounterRecord, 'distance_feet' | 'surprise' | 'reaction'> & { card: Event } {
  const distance = rollTable('ose/encounter-distance', dataDir, dice)
  const party = rollTable('ose/surprise', dataDir, dice)
  const monsters = rollTable('ose/surprise', dataDir, dice)
  const reacted = rollTable('ose/reaction', dataDir, dice)
  const surprise = { party: party.result.startsWith('Surprised'), monsters: monsters.result.startsWith('Surprised') }
  const reaction = REACTIONS.find((r) => reacted.result.startsWith(r.label))!
  const feet = distance.roll * 10
  const card: Event = {
    type: 'mechanics', procedure: 'ose.encounter', outcome: reaction.id,
    dice: reacted.dice, rolls: reacted.rolls, total: reacted.roll,
    detail: `distance ${distance.dice}: ${distance.roll}, times 10 feet; surprised on a d6 of 1 or 2: party ${party.roll}, monsters ${monsters.roll}`,
    text: `${label[0]!.toUpperCase()}${label.slice(1)}, ${feet} feet away. ${reaction.label}. ${surpriseText(surprise)}`,
  }
  return { card, distance_feet: feet, surprise, reaction: reaction.id }
}

function surpriseText({ party, monsters }: EncounterRecord['surprise']): string {
  if (party && monsters) return 'Both sides are surprised.'
  if (party) return 'The party is surprised.'
  return monsters ? 'The monsters are surprised.' : 'No one is surprised.'
}

const removedTokenTrigger: Trigger = (state, event) => {
  if (event.change === 'removed') delete oseData(state).encounters?.[(event.token as Token).id]
  return []
}
