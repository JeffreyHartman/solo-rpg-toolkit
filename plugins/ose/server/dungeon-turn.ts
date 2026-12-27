/**
 * The OSE dungeon turn for the harness, ported from `plugins/ose/dungeon_turn.py`: the time units, Search, Listen,
 * Rest, the burn time of a light source, and the wandering check.
 *
 * Search, Listen and Rest each pass one dungeon turn of engine time (ADR 0013), so a fight refuses them. The dungeon turn
 * number is engine time divided by 600 seconds. The engine burns its light list on the `time_passed` event, and the rest
 * counter and darkness checks are triggers on that event, so any pass of time gets them, except on a settlement, where
 * the party is safe and a move passes no time either. The wandering check is the
 * stocking trigger of OSE on that event, so it runs only on a map whose stocker is `ose` (ADR 0015). The dungeon level and
 * the wandering settings are map facts of the active map (`mapFacts`).
 */
import { combatOf } from '../../../packages/server/src/combat.ts'
import { searchDoors } from '../../../packages/server/src/doors.ts'
import { IllegalActionError, PluginError } from '../../../packages/server/src/errors.ts'
import { LIGHT_LIT, sourcesOf } from '../../../packages/server/src/light.ts'
import { isSettlement } from '../../../packages/server/src/mapstate.ts'
import { member } from '../../../packages/server/src/party.ts'
import { pyDict, pyStr, pyTypeName, truthy, type PyDict, type PyValue } from '../../../packages/server/src/python.ts'
import type { ActionProvider, CommandContext, CommandHandler, Responder, StartingLight, Trigger } from '../../../packages/server/src/registry.ts'
import { rollTable, TableError } from '../../../packages/server/src/tables.ts'
import { wake, type Event, type State } from '../../../packages/server/src/state.ts'
import { timeOf, type TimeUnitData } from '../../../packages/server/src/time.ts'
import { oseData } from './data.ts'
import { checkWandering, DungeonError, type WanderingReport } from './dungeon.ts'

/** The event of the OSE darkness rule: no light source burns after a turn. */
export const DARKNESS = 'ose.darkness'
/** The event of the OSE rest rule: the party has gone a turn without rest for `TURNS_BETWEEN_RESTS` turns. */
export const REST_DUE = 'ose.rest_due'

/** OSE: a round is 10 seconds and a dungeon turn is 10 minutes. */
const TURN_SECONDS = 600
export const DAY_SECONDS = 86400
export const TIME_UNITS: Readonly<Record<string, TimeUnitData>> = {
  round: { label: 'round', seconds: 10 },
  turn: { label: 'dungeon turn', seconds: TURN_SECONDS },
  day: { label: 'day', seconds: DAY_SECONDS },
}
const TURNS_BETWEEN_RESTS = 6 // one turn of rest every hour

export const DEFAULT_WANDERING: Readonly<Record<string, PyValue>> = { table: 'ose/wandering-generic', interval: 2, die: 6, chance: 1 }
const TORCH_TURNS = 6 // OSE: a torch burns for 1 hour, which is 6 turns
/** The burn time of each light source in dungeon turns. OSE: a lantern flask of oil burns for 4 hours. */
export const LIGHT_TURNS: Readonly<Record<string, number>> = { torch: TORCH_TURNS, lantern: 24 }
/** A new campaign starts with one lit torch. */
export const STARTING_LIGHT: StartingLight = { source: 'torch', amount: TORCH_TURNS }

export const PROCEDURE_LABELS: Readonly<Record<string, string>> = { 'ose.search': 'Search', 'ose.listen': 'Listen at the door', 'ose.rest': 'Rest' }

/** Outcomes of the 1-in-6 rolls. A roll of 1 finds or hears something. */
export const OUTCOMES: Readonly<Record<string, { id: string; label: string; tone: string }[]>> = {
  'ose.search': [{ id: 'found', label: 'Found', tone: 'good' }, { id: 'nothing', label: 'Nothing found', tone: 'mixed' }],
  'ose.listen': [{ id: 'heard', label: 'A sound', tone: 'good' }, { id: 'nothing', label: 'Nothing heard', tone: 'mixed' }],
  'ose.wandering_check': [
    { id: 'none', label: 'No encounter', tone: 'good' },
    { id: 'encounter', label: 'Wandering monster', tone: 'bad' },
  ],
}

/** The rule that a search or listen card cites when its table names none. */
export const RULES: Readonly<Record<string, string>> = { 'ose.search': 'ose.searching', 'ose.listen': 'ose.doors' }

/** The wake reason when a search or listen roll succeeds. OSE gives both a 1-in-6 chance, so only a 1 succeeds. */
const FOUND_REASONS: Readonly<Record<string, string>> = {
  'ose.search': 'the search finds something', 'ose.listen': 'the party hears a sound beyond the door',
}

