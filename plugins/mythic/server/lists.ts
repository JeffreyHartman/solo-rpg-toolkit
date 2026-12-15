/**
 * The Mythic Adventure Lists: the threads list and the characters list in `state.mythic`, the player commands that
 * edit them, and the procedures `mythic.draw_thread` and `mythic.draw_character` that pick a random line.
 *
 * Each list holds 25 lines in 5 sections of 5 (Mythic GME 2e, pp. 44-45). An entry fills 1 to 3 consecutive lines, in
 * list order, so an entry on 3 lines is drawn three times as often as one on 1 line.
 */
import { IllegalActionError } from '../../../packages/server/src/errors.ts'
import { isWholeNumber, pyRepr } from '../../../packages/server/src/python.ts'
import type { CommandContext, CommandHandler, CommandTool } from '../../../packages/server/src/registry.ts'
import type { Event, State } from '../../../packages/server/src/state.ts'
import { MYTHIC } from './chaos.ts'

export const THREADS = 'threads'
export const CHARACTERS = 'characters'
export type ListName = typeof THREADS | typeof CHARACTERS

export const ADD_ENTRY = 'mythic.add_entry'
export const EDIT_ENTRY = 'mythic.edit_entry'
export const REMOVE_ENTRY = 'mythic.remove_entry'
export const DRAW_THREAD = 'mythic.draw_thread'
export const DRAW_CHARACTER = 'mythic.draw_character'
/** The plugin event of every list edit. */
export const LIST_CHANGED = 'mythic.list_changed'
export const DRAW_OUTCOMES = [{ id: 'drawn', label: 'Drawn', tone: 'mixed' }]

export const MAX_LINES = 25
export const MAX_ENTRY_LINES = 3
const SECTION_LINES = 5

/** One entry of a list. `record` is the wiki link target of a record, as `[[target]]` names it, or null. */
export interface ListEntry {
  /** `e1`, `e2` and so on, shared by both lists and never reused. */
  id: string
  text: string
  lines: number
  record: string | null
}

/** The list keys of `state.mythic`. */
export interface ListData {
  threads: ListEntry[]
  characters: ListEntry[]
  /** The number of the next entry id. */
  next_entry: number
}

export function startLists(): ListData {
  return { threads: [], characters: [], next_entry: 1 }
}

const NOUNS: Record<ListName, string> = { threads: 'Thread', characters: 'Character' }

/** The list keys of `state.mythic`, which a campaign saved before the lists existed lacks until this fills them in. */
export function listData(state: State): ListData {
  const data = state[MYTHIC] as Partial<ListData>
  data.threads ??= []
  data.characters ??= []
  data.next_entry ??= 1
  return data as ListData
}

function listName(value: unknown): ListName {
  if (value === THREADS || value === CHARACTERS) return value
  throw new IllegalActionError(`list must be '${THREADS}' or '${CHARACTERS}', got ${pyRepr(value)}`)
}

function entryText(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) throw new IllegalActionError(`an entry needs text, got ${pyRepr(value)}`)
  return text
}

function entryLines(value: unknown): number {
  if (!isWholeNumber(value) || value < 1 || value > MAX_ENTRY_LINES) {
    throw new IllegalActionError(`an entry fills a whole number of lines from 1 to ${MAX_ENTRY_LINES}, got ${pyRepr(value)}`)
  }
  return value
}

function entryRecord(value: unknown): string | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string') throw new IllegalActionError(`record must be a record link target or null, got ${pyRepr(value)}`)
  return value.trim() || null
}

function usedLines(entries: ListEntry[]): number {
  return entries.reduce((sum, entry) => sum + entry.lines, 0)
}

function checkRoom(name: ListName, entries: ListEntry[]): void {
  const used = usedLines(entries)
  if (used > MAX_LINES) throw new IllegalActionError(`the ${name} list holds ${MAX_LINES} lines, and this would fill ${used}`)
}

function findEntry(name: ListName, entries: ListEntry[], id: unknown): ListEntry {
  const entry = entries.find((e) => e.id === id)
  if (entry === undefined) throw new IllegalActionError(`the ${name} list has no entry ${pyRepr(id)}`)
  return entry
}

function changed(name: ListName, action: string, entry: ListEntry, withLines = true): Event {
  const lines = withLines ? ` (${entry.lines} ${entry.lines === 1 ? 'line' : 'lines'})` : ''
  return { type: LIST_CHANGED, list: name, action, entry: entry.id, text: `${NOUNS[name]} ${action}: ${entry.text}${lines}.` }
}

