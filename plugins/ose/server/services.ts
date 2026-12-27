/** The services of a settlement in OSE: what a feature of the kind `inn`, `shop` or `temple` opens for the party. */
import { combatOf } from '../../../packages/server/src/combat.ts'
import { living } from '../../../packages/server/src/death.ts'
import { parseDice, rollDice } from '../../../packages/server/src/dice.ts'
import { IllegalActionError } from '../../../packages/server/src/errors.ts'
import { BROADCAST } from '../../../packages/server/src/events.ts'
import { areas, isSettlement } from '../../../packages/server/src/mapstate.ts'
import { hitPoints, setHitPoints } from '../../../packages/server/src/party.ts'
import { PLAYER, type ActionProvider, type CommandHandler, type Registry } from '../../../packages/server/src/registry.ts'
import { wake, type Area, type Member, type State } from '../../../packages/server/src/state.ts'
import { describeSeconds, timeOf } from '../../../packages/server/src/time.ts'
import { clock, DAY_SECONDS } from './dungeon-turn.ts'

const NATURAL_HEALING = 'ose.natural_healing'
/** OSE: the hit points that natural healing gives back for each full day of rest. */
const HEALING_DICE = '1d3'
const MAX_REST_DAYS = 30
const TEMPLE_VISITED = 'ose.temple_visited'

type Service = 'inn' | 'shop' | 'temple'
type Feature = NonNullable<Area['features']>[number]

export function register(registry: Registry): void {
  registry.addCommand('ose.rest_days', restDays, [PLAYER])
  registry.addOutcomes(NATURAL_HEALING, [{ id: 'rested', label: 'Rested', tone: 'good' }], NATURAL_HEALING)
  registry.addCommand('ose.visit_temple', visitTemple, [PLAYER])
  registry.addEvent(TEMPLE_VISITED, BROADCAST, 'The party went to the temple of a settlement.')
  registry.addActionProvider(restActions)
  registry.addActionProvider(templeActions)
}

/** The feature that opens the service `kind` to the party, in any area of the settlement it is on, or undefined when the service is closed. */
export function openService(state: State, kind: Service): Feature | undefined {
  if (!isSettlement(state)) return undefined
  return Object.values(areas(state)).flatMap((area) => area.features ?? []).find((feature) => feature.kind === kind)
}

/** The open service `kind` for a command of the party. Throws when it is closed or the party is in a fight. */
function useService(state: State, kind: Service): Feature {
  if (combatOf(state)) throw new IllegalActionError(`the party cannot go to the ${kind} during a fight`)
  const feature = openService(state, kind)
  if (!feature) throw new IllegalActionError(`no ${kind} is open here`)
  return feature
}

const isHurt = ({ hp }: Member) => hp !== undefined && hp.value < hp.max

/** `ose.rest_days`: the party rests at the inn for a day, or with `until_healed` until no living member is hurt. */
const restDays: CommandHandler = (state, command, ctx) => {
  useService(state, 'inn')
  const patients = living(state).filter(isHurt).map((who) => ({ who, before: hitPoints(who), rolls: [] as number[] }))
  if (command.until_healed && !patients.length) throw new IllegalActionError('nobody in the party is hurt')
  let days = 0
  do {
    days += 1
    for (const { who, rolls } of patients.filter((p) => isHurt(p.who))) {
      const { total } = rollDice(parseDice(HEALING_DICE), ctx.dice)
      rolls.push(total)
      setHitPoints(who, hitPoints(who) + total)
    }
  } while (command.until_healed && days < MAX_REST_DAYS && patients.some((p) => isHurt(p.who)))
  const seconds = days * DAY_SECONDS
  const healed = patients.map(({ who, before }) => `${who.name} ${before} to ${hitPoints(who)}`).join(', ')
  const rolled = patients.map(({ who, rolls }) => `${who.name} ${rolls.join(', ')}`).join('; ')
  return [
    {
      type: 'mechanics',
      procedure: NATURAL_HEALING,
      outcome: 'rested',
      dice: '',
      rolls: [],
      total: null,
      detail: rolled && `${HEALING_DICE} for each day: ${rolled}`,
      text: `The party rests for ${describeSeconds(seconds, ctx.timeUnits)}. ${healed ? `HP: ${healed}` : 'Nobody is hurt'}.`,
    },
    ctx.passTime(state, seconds, { text: `${clock(timeOf(state) + seconds)}.`, rested: true }),
  ]
}

const restActions: ActionProvider = (state) => {
  if (combatOf(state) || !openService(state, 'inn')) return []
  const day = { id: 'ose.rest_days:day', label: 'Rest for a day', command: { type: 'ose.rest_days', until_healed: false } }
  const healed = { id: 'ose.rest_days:healed', label: 'Rest until healed', command: { type: 'ose.rest_days', until_healed: true } }
  return living(state).some(isHurt) ? [day, healed] : [day]
}

/** `ose.visit_temple`: the party goes to the temple, and the Referee plays the scene. */
const visitTemple: CommandHandler = (state) => {
  const { label } = useService(state, 'temple')
  return [{ type: TEMPLE_VISITED, text: `The party goes to ${label}.` }, wake(`the party visits the temple, ${label}`)]
}

const templeActions: ActionProvider = (state) =>
  combatOf(state) || !openService(state, 'temple')
    ? []
    : [{ id: 'ose.visit_temple', label: 'Visit the temple', command: { type: 'ose.visit_temple' } }]