/** The map fact of each key of a wandering config. */
const WANDERING_FACTS: Readonly<Record<string, string>> = {
  table: 'ose.wandering_table', interval: 'ose.wandering_interval', die: 'ose.wandering_die', chance: 'ose.wandering_chance',
}

/**
 * The map facts that OSE reads, `key -> [default, description]`, with defaults from the wandering config. With
 * `wandering` null, the default `ose.wandering_table` is null, which means no wandering checks.
 */
export function mapFacts(wandering: Record<string, PyValue> | null): [string, PyValue, string][] {
  const given = truthy(wandering)
  const config = pyDict<PyValue>([...Object.entries(DEFAULT_WANDERING), ...Object.entries(given ? wandering! : {})])
  if (!given) config.table = null
  return [
    ['ose.dungeon_level', 1, 'The dungeon level of the map.'],
    ['ose.wandering_table', config.table, 'The wandering monster table, or null for no wandering checks.'],
    ['ose.wandering_interval', config.interval, 'Turns between two wandering checks.'],
    ['ose.wandering_die', config.die, 'The die of the wandering check.'],
    ['ose.wandering_chance', config.chance, 'A wandering monster comes on this roll or lower.'],
  ]
}

/** The count of dungeon turns that have passed at engine time `time`. */
function turnAt(time: number): number {
  return Math.floor(time / TURN_SECONDS)
}

/** The day of the campaign and the dungeon turn of that day, each from 1, for example "Day 2, turn 14". */
export function clock(time: number): string {
  return `Day ${Math.floor(time / DAY_SECONDS) + 1}, turn ${turnAt(time % DAY_SECONDS) + 1}`
}

export const dungeonActions: ActionProvider = (state) =>
  combatOf(state) || isSettlement(state) ? [] : Object.entries(PROCEDURE_LABELS).map(([name, label]) => ({ id: name, label, command: { type: 'procedure', name } }))

export function search(dataDir: string): CommandHandler {
  return (state, _command, ctx) => rollThenTurn('ose.search', 'ose/searching', dataDir, state, ctx)
}

export function listen(dataDir: string): CommandHandler {
  return (state, _command, ctx) => rollThenTurn('ose.listen', 'ose/listen-at-door', dataDir, state, ctx)
}

export const ROLLS: Readonly<Record<string, (dataDir: string) => CommandHandler>> = { 'ose.search': search, 'ose.listen': listen }

export const rest: CommandHandler = (state, _command, ctx) => {
  refuseInFight(state, 'ose.rest')
  return takeTurn(state, ctx, true)
}

function refuseInFight(state: State, name: string): void {
  if (combatOf(state)) throw new IllegalActionError(`${PROCEDURE_LABELS[name]!} is not possible during a fight`)
}

/**
 * A step between areas, or a try at a door that holds (`door_held`), takes a dungeon turn, but not on a settlement. A trip
 * has passed its own time.
 */
export const moveTrigger: Trigger = (state, event, ctx) => (event.travel || isSettlement(state) ? [] : takeTurn(state, ctx, false))

/** The dungeon turns that a `time_passed` event crossed. */
function turnsCrossed(event: Event): number {
  return (event.crossed as Record<string, number>).turn ?? 0
}

/** Count the turns since the last rest: a rest puts it at 0, any other pass adds its dungeon turns, but not travel or time on a settlement. */
export const restCounterTrigger: Trigger = (state, event) => {
  if (event.travel) return []
  const data = oseData(state)
  if (event.rested === true) {
    data.turns_since_rest = 0
    return []
  }
  if (isSettlement(state)) return []
  const turns = turnsCrossed(event)
  data.turns_since_rest = (data.turns_since_rest ?? 0) + turns
  return turns > 0 && data.turns_since_rest >= TURNS_BETWEEN_RESTS ? [{ type: REST_DUE, text: 'The party must rest.' }] : []
}

/** Python's `value + 1` for a JSON value: a number or a bool adds, anything else raises Python's `TypeError`. */
function pyAddOne(value: unknown): number {
  if (typeof value === 'number') return value + 1
  if (typeof value === 'boolean') return Number(value) + 1
  const type = pyTypeName(value)
  if (type === 'str' || type === 'list') throw new TypeError(`can only concatenate ${type} (not "int") to ${type}`)
  throw new TypeError(`unsupported operand type(s) for +: '${type}' and 'int'`)
}

/** The message of a Python exception in an f-string. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Make the wandering check on each dungeon turn that a `time_passed` event reached and that the interval divides, and
 * stop at the first encounter.
 */
export function wanderingTrigger(dataDir: string): Trigger {
  return (state, event, ctx) => {
    const config = pyDict<PyValue>(Object.entries(WANDERING_FACTS).map(([key, fact]) => [key, ctx.fact(state, fact)]))
    const events: Event[] = []
    const last = turnAt(event.to as number)
    for (let turn = last - turnsCrossed(event) + 1; turn <= last; turn++) {
      const checked = wanderingCheck(state, ctx, config, turn, dataDir)
      events.push(...checked)
      if (checked.some((e) => e.type === 'encounter')) break
    }
    return events
  }
}