/** `{type: "mythic.add_entry", list, text, lines?, record?}`: add an entry at the end of a list, on 1 line by default. */
export const addEntry: CommandHandler = (state, command) => {
  const name = listName(command.list)
  const data = listData(state)
  const entry: ListEntry = {
    id: `e${data.next_entry}`, text: entryText(command.text), lines: entryLines(command.lines ?? 1), record: entryRecord(command.record),
  }
  checkRoom(name, [...data[name], entry])
  data[name].push(entry)
  data.next_entry += 1
  return [changed(name, 'added', entry)]
}

/** `{type: "mythic.edit_entry", list, id, text?, lines?, record?}`: change the given fields; a null record unlinks it. */
export const editEntry: CommandHandler = (state, command) => {
  const name = listName(command.list)
  const entries = listData(state)[name]
  const old = findEntry(name, entries, command.id)
  const entry: ListEntry = {
    ...old,
    ...(command.text !== undefined && { text: entryText(command.text) }),
    ...(command.lines !== undefined && { lines: entryLines(command.lines) }),
    ...(command.record !== undefined && { record: entryRecord(command.record) }),
  }
  checkRoom(name, entries.map((e) => (e === old ? entry : e)))
  Object.assign(old, entry)
  return [changed(name, 'edited', old)]
}

/** `{type: "mythic.remove_entry", list, id}`: take an entry off a list; the entries below it move up. */
export const removeEntry: CommandHandler = (state, command) => {
  const name = listName(command.list)
  const entries = listData(state)[name]
  const entry = findEntry(name, entries, command.id)
  entries.splice(entries.indexOf(entry), 1)
  return [changed(name, 'removed', entry, false)]
}

/** The die that picks a section when `sections` sections hold entries, by the book: none for 1, then d4, d6, d8, d10. */
function sectionDie(sections: number): number | null {
  return sections === 1 ? null : sections * 2
}

/** One roll of the book's two dice, as a line number from 1 to 25, with the rolls it took. */
function rollLine(sections: number, ctx: CommandContext): { line: number; rolls: number[] } {
  const die = sectionDie(sections)
  const rolls = die === null ? [] : [ctx.dice.roll(1, die)]
  rolls.push(ctx.dice.roll(1, 10))
  const section = die === null ? 1 : Math.ceil(rolls[0]! / 2)
  return { line: (section - 1) * SECTION_LINES + Math.ceil(rolls.at(-1)! / 2), rolls }
}

/** The entry on line `line`, counting each entry's lines in list order, or null for an empty line. */
function entryOnLine(entries: ListEntry[], line: number): ListEntry | null {
  let last = 0
  for (const entry of entries) {
    last += entry.lines
    if (line <= last) return entry
  }
  return null
}

/**
 * The handler of a draw procedure on list `name`. A roll on an empty line rolls again, as the book's "Choose to roll
 * again" says, so every rolled die is on the card.
 */
export function drawEntry(name: ListName, procedure: string, rule: string): CommandHandler {
  return (state, _command, ctx) => {
    const entries = listData(state)[name]
    const used = usedLines(entries)
    if (used === 0) throw new IllegalActionError(`the ${name} list is empty, so there is nothing to draw`)
    const sections = Math.ceil(used / SECTION_LINES)
    const rolls: number[] = []
    let entry: ListEntry | null = null
    let line = 0
    while (entry === null) {
      const rolled = rollLine(sections, ctx)
      rolls.push(...rolled.rolls)
      line = rolled.line
      entry = entryOnLine(entries, line)
    }
    const die = sectionDie(sections)
    return [{
      type: 'mechanics', procedure, outcome: 'drawn', dice: die === null ? 'd10' : `d${die} + d10`, rolls, total: line, rule,
      list: name, entry: entry.id, entry_text: entry.text, record: entry.record,
      detail: die === null ? `d10 for the line of section 1` : `d${die} for the section, of ${sections} in use, then d10 for the line`,
      text: `${NOUNS[name]} drawn: ${entry.text} (line ${line} of ${used}).`,
    }]
  }
}

/** The Referee tool of a draw procedure on list `name`. */
export function drawTool(name: ListName): CommandTool {
  return {
    description: `Draw a random entry from the Mythic ${name} list, as a random event that names a ${NOUNS[name].toLowerCase()} `
      + 'asks. An entry on more lines is drawn more often. Returns a card with the entry and its record link, if any.',
    inputs: { type: 'object', properties: { reason: { type: 'string', description: 'Why you draw; a proposal shows it to the player' } } },
    label: `Drawing from the ${name} list`,
  }
}
