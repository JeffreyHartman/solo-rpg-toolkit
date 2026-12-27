/**
 * FlexTale treasure, ported from `plugins/flextale/treasure.py`: rolls the treasure tables and reports what the party
 * finds with a `gear_found` event.
 *
 * Coin amounts come from the coin tables of the table family, one amount for each level band. Gems and items become rows
 * of the party gear. An item row that holds a list of ranges is rolled on for the item. An item row that says to roll again
 * names a change to the next result, which only the card of that result shows.
 */
import type { Action } from '@solo-rpg/shared/protocol'
import { LEVEL_BANDS, parseCoinSlot } from '../../../packages/server/src/coins.ts'
import { living } from '../../../packages/server/src/death.ts'
import { FlextaleDataError } from '../../../packages/server/src/errors.ts'
import { gearFound } from '../../../packages/server/src/gear.ts'
import { judgmentRequest } from '../../../packages/server/src/judgment.ts'
import { memberLevel } from '../../../packages/server/src/party.ts'
import { PY_SPACE_CLASS, pyDict, pyGet, pyInt, pyStrip, truthy, type PyDict, type PyValue } from '../../../packages/server/src/python.ts'
import type { CommandHandler, Registry } from '../../../packages/server/src/registry.ts'
import type { DiceSource } from '../../../packages/server/src/rng.ts'
import type { Event, State } from '../../../packages/server/src/state.ts'
import type { TableRoll } from '../../../packages/server/src/tables.ts'
import { currentOutcomes, pendingCombat } from './encounters.ts'
import { OUTCOMES } from './outcomes.ts'
import { CARD_RULES } from './rule-index.ts'
import { card, contextLetter, roll, rowName, tableFamily } from './tabledata.ts'