function wanderingCheck(state: State, ctx: CommandContext, config: PyDict<PyValue>, turn: number, dataDir: string): Event[] {
  let report: WanderingReport
  try {
    report = checkWandering({ turn, wandering: truthy(config.table) ? config : null }, dataDir, ctx.dice)
  } catch (error) {
    if (error instanceof DungeonError || error instanceof TableError) {
      throw new PluginError(`wandering check failed: ${messageOf(error)}`, { cause: error })
    }
    throw error
  }
  if (!report.checked) return []
  const { roll, needs } = report.check!
  const interval = config.interval
  const level = ctx.fact(state, 'ose.dungeon_level')
  const result = report.encounter ? 'Wandering monster' : 'No encounter'
  const chance = config.chance
  const events: Event[] = [{
    type: 'mechanics',
    procedure: 'ose.wandering_check',
    outcome: report.encounter ? 'encounter' : 'none',
    dice: `d${pyStr(config.die)}`,
    rolls: [roll],
    total: roll,
    target: { value: chance, compare: '<=', source: `${needs}, every ${pyStr(interval)} turns, dungeon level ${pyStr(level)}` },
    ranges: [{ outcome: 'encounter', max: chance }, { outcome: 'none', min: pyAddOne(chance) }],
    detail: `d${pyStr(config.die)} ${roll}, ${needs}, every ${pyStr(interval)} turns`,
    text: `Wandering monster check: rolled ${roll}, needs ${needs}. ${result}.`,
  }]
  if (report.encounter) {
    const monster = report.monster!.result
    events.push({ type: 'encounter', cause: 'wandering', monsters: monster, text: `A wandering encounter: ${monster}.` })
    events.push(wake(`a wandering monster appears: ${monster}`))
  }
  return events
}

/** Answer `light_requested` with the burn time of a torch or a lantern, which the engine adds to its light. */
export const lightResponder: Responder = (state, event) => {
  const kind = event.source
  if (typeof kind !== 'string' || !Object.hasOwn(LIGHT_TURNS, kind)) {
    throw new IllegalActionError(`OSE has no burn time for '${pyStr(kind)}' (known: ${Object.keys(LIGHT_TURNS).join(', ')})`)
  }
  const bearer = member(state, event.who)
  const turns = LIGHT_TURNS[kind]!
  return [{ type: LIGHT_LIT, source: kind, bearer: bearer.id, amount: turns, unit: 'turn', text: `${bearer.name}'s ${kind} burns for ${turns} turns.` }]
}

/** True when no light source burns and the active map is not a settlement. */
export function inDarkness(state: State): boolean {
  return !sourcesOf(state).length && !isSettlement(state)
}

/** After the engine burns the light on a pass that crossed a dungeon turn, and is not travel, say so when the party is in the dark. */
export const darknessTrigger: Trigger = (state, event) =>
  !event.travel && turnsCrossed(event) > 0 && inDarkness(state) ? [{ type: DARKNESS, text: 'The party is in darkness.' }] : []

function rollThenTurn(name: string, table: string, dataDir: string, state: State, ctx: CommandContext): Event[] {
  refuseInFight(state, name)
  let rolled
  try {
    rolled = rollTable(table, dataDir, ctx.dice)
  } catch (error) {
    if (error instanceof TableError) throw new PluginError(`${name}: ${error.message}`, { cause: error })
    throw error
  }
  const hit = rolled.roll <= 1
  const [found, nothing] = OUTCOMES[name]!
  const card: Event = {
    type: 'mechanics',
    procedure: name,
    outcome: (hit ? found : nothing)!.id,
    dice: rolled.dice,
    rolls: rolled.rolls,
    total: rolled.roll,
    target: { value: 1, compare: '<=', source: '1-in-6' },
    ranges: [{ outcome: found!.id, max: 1 }, { outcome: nothing!.id, min: 2 }],
    detail: `${rolled.dice} ${rolled.roll}, a 1 succeeds`,
    text: `${PROCEDURE_LABELS[name]!}: rolled ${rolled.roll} on ${rolled.dice}. ${rolled.result}`,
  }
  if (Object.hasOwn(rolled, 'rule')) card.rule = rolled.rule
  let woken: Event[] = hit ? [wake(FOUND_REASONS[name]!)] : []
  if (hit && name === 'ose.search') woken = [...searchDoors(state), ...woken]
  return [card, ...woken, ...takeTurn(state, ctx, false)]
}

/** Pass one dungeon turn of engine time. */
function takeTurn(state: State, ctx: CommandContext, resting: boolean): Event[] {
  const text = `${clock(timeOf(state) + TURN_SECONDS)}.${resting ? ' The party rests.' : ''}`
  return [ctx.passTime(state, TURN_SECONDS, { text, rested: resting })]
}
