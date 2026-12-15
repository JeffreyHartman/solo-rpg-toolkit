/**
 * The OSE dungeon turn, ported from `dungeon.py`: clock, light, rest, and the wandering monster check.
 *
 * The OSE plugin uses `advanceClock` and `checkWandering`. `loadState`, `saveState` and `advanceTurn` keep the shape
 * of the Python module for its tests.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { parseDice, rollDice } from '../../../packages/server/src/dice.ts'
import { isWholeNumber, loads, pyCopy, pyDumps, pyIntOf, pyRepr, truthy, type PyValue } from '../../../packages/server/src/python.ts'
import type { DiceSource } from '../../../packages/server/src/rng.ts'
import { rollTable, type TableRoll } from '../../../packages/server/src/tables.ts'

const TURNS_BETWEEN_RESTS = 6 // one turn of rest every hour
const ENCOUNTER_DISTANCE = '2d6'
const SURPRISED_ON = 2 // a d6 result of 1 or 2 surprises that side

/** The dungeon state cannot be read or written. */
export class DungeonError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DungeonError'
  }
}

/** The clock of `advanceClock`. A key that is missing reads as its start value. */
export interface DungeonState {
  turn?: number
  turns_since_rest?: number
  level?: unknown
  room?: unknown
  light?: unknown[]
  wandering?: Record<string, PyValue> | null
  [key: string]: unknown
}

export interface ClockPayload {
  turn: number
  level: unknown
  room: unknown
  light_expired: { kind: unknown; bearer: unknown }[]
  in_darkness: boolean
  rested: boolean
  rest_due: boolean
  state: DungeonState & { turn: number; turns_since_rest: number }
  wandering?: WanderingReport
}

export interface WanderingReport {
  checked: boolean
  reason?: string
  check?: { roll: number; needs: string }
  encounter?: boolean
  monster?: TableRoll
  distance_feet?: number
  surprise?: { party: boolean; monsters: boolean }
  reaction?: TableRoll
}

export function loadState(path: string): DungeonState {
  if (!existsSync(path)) throw new DungeonError(`dungeon state not found: ${path}`)
  try {
    return loads(readFileSync(path, 'utf8')) as DungeonState
  } catch (error) {
    throw new DungeonError(`invalid JSON in ${path}: ${(error as Error).message}`)
  }
}

export function saveState(path: string, state: DungeonState): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${pyDumps(state as PyValue, 2)}\n`)
}

/** Advance one turn. With `rest`, the turn is spent resting and `turns_since_rest` goes back to 0. */
export function advanceTurn(state: DungeonState, dataDir: string, dice: DiceSource, rest = false): ClockPayload {
  const payload = advanceClock(state, rest)
  payload.wandering = checkWandering(payload.state, dataDir, dice)
  return payload
}

/** Advance the turn counter and burn the light, without the wandering check. The caller's state does not change. */
export function advanceClock(given: DungeonState, rest = false): ClockPayload {
  const state = pyCopy(given)
  state.turn = (Object.hasOwn(state, 'turn') ? state.turn! : 0) + 1
  state.turns_since_rest = rest ? 0 : (Object.hasOwn(state, 'turns_since_rest') ? state.turns_since_rest! : 0) + 1

  const burning: Record<string, unknown>[] = []
  const expired: { kind: unknown; bearer: unknown }[] = []
  for (const entry of (truthy(state.light as PyValue) ? state.light! : []) as Record<string, unknown>[]) {
    const source = pyCopy(entry)
    const turnsLeft = source.turns_left
    if (!isWholeNumber(turnsLeft)) {
      throw new DungeonError(
        `light source ${pyRepr(source)} needs an integer turns_left ` +
          '(for example {"kind": "torch", "bearer": "Hana", "turns_left": 6})',
      )
    }
    source.turns_left = turnsLeft - 1
    if (turnsLeft - 1 > 0) burning.push(source)
    else expired.push({ kind: source.kind ?? null, bearer: source.bearer ?? null })
  }
  if (Object.hasOwn(state, 'light')) state.light = burning

  return {
    turn: state.turn,
    level: state.level ?? null,
    room: state.room ?? null,
    light_expired: expired,
    in_darkness: !burning.length,
    rested: rest,
    rest_due: state.turns_since_rest >= TURNS_BETWEEN_RESTS,
    state: state as ClockPayload['state'],
  }
}

/** `config.get(key, fallback)` of Python. */
function get(config: Record<string, PyValue>, key: string, fallback: PyValue): PyValue {
  return Object.hasOwn(config, key) ? config[key] : fallback
}

/**
 * Roll the wandering check of `state.wandering` on each turn that its interval divides. The dice of a hit come in this
 * order: the check, the monster table, the distance, the party's surprise, the monsters' surprise, the reaction table.
 */
export function checkWandering(state: { turn: number; wandering?: Record<string, PyValue> | null }, dataDir: string, dice: DiceSource): WanderingReport {
  const config = state.wandering
  if (!truthy(config)) return { checked: false, reason: 'no wandering table on this level' }
  const table = get(config!, 'table', get(config!, 'wandering_table', null))
  if (!truthy(table)) {
    throw new DungeonError(
      'wandering config in state/clock.json needs a "table" (for example {"table": "ose/my-level-1", "interval": 2})',
    )
  }
  const interval = pyIntOf(get(config!, 'interval', get(config!, 'wandering_interval_turns', 2)))
  if (interval < 1 || state.turn % interval !== 0) return { checked: false, reason: `checked every ${interval} turns` }

  const die = pyIntOf(get(config!, 'die', 6))
  const chance = pyIntOf(get(config!, 'chance', 1))
  const check = dice.roll(1, die)
  const report: WanderingReport = { checked: true, check: { roll: check, needs: `${chance}-in-${die}` }, encounter: check <= chance }
  if (!report.encounter) return report

  report.monster = rollTable(table as string, dataDir, dice)
  report.distance_feet = rollDice(parseDice(ENCOUNTER_DISTANCE), dice).total * 10
  const party = dice.roll(1, 6) <= SURPRISED_ON
  report.surprise = { party, monsters: dice.roll(1, 6) <= SURPRISED_ON }
  report.reaction = rollTable(get(config!, 'reaction_table', 'ose/reaction') as string, dataDir, dice)
  return report
}