const ITEM_TABLES: [string, (c: string) => string][] = [
  ['potion', (c) => `potion-${c}`], ['mundane', (c) => `mundane-items-${c}`],
  ['armor', (c) => `armor-${c}`], ['weapon', (c) => `weapon-${c}`],
]
const LEVELS = ['low', 'medium', 'high']
const MAX_DEPTH = 2
const MAX_REROLLS = 10
const LIST_ENTRY = /^\s*(?:\d+-)?(\d+)=(.+)$/su
/** A row such as "Gilded: Roll again", which changes the result of the next roll. */
const ROLL_AGAIN = /^[^:]+:\s*roll again\b/iu
// The weapon and armour rows end in one bonus for each difficulty context, and the first of them is "Normal".
const ENTRY_NAME_END = /\(|\sNormal\s+\+1/u
const DICE_COUNT = new RegExp(`(\\p{Nd}+)d(\\p{Nd}+)${PY_SPACE_CLASS}*x`, 'u')

/** What a draw gives: gold, gems and items by name, the first roll, and each Favorable choice still open. */
interface Gain {
  gp: number
  gems: PyDict<number>
  items: PyDict<number>
  first: number
  choices: [Gain, Gain][]
}

interface Draw {
  dataDir: string
  letter: string
  family: string
  /** The index in `LEVEL_BANDS` of the band of the party. */
  band: number
  dice: DiceSource
  events: Event[]
  notes: string[]
}

const TREASURE = 'flextale.treasure'

export function register(registry: Registry, dataDir: string): void {
  registry.addJudgmentCategory(TREASURE, 'Treasure choices the book leaves to the player')
  registry.addProcedure(TREASURE, treasureProcedure(dataDir), undefined, {
    label: 'Collect treasure', outcomes: OUTCOMES[TREASURE], rule: CARD_RULES[TREASURE],
  })
  registry.addActionProvider(treasureActions)
}

export function treasureActions(state: State): Action[] {
  const waiting = currentOutcomes(state).some((o) => o.kind === 'treasure' && o.status === 'pending')
  if (!waiting || pendingCombat(state) || truthy(pyGet(state, 'combat', null) as PyValue)) return []
  return [{ id: TREASURE, label: 'Collect the treasure', command: { type: 'procedure', name: TREASURE } }]
}

function treasureProcedure(dataDir: string): CommandHandler {
  return (state, command, ctx) => {
    const events: Event[] = []
    const notes: string[] = []
    let gain: Gain
    if (Object.hasOwn(command, 'judgment')) {
      const judgment = command.judgment as { answer: string; data: { gain: Gain } }
      gain = judgment.data.gain
      settle(gain, judgment.answer)
    } else {
      const rolls: Draw = {
        dataDir, letter: contextLetter(state, ctx), family: tableFamily(ctx.settings), band: levelBand(state), dice: ctx.dice, events, notes,
      }
      gain = draw(rolls, mainTable(rolls), 0)
      const pending = currentOutcomes(state).find((o) => o.kind === 'treasure' && o.status === 'pending')
      if (pending !== undefined) pending.status = 'resolved'
    }
    if (gain.choices.length) {
      const [first, second] = gain.choices[0]!
      const options = [`First draw: ${describe(first)}`, `Second draw: ${describe(second)}`]
      events.push(judgmentRequest(TREASURE, 'Favorable Treasure: which draw does the party keep?', {
        suggestion: first.first >= second.first ? options[0]! : options[1]!,
        reason: 'The draw with the higher first roll is the better treasure.',
        options,
        data: { gain },
      }))
      return events
    }
    const items = Object.entries(found(gain)).map(([name, n]) => pyDict<PyValue>([['name', name], ['quantity', n]]))
    const text = `Treasure: ${describe(gain)}.` + notes.map((n) => ` ${n}`).join('')
    events.push(gearFound({ gp: gain.gp }, items, text))
    return events
  }
}

/** The gems and then the items of `gain` by name, as Python's `{**gems, **items}`. */
function found(gain: Gain): PyDict<number> {
  return pyDict<number>([...Object.entries(gain.gems), ...Object.entries(gain.items)])
}

function describe(gain: Gain): string {
  const parts = gain.gp ? [`${gain.gp} gp`] : []
  for (const [name, n] of Object.entries(found(gain))) {
    parts.push(n !== 1 || Object.hasOwn(gain.gems, name) ? `${n} x ${name}` : name)
  }
  return parts.length ? parts.join(', ') : 'nothing'
}

/** Replace the first open Favorable choice of `gain` with the draw the answer names. */
function settle(gain: Gain, answer: string): void {
  const [first, second] = gain.choices.shift()!
  merge(gain, answer.startsWith('First draw') ? first : second)
}

function empty(): Gain {
  return { gp: 0, gems: pyDict(), items: pyDict(), first: 0, choices: [] }
}

function merge(into: Gain, other: Gain): void {
  into.gp += other.gp
  into.choices.push(...other.choices)
  for (const key of ['gems', 'items'] as const) {
    for (const [name, count] of Object.entries(other[key])) into[key][name] = pyGet(into[key], name, 0) + count
  }
}

/** What one table row names: the row itself, or the entry of its list that `roll` fell on. */
interface RowItem {
  name: string
  count: number
  roll?: string
}

/** A table that a treasure rolls on: the main treasure table, or one that its rows send to. */
interface TreasureTable {
  name: string
  /** The label of its cards. */
  label: string
  /** The card outcome of a row that is none of `SPECIAL_ROWS`. */
  outcome: (low: string) => string
  /** What the detail of its card adds for such a row. */
  detail?: string
  /** What such a row gives. */
  gain: (rolled: TableRoll, item: RowItem) => Gain
}

/** The rows, by the start of their text, that every treasure table can hold, with their card outcomes. */
const SPECIAL_ROWS: [prefix: string, outcome: 'poison' | 'nothing' | 'more' | 'favorable'][] = [
  ['contact poison', 'poison'], ['no treasure', 'nothing'], ['additional treasure', 'more'], ['favorable treasure', 'favorable'],
]

/** The card outcome of `row` when it is one of `SPECIAL_ROWS`, else undefined. */
export function specialRow(row: string) {
  const low = pyStrip(row).toLowerCase()
  return SPECIAL_ROWS.find(([prefix]) => low.startsWith(prefix))?.[1]
}

/** Roll `table` until a result gives something, and return what it gives. `change` is the name of an earlier `ROLL_AGAIN` row, which the card adds to the item. */
function draw(d: Draw, table: TreasureTable, depth: number, change: string | null = null): Gain {
  for (let attempt = 0; attempt < MAX_REROLLS; attempt++) {
    const rolled = roll(d.dataDir, table.name, d.dice)
    if (ROLL_AGAIN.test(rolled.result)) {
      d.events.push(card(TREASURE, rolled, table.label, 'again'))
      change = rowName(rolled.result)
      continue
    }
    const special = specialRow(rolled.result)
    const item = rollList(rolled.result, d.dice) ?? { name: rowName(rolled.result), count: 1 }
    const event = card(TREASURE, rolled, table.label, special ?? table.outcome(pyStrip(rolled.result).toLowerCase()))
    if (item.roll) event.detail = `${event.detail as string}, then ${item.roll} on its row`
    if (special === undefined) event.text = `${table.label}: ${item.name}${change === null ? '' : ` (${change})`}`
    if (special === undefined && table.detail) event.detail = `${event.detail as string}, ${table.detail}`
    d.events.push(event)
    if (special === 'poison') {
      d.notes.push('The treasure carries a contact poison.')
      continue
    }
    if ((special === 'more' || special === 'favorable') && depth >= MAX_DEPTH) continue
    const gain = special === undefined ? table.gain(rolled, item) : empty()
    gain.first = rolled.roll
    if (special === 'more' || special === 'favorable') {
      const first = draw(d, table, depth + 1, change)
      const second = draw(d, table, depth + 1, change)
      if (special === 'favorable') gain.choices.push([first, second])
      else for (const each of [first, second]) merge(gain, each)
    }
    return gain
  }
  throw new FlextaleDataError(`table ${table.name} kept asking for a reroll`)
}

/** The main treasure table. Each of its rows names a coin, gem or item table to roll on, or is an item itself. */
function mainTable(d: Draw): TreasureTable {
  return {
    name: `treasure-${d.letter}`, label: 'Treasure',
    outcome: (low) => (levelOf(low, 'coin') ? 'coins' : levelOf(low, 'gem') ? 'gems' : 'item'),
    gain: (rolled, item) => {
      const table = subTable(pyStrip(rolled.result).toLowerCase(), d)
      return table === null ? { ...empty(), items: pyDict([[item.name, item.count]]) } : draw(d, table, 0)
    },
  }
}

/** The table that the main table's row `low` sends to, or null for a row that is an item itself. */
function subTable(low: string, d: Draw): TreasureTable | null {
  const coin = levelOf(low, 'coin')
  if (coin) {
    return {
      name: `treasure-${coin}-coin-${d.letter}-${d.family}`, label: 'Coins', outcome: () => 'coins', detail: `levels ${LEVEL_BANDS[d.band]!.levels}`,
      gain: (rolled) => ({ ...empty(), gp: coins(rolled.result, d.band, d.dice, rolled.table) }),
    }
  }
  const gem = levelOf(low, 'gem')
  if (gem) {
    return {
      name: `treasure-${gem}-gem-${d.letter}-${d.family}`, label: 'Gems', outcome: () => 'gems',
      gain: (rolled) => ({ ...empty(), gems: pyDict([[rowName(rolled.result), rollCount(rolled.result, d.dice)]]) }),
    }
  }
  const item = ITEM_TABLES.find(([prefix]) => low.startsWith(prefix))
  if (item === undefined) return null
  const [prefix, name] = item
  return {
    name: name(d.letter), label: 'Item', outcome: () => 'item',
    gain: (_, entry) => ({ ...empty(), items: pyDict([[`${prefix === 'potion' ? 'Potion of ' : ''}${entry.name}`, entry.count]]) }),
  }
}

/**
 * Roll on the list that `row` holds after its name, such as "Blades: 1-3=Dagger; 4=2d4x darts". The roll falls on the first
 * entry whose highest number is at least the roll, because lists in the book skip or repeat a number. Null for a row
 * with no list, or with a list whose highest numbers do not rise.
 */
function rollList(row: string, dice: DiceSource): RowItem | null {
  const entries: { max: number; text: string }[] = []
  let highest = 0
  for (const part of row.slice(row.indexOf(':') + 1).split(';')) {
    const [, max, text] = LIST_ENTRY.exec(part) ?? []
    if (max === undefined || Number(max) <= highest) return null
    highest = Number(max)
    entries.push({ max: highest, text: text! })
  }
  const roll = dice.roll(1, highest)
  const name = entries.find((entry) => roll <= entry.max)!.text.split(ENTRY_NAME_END)[0]!
  return { name: pyStrip(name.replace(DICE_COUNT, '')), count: rollCount(name, dice), roll: `d${highest} ${roll}` }
}

/** The level that a row such as "Low Coin" names for `what`, or undefined. */
function levelOf(low: string, what: 'coin' | 'gem'): string | undefined {
  return LEVELS.find((level) => low.startsWith(`${level} ${what}`))
}

/** The index in `LEVEL_BANDS` of the band that holds the highest level of a living member. */
function levelBand(state: State): number {
  const level = Math.max(...living(state).map(memberLevel))
  return LEVEL_BANDS.findIndex((band) => level <= band.max)
}

function coins(result: string, band: number, dice: DiceSource, table: string): number {
  const slot = parseCoinSlot(result, band)
  if (slot === null) throw new FlextaleDataError(`cannot read the coin amount for levels ${LEVEL_BANDS[band]!.levels} in table ${table}`)
  const [count, sides, factor] = slot
  let total = 0
  for (let i = 0; i < count; i++) total += dice.roll(1, sides)
  return total * factor
}

function rollCount(result: string, dice: DiceSource): number {
  const match = DICE_COUNT.exec(result)
  if (match === null) return 1
  let total = 0
  for (let i = 0; i < pyInt(match[1]!)!; i++) total += dice.roll(1, pyInt(match[2]!)!)
  return total
}
