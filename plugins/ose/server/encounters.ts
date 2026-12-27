/**
 * The OSE encounter module (ADR 0022): it answers the `encounter` event, whatever stocked the map, and it gives the
 * record of an encounter by the id of its monster token.
 *
 * The answer rolls the distance, the surprise of the party, the surprise of the monsters and the reaction, in that
 * order, places the monster token and shows the encounter card. A hostile group starts a fight or joins it. Any other
 * group stands by, and a wake asks the Referee to play it. The record is in
 * `state.ose.encounters` while the token is on a map: the engine removes the token of a group that is all out of a fight.
 * When the token goes, the module emits `encounter_ended`.
 */
import type { EngineEvent, EngineEventFields } from '../../../packages/server/src/events.ts'
import { maps, partyArea } from '../../../packages/server/src/mapstate.ts'
import type { Registry, Responder, Trigger } from '../../../packages/server/src/registry.ts'
import type { DiceSource } from '../../../packages/server/src/rng.ts'
import { wake, type Event, type State, type Token } from '../../../packages/server/src/state.ts'
import { rollTable } from '../../../packages/server/src/tables.ts'
import { timeOf } from '../../../packages/server/src/time.ts'
import { placeGroup } from '../../../packages/server/src/commands/tokens.ts'
import { groupToken, joinFight } from './combat.ts'
import { oseData } from './data.ts'
import { TIME_UNITS } from './dungeon-turn.ts'

/** The five results of the reaction table. A result text starts with its label. */
const REACTIONS = [
  { id: 'hostile', label: 'Hostile', tone: 'bad' },
  { id: 'unfriendly', label: 'Unfriendly', tone: 'bad' },
  { id: 'neutral', label: 'Neutral', tone: 'mixed' },
  { id: 'indifferent', label: 'Indifferent', tone: 'mixed' },
  { id: 'friendly', label: 'Friendly', tone: 'good' },
] as const

export interface EncounterRecord {
  /** The map and the area where the encounter began. */
  map: string
  area: string
  cause: EngineEventFields['encounter']['cause']
  /** The text of the stocker that names the monsters. */
  monsters: string
  /** The outcome index that the stocker passed in the `encounter` event. */
  outcome?: number
  distance_feet: number
  surprise: { party: boolean; monsters: boolean }
  reaction: (typeof REACTIONS)[number]['id']
  /** The engine time when the party met the monsters. */
  time: number
}

export function register(registry: Registry, dataDir: string): void {
  registry.addOutcomes('ose.encounter', [...REACTIONS], 'ose.encounters')
  registry.addResponder('encounter', encounterResponder(dataDir))
  registry.addTrigger('token', encounterEndTrigger)
  registry.addTrigger('moved', metOnEntryTrigger)
  registry.addTrigger('moved', leftBehindTrigger)
}

/** The record of the encounter whose monster token is `tokenId`, or null for a token that no encounter placed. */
export function encounterOf(state: State, tokenId: string): EncounterRecord | null {
  return oseData(state).encounters?.[tokenId] ?? null
}

/**
 * The one side that is surprised in a fight that starts now against the token `tokenId`, or null. Surprise ends once
 * engine time passes.
 */
export function surprisedSide(state: State, tokenId: string): 'party' | 'monsters' | null {
  const record = encounterOf(state, tokenId)
  if (record === null || record.time !== timeOf(state) || record.surprise.party === record.surprise.monsters) return null
  return record.surprise.party ? 'party' : 'monsters'
}

function encounterResponder(dataDir: string): Responder<EngineEvent<'encounter'>> {
  return (state, event, ctx) => {
    const { cause, monsters, outcome } = event
    const { ref, label } = groupToken(monsters, dataDir)
    const { card, met, ...rolled } = rollEncounter(label, dataDir, ctx.dice)
    const placed = placeGroup(state, event.area ?? partyArea(state), ref, label, `the encounter roll: ${monsters}`)
    const token = placed.token as Token
    const record: EncounterRecord = {
      map: placed.map as string, area: token.area, cause, monsters, ...(outcome === undefined ? {} : { outcome }), ...rolled,
      time: timeOf(state),
    }
    oseData(state).encounters = { ...oseData(state).encounters, [token.id]: record }
    const answer = record.reaction === 'hostile' ? joinFight(state, token, dataDir, ctx) : [wake(`the party meets ${met}`)]
    return [placed, card, ...answer]
  }
}

