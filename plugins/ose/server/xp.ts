/**
 * The OSE experience points (XP): what the party earns from the monsters that die in a fight and from the coins that it
 * finds, and the XP award, which shares it among the living members. Until the award it is in `state.ose.earned_xp`.
 */
import { living } from '../../../packages/server/src/death.ts'
import type { EngineEvent } from '../../../packages/server/src/events.ts'
import { isSettlement } from '../../../packages/server/src/mapstate.ts'
import type { Registry, Trigger } from '../../../packages/server/src/registry.ts'
import { noRoll, type Event, type State } from '../../../packages/server/src/state.ts'
import { oseData, type EarnedXp } from './data.ts'
import { oseMember } from './member.ts'

/**
 * The value of each coin in cp (OSE Classic Fantasy: Characters, p70). The book gives it in gp, but a sum of parts of a gp has
 * rounding errors.
 */
const COIN_VALUES: Readonly<Record<string, number>> = { cp: 1, sp: 10, ep: 50, gp: 100, pp: 500 }

const XP_OUTCOMES = [{ id: 'awarded', label: 'XP awarded', tone: 'good' }, { id: 'none', label: 'No XP', tone: 'mixed' }]

const NAMES = new Intl.ListFormat('en-GB')

export function register(registry: Registry): void {
  registry.addOutcomes('ose.xp_award', XP_OUTCOMES, 'ose.awarding_xp')
  registry.addTrigger('gear_found', treasureTrigger)
  registry.addTrigger('moved', arrivalTrigger)
  registry.addTrigger('mechanics', (state, event, ctx) => (event.procedure === 'place_party' ? arrivalTrigger(state, event, ctx) : []))
  registry.addTrigger('session_ending', award)
}

function earned(state: State): EarnedXp {
  return (oseData(state).earned_xp ??= { monsters: 0, treasure_cp: 0, unknown: [] })
}

/** Add the `xp` of a dead monster to what the party earned, or its `name` to the monsters with no known XP value. */
export function earnMonster(state: State, name: string, xp: number | null): void {
  const sums = earned(state)
  if (typeof xp === 'number') sums.monsters += xp
  else if (!sums.unknown.includes(name)) sums.unknown.push(name)
}

const treasureTrigger: Trigger<EngineEvent<'gear_found'>> = (state, { coins }) => {
  for (const [coin, amount] of Object.entries(coins)) earned(state).treasure_cp += amount * (COIN_VALUES[coin] ?? 0)
  return []
}

/** Award the XP when the party comes to a settlement from another map. */
const arrivalTrigger: Trigger = (state, { map, from_map: from }) =>
  from !== undefined && from !== map && isSettlement(state) ? award(state) : []

/**
 * Share the earned XP, or keep it when no member is alive. When it comes to nothing, the coins wait for more, and a card
 * comes only for dead monsters with no known XP value.
 */
function award(state: State): Event[] {
  const data = oseData(state)
  const members = living(state)
  if (data.earned_xp === undefined || !members.length) return []
  const { monsters, treasure_cp, unknown } = data.earned_xp
  const treasure = Math.floor(treasure_cp / COIN_VALUES.gp!)
  const missing = unknown.length ? ` No XP value is known for: ${unknown.join(', ')}.` : ''
  if (monsters + treasure === 0) {
    data.earned_xp.unknown = []
    return missing ? [xpCard('none', `XP: none.${missing}`)] : []
  }
  const share = Math.floor((monsters + treasure) / members.length)
  for (const member of members.map(oseMember)) member.xp = (member.xp ?? 0) + share
  delete data.earned_xp
  const shares = `${share}${members.length > 1 ? ' each' : ''} for ${NAMES.format(members.map((m) => m.name))}`
  return [xpCard('awarded', `XP: ${monsters} for monsters, ${treasure} for treasure. ${shares}.${missing}`)]
}

function xpCard(outcome: 'awarded' | 'none', text: string): Event {
  return { type: 'mechanics', procedure: 'ose.xp_award', outcome, ...noRoll(), text }
}
