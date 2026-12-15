/**
 * FlexTale treasure, ported from `plugins/flextale/treasure.py`: rolls the treasure tables and reports what the party
 * finds with a `gear_found` event.
 *
 * Coin amounts come from the coin tables of the table family, one `NdM gp` slot per difficulty context. Gems and items become
 * rows of the party gear.
 */
import type { Action } from '@solo-rpg/shared/protocol'
import { parseCoinSlot } from '../../../packages/server/src/coins.ts'
import { FlextaleDataError } from '../../../packages/server/src/errors.ts'
import { gearFound } from '../../../packages/server/src/gear.ts'
import { judgmentRequest } from '../../../packages/server/src/judgment.ts'
import { PY_SPACE_CLASS, pyDict, pyGet, pyInt, pyRepr, pyStrip, truthy, type PyDict, type PyValue } from '../../../packages/server/src/python.ts'
import type { CommandHandler, Registry } from '../../../packages/server/src/registry.ts'
import { ValueError, type DiceSource } from '../../../packages/server/src/rng.ts'
import type { Event, State } from '../../../packages/server/src/state.ts'
import { currentOutcomes, head, pendingCombat } from './encounters.ts'
import { OUTCOMES } from './outcomes.ts'
import { CARD_RULES } from './rule-index.ts'
import { card, CONTEXTS, contextLetter, roll, tableFamily } from './tabledata.ts'

const ITEM_TABLES: [string, (c: string) => string][] = [
  ['potion', (c) => `potion-${c}`], ['mundane', (c) => `mundane-items-${c}`],
  ['armor', (c) => `armor-${c}`], ['weapon', (c) => `weapon-${c}`],
]
const LEVELS = ['low', 'medium', 'high']
const MAX_DEPTH = 2
const MAX_REROLLS = 10
const GEM_COUNT = new RegExp(`(\\p{Nd}+)d(\\p{Nd}+)${PY_SPACE_CLASS}*x`, 'u')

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
      gain = draw({ dataDir, letter: contextLetter(state, ctx), family: tableFamily(ctx.settings), dice: ctx.dice, events, notes }, 0)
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

/** Roll the treasure table until a result gives something, and return what it gives. */
function draw(d: Draw, depth: number): Gain {
  for (let attempt = 0; attempt < MAX_REROLLS; attempt++) {
    const rolled = roll(d.dataDir, `treasure-${d.letter}`, d.dice)
    const low = pyStrip(rolled.result).toLowerCase()
    d.events.push(card(TREASURE, rolled, 'Treasure', outcomeOf(low)))
    const gain = empty()
    gain.first = rolled.roll
    if (low.startsWith('contact poison')) {
      d.notes.push('The treasure carries a contact poison.')
      continue
    }
    if (low.startsWith('no treasure')) return gain
    if (low.startsWith('additional treasure') || low.startsWith('favorable treasure')) {
      if (depth >= MAX_DEPTH) continue
      const first = draw(d, depth + 1)
      const second = draw(d, depth + 1)
      if (low.startsWith('additional')) {
        merge(gain, first)
        merge(gain, second)
      } else {
        gain.choices.push([first, second])
      }
      return gain
    }
    resolve(low, rolled.result, d, gain)
    return gain
  }
  throw new FlextaleDataError(`table treasure-${d.letter} kept asking for a reroll`)
}

/** The outcome of a roll on the main treasure table, from the same prefixes that `draw` and `resolve` read. */
function outcomeOf(low: string): string {
  const named: [string, string][] = [
    ['contact poison', 'poison'], ['no treasure', 'nothing'], ['additional treasure', 'more'], ['favorable treasure', 'favorable'],
  ]
  for (const [prefix, outcome] of named) if (low.startsWith(prefix)) return outcome
  for (const level of LEVELS) {
    if (low.startsWith(`${level} coin`)) return 'coins'
    if (low.startsWith(`${level} gem`)) return 'gems'
  }
  return 'item'
}

function resolve(low: string, text: string, d: Draw, gain: Gain): void {
  for (const level of LEVELS) {
    if (low.startsWith(`${level} coin`)) {
      const rolled = roll(d.dataDir, `treasure-${level}-coin-${d.letter}-${d.family}`, d.dice)
      d.events.push(card(TREASURE, rolled, 'Coins', 'coins'))
      gain.gp += coins(rolled.result, contextIndex(d.letter), d.dice, rolled.table)
      return
    }
    if (low.startsWith(`${level} gem`)) {
      const rolled = roll(d.dataDir, `treasure-${level}-gem-${d.letter}-${d.family}`, d.dice)
      d.events.push(card(TREASURE, rolled, 'Gems', 'gems'))
      const name = pyStrip(rolled.result.split(':')[0]!) || 'Gem'
      gain.gems[name] = gemCount(rolled.result, d.dice)
      return
    }
  }
  for (const [prefix, table] of ITEM_TABLES) {
    if (low.startsWith(prefix)) {
      const rolled = roll(d.dataDir, table(d.letter), d.dice)
      d.events.push(card(TREASURE, rolled, 'Item', 'item'))
      gain.items[itemName(rolled.result)] = 1
      return
    }
  }
  gain.items[itemName(text)] = 1
}

/** Python's `CONTEXTS.index(letter.upper())`, which raises `ValueError` for a letter that is no context. */
function contextIndex(letter: string): number {
  const upper = letter.toUpperCase()
  const index = CONTEXTS.indexOf(upper)
  if (index < 0) throw new ValueError(`${pyRepr(upper)} is not in list`)
  return index
}

function itemName(text: string): string {
  return head(pyStrip(pyStrip(text).split(/[:(]/u)[0]!), 60) || 'Item'
}

function coins(result: string, index: number, dice: DiceSource, table: string): number {
  const slot = parseCoinSlot(result, index)
  if (slot === null) throw new FlextaleDataError(`cannot read the coin amount for this difficulty context in table ${table}`)
  const [count, sides, factor] = slot
  let total = 0
  for (let i = 0; i < count; i++) total += dice.roll(1, sides)
  return total * factor
}

function gemCount(result: string, dice: DiceSource): number {
  const match = GEM_COUNT.exec(result)
  if (match === null) return 1
  let total = 0
  for (let i = 0; i < pyInt(match[1]!)!; i++) total += dice.roll(1, pyInt(match[2]!)!)
  return total
}