/** Roll the encounter with the group `label`, and return its part of the record, its card and, in `met`, the card's text for a wake. */
function rollEncounter(
  label: string, dataDir: string, dice: DiceSource,
): Pick<EncounterRecord, 'distance_feet' | 'surprise' | 'reaction'> & { card: Event; met: string } {
  const distance = rollTable('ose/encounter-distance', dataDir, dice)
  const party = rollTable('ose/surprise', dataDir, dice)
  const monsters = rollTable('ose/surprise', dataDir, dice)
  const reacted = rollTable('ose/reaction', dataDir, dice)
  const surprise = { party: party.result.startsWith('Surprised'), monsters: monsters.result.startsWith('Surprised') }
  const reaction = REACTIONS.find((r) => reacted.result.startsWith(r.label))!
  const feet = distance.roll * 10
  const met = `${label}, ${feet} feet away. ${reaction.label}. ${surpriseText(surprise)}`
  const card: Event = {
    type: 'mechanics', procedure: 'ose.encounter', outcome: reaction.id,
    dice: reacted.dice, rolls: reacted.rolls, total: reacted.roll,
    detail: `distance ${distance.dice}: ${distance.roll}, times 10 feet; surprised on a d6 of 1 or 2: party ${party.roll}, monsters ${monsters.roll}`,
    text: `${met[0]!.toUpperCase()}${met.slice(1)}.`,
  }
  return { card, met, distance_feet: feet, surprise, reaction: reaction.id }
}

function surpriseText({ party, monsters }: EncounterRecord['surprise']): string {
  if (party && monsters) return 'Both sides are surprised'
  if (party) return 'The party is surprised'
  return monsters ? 'The monsters are surprised' : 'No one is surprised'
}

/** The encounter of a token that leaves the map is over: won when its whole group is out of a fight, else parted. */
const encounterEndTrigger: Trigger<EngineEvent<'token'>> = (state, event) => {
  const token = event.token.id
  const record = encounterOf(state, token)
  if (event.change !== 'removed' || record === null) return []
  delete oseData(state).encounters![token]
  const { map, area, cause, outcome } = record
  return [{
    type: 'encounter_ended', map, area, token, cause, ...(outcome === undefined ? {} : { outcome }), result: event.out ? 'won' : 'parted',
    text: `The encounter is over: the monsters are ${event.out ? 'beaten' : 'gone'}.`,
    ...(event.hidden ? { hidden: true } : {}),
  }]
}

/**
 * Put the time of an encounter that began on the step into its area at the end of that step. A stocker rolls it before
 * `moved` passes the dungeon turn of the step.
 */
const metOnEntryTrigger: Trigger<EngineEvent<'moved'>> = (state, event) => {
  const now = timeOf(state)
  for (const record of Object.values(oseData(state).encounters ?? {})) {
    if (record.map === event.map && record.area === event.to && record.time === now - TIME_UNITS.turn!.seconds) record.time = now
  }
  return []
}

/** Wake the Referee when the party steps out of an area where the monsters of an encounter stand. */
const leftBehindTrigger: Trigger<EngineEvent<'moved'>> = (state, event) => {
  const map = maps(state)[(event.from_map ?? event.map)!]!
  const left = map.tokens.filter((token) => token.area === event.from && encounterOf(state, token.id))
  if (!left.length) return []
  const groups = left.map((token) => token.label).join(' and ')
  return [wake(`the party leaves ${groups} behind in ${map.areas[event.from]!.name}, and the Referee decides whether the monsters follow`)]
}
