/**
 * The OSE encounter module (ADR 0022): it answers the `encounter` event, whatever stocked the map, and it keeps the
 * record of each encounter.
 *
 * The answer rolls the distance, the surprise of the party, the surprise of the monsters and the reaction, in that
 * order, places the monster token, whose line replaces that of the event, and shows the encounter card. A hostile group
 * starts a fight or joins it. Any other group stands by, and a wake asks the Referee to play it. The record is in
 * `state.ose.encounters` (`data.ts`) while the token is on a map: the engine removes the token of a group that is all
 * out of a fight. When the token goes, the module emits `encounter_ended`.
 */
import { PluginError } from '../../../packages/server/src/errors.ts'
import type { EngineEvent } from '../../../packages/server/src/events.ts'
import { maps, partyArea } from '../../../packages/server/src/mapstate.ts'
import type { Registry, Responder, Trigger } from '../../../packages/server/src/registry.ts'
import type { DiceSource } from '../../../packages/server/src/rng.ts'
import { wake, type Event, type Token } from '../../../packages/server/src/state.ts'
import { rollTable, type TableRoll } from '../../../packages/server/src/tables.ts'
import { timeOf } from '../../../packages/server/src/time.ts'
import { placeGroup } from '../../../packages/server/src/commands/tokens.ts'
import type { Bestiary } from './bestiary.ts'
import { groupToken, joinFight } from './combat.ts'
import { encounterOf, oseData, type EncounterRecord, type OseData } from './data.ts'
import { TIME_UNITS } from './dungeon-turn.ts'

/** The two results of the surprise table. A result text starts with its label. */
const SURPRISES = [{ label: 'Surprised', surprised: true }, { label: 'Not surprised', surprised: false }]
/** The five results of the reaction table. A result text starts with its label. */
const REACTIONS: { id: EncounterRecord['reaction']; label: string; tone: string }[] = [
  { id: 'hostile', label: 'Hostile', tone: 'bad' },
  { id: 'unfriendly', label: 'Unfriendly', tone: 'bad' },
  { id: 'neutral', label: 'Neutral', tone: 'mixed' },
  { id: 'indifferent', label: 'Indifferent', tone: 'mixed' },
  { id: 'friendly', label: 'Friendly', tone: 'good' },
]

export function register(registry: Registry, dataDir: string, bestiary: Bestiary): void {
  registry.addOutcomes('ose.encounter', REACTIONS, 'ose.encounters')
  registry.addResponder('encounter', encounterResponder(dataDir, bestiary))
  registry.addTrigger('token', encounterEndTrigger)
  registry.addTrigger('moved', metOnEntryTrigger)
  registry.addTrigger('moved', leftBehindTrigger)
}

/** Take the outcome index out of the player's copy of each record, because it counts the hidden outcomes too. */
export function hideOutcomeIndex(data: OseData): void {
  for (const record of Object.values(data.encounters ?? {})) delete record.outcome
}

function encounterResponder(dataDir: string, bestiary: Bestiary): Responder<EngineEvent<'encounter'>> {
  return (state, event, ctx) => {
    const { cause, monsters, outcome } = event
    const { ref, label } = groupToken(monsters, bestiary, ctx.dice)
    const { card, met, ...rolled } = rollEncounter(label, dataDir, ctx.dice)
    const placed = placeGroup(state, event.area ?? partyArea(state), ref, label, `the encounter roll: ${monsters}`)
    delete event.text
    const token = placed.token as Token
    const record: EncounterRecord = {
      map: placed.map as string, area: token.area, cause, monsters, ...(outcome === undefined ? {} : { outcome }), ...rolled,
      time: timeOf(state),
    }
    oseData(state).encounters = { ...oseData(state).encounters, [token.id]: record }
    const answer = record.reaction === 'hostile' ? joinFight(state, token, 'monsters', bestiary, ctx) : [wake(`the party meets ${met}`)]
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
  const surprise = { party: resultOf(party, SURPRISES).surprised, monsters: resultOf(monsters, SURPRISES).surprised }
  const reaction = resultOf(reacted, REACTIONS)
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

/** The one of `results` whose label the rolled row starts with. */
function resultOf<T extends { label: string }>(rolled: TableRoll, results: readonly T[]): T {
  const found = results.find((r) => rolled.result.startsWith(r.label))
  if (found !== undefined) return found
  throw new PluginError(`table '${rolled.table}': the row '${rolled.result}' starts with none of ${results.map((r) => r.label).join(', ')}`)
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
  const { map, area, cause, outcome, fled } = record
  const fought = { none: 'are beaten', some: 'are dead or fled', all: 'fled' }[fled ?? 'none']
  return [{
    type: 'encounter_ended', map, area, token, cause, ...(outcome === undefined ? {} : { outcome }), result: event.out ? 'won' : 'parted',
    text: `The encounter is over: the monsters ${event.out ? fought : 'are gone'}.`,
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

/** Wake the Referee when the party steps out of an area where the monsters of an encounter stand, or flees from any monsters. */
const leftBehindTrigger: Trigger<EngineEvent<'moved'>> = (state, event) => {
  const map = maps(state)[(event.from_map ?? event.map)!]!
  const left = map.tokens.filter((token) => token.area === event.from && (event.fled ? token.kind === 'monster' : encounterOf(state, token.id)))
  if (!left.length) return []
  const groups = left.map((token) => token.label).join(' and ')
  const where = map.areas[event.from]!.name
  const parting = event.fled ? `flees from ${groups} in ${where}` : `leaves ${groups} behind in ${where}`
  return [wake(`the party ${parting}, and the Referee decides whether the monsters follow`)]
}
