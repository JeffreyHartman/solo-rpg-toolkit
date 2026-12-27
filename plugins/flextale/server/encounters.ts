/**
 * FlexTale encounters, ported from `plugins/flextale/encounters.py`: what a new area holds, the DC for its traps and
 * obstacles, and backtracking.
 *
 * State lives in `state.flextale.encounter`: `rolls` holds one `{map, area, table, source, outcomes}` for the area that
 * rolled last and for each other area with something left. The roll of the party's area decides which trap check and
 * which treasure the party gets. A new roll in an area adds to what is left there. Each outcome is
 * `{kind, roll, result, status, detail, dc, edge}`. `kind` is none, trap, obstacle, secret, combat or treasure. `status`
 * is "noted" (nothing to resolve), "open" (a trap or obstacle waiting for a check), "resolved", "failed", or "pending"
 * (monsters that are neither beaten nor gone, or treasure to collect). `visited` lists, by map id, the areas the party
 * has left or entered, and `backtracks` counts moves into them.
 *
 * The ruleset answers the `encounter` of a combat outcome. Its `encounter_ended` event names the map, the
 * area and the outcome index of the outcome that is then resolved.
 */
import { FlextaleDataError } from '../../../packages/server/src/errors.ts'
import { activeMapId, area, hasMap, partyArea, pluginData, tokensIn } from '../../../packages/server/src/mapstate.ts'
import { visibleOutcomes, type Outcome as ShownOutcome } from '../../../packages/server/src/playerview.ts'
import { PY_SPACE_CLASS, pyDict, pyGet, pyInt, pyOr, pyStr, pyStrip, truthy, type PyDict, type PyValue } from '../../../packages/server/src/python.ts'
import type { EngineEvent, EngineEventFields } from '../../../packages/server/src/events.ts'
import type { CommandContext, StateNote, Trigger } from '../../../packages/server/src/registry.ts'
import type { DiceSource } from '../../../packages/server/src/rng.ts'
import { wake, type Event, type State } from '../../../packages/server/src/state.ts'
import type { TableRoll } from '../../../packages/server/src/tables.ts'
import { REROLL } from './layout.ts'
import { card, contextLetter, DEFAULT_FAMILY, resultAt, roll, rowName, tableFamily } from './tabledata.ts'

/** The cause of the `encounter` event of a combat outcome, by the source of the encounter roll. */
const CAUSES: Readonly<Record<string, EngineEventFields['encounter']['cause']>> = {
  'new area': 'area', backtracking: 'backtrack', rest: 'rest',
}

/**
 * FlexTale re-rolls a random encounter on every fourth move into an area the party already knows. An area that holds
 * monsters rolls none.
 */
export const BACKTRACK_INTERVAL = 4

const DETAIL_TABLES: Record<string, (c: string, family: string) => string> = {
  trap: (c, family) => `trap-${c}-${family}`,
  obstacle: (c) => `obstacle-${c}`,
  secret: (c) => `secret-door-${c}`,
  combat: (c) => `combat-encounter-${c}`,
}
const KIND_PREFIXES = ['trap', 'obstacle', 'secret', 'combat']
const MAX_REROLLS = 10
/**
 * Outcome kinds that the player does not see when they are rolled. `none` is one, so that an area with nothing looks
 * like one with an unfound trap or secret.
 */
const HIDDEN_KINDS = ['none', 'trap', 'secret']
const DC_MODIFIER = new RegExp(`([+-])${PY_SPACE_CLASS}*(\\p{Nd}+)${PY_SPACE_CLASS}+on roll`, 'u')

export interface Detail {
  table: string
  roll: number
  result: string
}

export interface Dc extends Detail {
  modifier: number
  edge: number
}

export interface Outcome extends ShownOutcome {
  roll: number
  result: string
  detail: Detail | null
  dc: Dc | null
  edge: number
  kind: string
  status: string
  hidden?: boolean
  via?: Detail
  /** The id of each member who was asked for a check against an open trap or obstacle. */
  checkers?: string[]
}

/** The latest encounter roll of one area, after what is left of its earlier rolls. */
export interface AreaRoll {
  map: string
  area: string
  table: string
  source: string
  outcomes: Outcome[]
}

export interface Encounter {
  /** A campaign saved before it holds only its latest roll, in `current`, until the next one. */
  rolls?: AreaRoll[]
  current?: (Omit<AreaRoll, 'map'> & { map?: string }) | null
  visited: PyDict<string[]>
  backtracks: number
}

/** The context of one encounter roll: the data folder, the table letter, the table family and the dice. */
interface Rolling {
  dataDir: string
  letter: string
  family: string
  dice: DiceSource
  events: Event[]
}

export function initialEncounter(_state: State): Encounter {
  return { rolls: [], visited: pyDict(), backtracks: 0 }
}

export function areaTable(kind: unknown, c: string): string {
  if (kind === 'chamber') return `chamber-encounter-${c}`
  if (kind === 'dead-end') return `dead-end-encounter-${c}`
  return `hallway-encounter-${c}`
}

/** The encounter state, or null when the campaign has none. */
export function encounterOf(state: State): Encounter | null {
  const data = pyGet(state, 'flextale', null) as Record<string, PyValue> | null
  return data === null ? null : ((pyGet(data, 'encounter', null) as Encounter | null) ?? null)
}

/**
 * The player view of `state.flextale`, which holds no encounter data: the end of an encounter out of the party's sight
 * changes a roll.
 */
export function playerView(data: unknown): void {
  delete (data as { encounter?: Encounter }).encounter
}

/** The Referee view of `state.flextale`: of the rolls, only the one of the party's area. */
export function refereeView(data: unknown, state: State): void {
  const { encounter } = data as { encounter: Encounter }
  const here = currentRoll(state)
  encounter.rolls = here ? [here] : []
  delete encounter.current
}

/** The `State.md` section of the party's area: each outcome of its roll that the player may see, with its status. */
export function stateNoteSection(state: State): StateNote | null {
  const lines = visibleOutcomes(currentOutcomes(state)).map((o) => {
    const detail = pyOr(o.detail as PyValue, {}) as Partial<Detail>
    const result = pyOr(Object.hasOwn(detail, 'result') ? detail.result! : null, o.result)
    return `${pyStr(o.kind)} (${pyStr(o.status)}): ${rowName(pyStr(result))}`
  })
  if (!lines.length) return null
  return { heading: 'Encounter', body: lines.map((line) => `- ${line}`).join('\n') }
}

function rollsOf(state: State): AreaRoll[] {
  const encounter = encounterOf(state)
  if (encounter?.rolls) return encounter.rolls
  return encounter?.current ? [{ map: activeMapId(state)!, ...encounter.current }] : []
}

function rollIn(rolls: AreaRoll[], mapId: string, areaId: string): AreaRoll | undefined {
  return rolls.find((r) => r.map === mapId && r.area === areaId)
}

function currentRoll(state: State): AreaRoll | undefined {
  return hasMap(state) ? rollIn(rollsOf(state), activeMapId(state)!, partyArea(state)) : undefined
}

/** The outcomes of the roll of the party's area, or none. */
export function currentOutcomes(state: State): Outcome[] {
  return currentRoll(state)?.outcomes ?? []
}

/** The open trap or obstacle, in any area, that asked member `memberId` for a check, or undefined. */
export function checkedOutcome(state: State, memberId: string): Outcome | undefined {
  return rollsOf(state).flatMap((r) => r.outcomes).find((o) => o.checkers?.includes(memberId))
}

/** The first combat outcome of the party's area whose monsters are neither beaten nor gone, or null. */
export function pendingCombat(state: State): Outcome | null {
  return currentOutcomes(state).find(isPendingCombat) ?? null
}

/** The combat outcome that brought an encounter is resolved when the encounter ends. */
export const encounterEndTrigger: Trigger<EngineEvent<'encounter_ended'>> = (state, event) => {
  if (event.outcome === undefined) return []
  const brought = rollIn(rollsOf(state), event.map, event.area)?.outcomes[event.outcome]
  if (brought?.kind === 'combat') brought.status = 'resolved'
  return []
}

function holdsMonsters(state: State, areaId: string): boolean {
  return tokensIn(state, areaId).some((token) => token.kind === 'monster')
}

/** The FlexTale kind of `areaId` on the active map, or null for an area that FlexTale did not make. */
export function areaKind(state: State, areaId: string): unknown {
  const kinds = pyGet(pluginData(state, 'flextale'), 'kinds', {}) as Record<string, unknown>
  return pyGet(kinds, areaId, null)
}

/** Roll the encounter of an area on the first entry. An area that FlexTale did not make rolls the hallway table. */
export function revealTrigger(dataDir: string): Trigger {
  return (state, event, ctx) => rollEncounter(state, event.area as string, dataDir, ctx, 'new area')
}

export function backtrackTrigger(dataDir: string): Trigger {
  return (state, event, ctx) => {
    const enc = encounterOf(state)!
    const visited = enc.visited
    const leftMap = pyGet(event, 'from_map', event.map) as string
    if (!Object.hasOwn(visited, leftMap)) visited[leftMap] = []
    const left = visited[leftMap]!
    if (!left.includes(event.from as string)) left.push(event.from as string)
    const mapId = event.map as string
    if (!Object.hasOwn(visited, mapId)) visited[mapId] = []
    const entered = visited[mapId]!
    if (!entered.includes(event.to as string)) {
      entered.push(event.to as string)
      return []
    }
    enc.backtracks += 1
    if (enc.backtracks % BACKTRACK_INTERVAL || holdsMonsters(state, event.to as string)) return []
    return rollEncounter(state, event.to as string, dataDir, ctx, 'backtracking')
  }
}

/** The QuickStart rest rule: a pass of time that the party rests through rolls the encounter table of the area the party is in. */
export function restTrigger(dataDir: string): Trigger {
  return (state, event, ctx) => {
    if (!truthy(event.rested as PyValue) || holdsMonsters(state, partyArea(state))) return []
    return rollEncounter(state, partyArea(state), dataDir, ctx, 'rest')
  }
}

const isPendingCombat = (o: Outcome) => o.kind === 'combat' && o.status === 'pending'

/** Whether play can still use `outcome`: it waits for a check, for its monsters or to be collected, or it is a secret. */
const isLeft = (o: Outcome) => o.status === 'open' || o.status === 'pending' || o.kind === 'secret'

/**
 * Store `roll` after what is left of the earlier outcomes of its area, and return the count of those. The roll of
 * another area goes when nothing in it is left. An encounter record names its outcome by index, so no earlier outcome
 * goes while monsters are pending in the area.
 */
function keepRoll(state: State, roll: AreaRoll): number {
  const rolls = rollsOf(state)
  const before = rollIn(rolls, roll.map, roll.area)
  const outcomes = before?.outcomes ?? []
  const earlier = outcomes.some(isPendingCombat) ? outcomes : outcomes.filter(isLeft)
  const encounter = encounterOf(state)!
  encounter.rolls = [
    ...rolls.filter((r) => r !== before && r.outcomes.some(isLeft)), { ...roll, outcomes: [...earlier, ...roll.outcomes] },
  ]
  delete encounter.current
  return earlier.length
}

/** Roll the encounter table of the area's kind, store the outcomes, and return the events. */
export function rollEncounter(state: State, areaId: string, dataDir: string, ctx: CommandContext, source: string): Event[] {
  const letter = contextLetter(state, ctx)
  const here = area(state, areaId)!
  const kind = areaKind(state, areaId)
  const table = areaTable(truthy(kind as PyValue) ? kind : 'hall', letter)
  const rolling: Rolling = { dataDir, letter, family: tableFamily(ctx.settings), dice: ctx.dice, events: [] }
  const outcomes: Outcome[] = []
  for (const [drawn, rolled] of draw(rolling, table)) outcomes.push(...outcomesOf(drawn, rolled, rolling))
  const kinds = visibleOutcomes(outcomes).map((o) => o.kind)
  const found = kinds.join(', ')
  const map = activeMapId(state)!
  const events = rolling.events.map((event) => (event.hidden || !found ? { ...event, hidden: true, rolled_in: { map, area: areaId } } : event))
  const earlier = keepRoll(state, { map, area: areaId, table: `quickstart/${table}`, source, outcomes })
  const name = here.name
  // The line of the monsters comes from the `encounter` event or from its answer.
  const told = found ? kinds.filter((shown) => shown !== 'combat').join(', ') : 'nothing obvious'
  events.push({ type: 'flextale.encounter', area: areaId, source, outcomes, ...(told ? { text: `Encounter in ${name} (${source}): ${told}.` } : {}) })
  outcomes.forEach((outcome, index) => {
    if (outcome.kind !== 'combat') return
    const monsters = rowName(outcome.detail!.result)
    events.push({
      type: 'encounter', cause: CAUSES[source], area: areaId, outcome: earlier + index, monsters, text: `Monsters in ${name}: ${monsters}.`,
    })
  })
  if (found) events.push(wake(`the encounter roll in ${name} (${source}) finds: ${found}`))
  return events
}

/** The first `n` code points of `text`, as Python's `text[:n]`. */
function head(text: string, n: number): string {
  return [...text].slice(0, n).join('')
}

export function classify(text: string): string {
  const low = pyStrip(text).toLowerCase()
  if (low.startsWith('no encounter')) return 'none'
  if (low.startsWith('combat and treasure')) return 'combat+treasure'
  if (low.startsWith('roll twice')) return 'twice'
  const kind = KIND_PREFIXES.find((prefix) => low.startsWith(prefix))
  if (kind !== undefined) return kind
  throw new FlextaleDataError(`cannot tell what the encounter result '${head(text, 40)}' means`)
}

/** Yields `[kind, rolled]` for one table roll; a Roll Twice result yields two plain rolls instead. */
function* draw(rolling: Rolling, table: string): Generator<[string, TableRoll]> {
  const rolled = roll(rolling.dataDir, table, rolling.dice)
  const kind = classify(rolled.result)
  rolling.events.push(cardFor(kind, card('flextale.encounter', rolled, 'Encounter', kind)))
  if (kind !== 'twice') {
    yield [kind, rolled]
    return
  }
  for (let n = 0; n < 2; n++) {
    let kept = false
    for (let attempt = 0; attempt < MAX_REROLLS; attempt++) {
      const again = roll(rolling.dataDir, table, rolling.dice)
      const againKind = classify(again.result)
      rolling.events.push(cardFor(againKind, card('flextale.encounter', again, 'Encounter', againKind)))
      if (againKind !== 'twice') {
        yield [againKind, again]
        kept = true
        break
      }
    }
    if (!kept) throw new FlextaleDataError(`table ${table} kept rolling Roll Twice`)
  }
}

function outcomesOf(kind: string, rolled: TableRoll, rolling: Rolling): Outcome[] {
  const base = { roll: rolled.roll, result: rolled.result, detail: null, dc: null, edge: 0 }
  if (kind === 'none') return [{ ...base, kind: 'none', status: 'noted', hidden: true }]
  if (kind === 'combat+treasure') {
    const combat = detailed('combat', base, rolling)
    return [combat, { ...base, kind: 'treasure', status: 'pending' }]
  }
  return [detailed(kind, base, rolling)]
}

/** Flag a card of one of `HIDDEN_KINDS` so the browser does not show it. */
function cardFor(kind: string, event: Event): Event {
  return HIDDEN_KINDS.includes(kind) ? { ...event, hidden: true } : event
}

type Base = Pick<Outcome, 'roll' | 'result' | 'detail' | 'dc' | 'edge'>

function detailed(kind: string, base: Base, rolling: Rolling): Outcome {
  const firstCard = rolling.events.length
  const outcome = detailOutcome(kind, base, rolling)
  if (HIDDEN_KINDS.includes(outcome.kind)) {
    outcome.hidden = true
    const events = rolling.events
    for (let i = firstCard; i < events.length; i++) events[i] = { ...events[i]!, hidden: true }
  }
  return outcome
}

function detailOutcome(kind: string, base: Base, rolling: Rolling): Outcome {
  let edge = 0
  let rolled: TableRoll | null = null
  let table = ''
  for (let attempt = 0; attempt < MAX_REROLLS; attempt++) {
    table = DETAIL_TABLES[kind]!(rolling.letter, rolling.family)
    const tried = roll(rolling.dataDir, table, rolling.dice)
    const text = tried.result
    const monsters = kind === 'trap' && text.toLowerCase().startsWith('monster')
    const reroll = REROLL.test(text)
    const outcomeId = monsters ? 'combat' : reroll ? 'reroll' : kind
    rolling.events.push(card('flextale.encounter_detail', tried, kind[0]!.toUpperCase() + kind.slice(1).toLowerCase(), outcomeId))
    if (monsters) {
      const via = detail(tried)
      const outcome = detailed('combat', base, rolling)
      outcome.via = via
      return outcome
    }
    if (reroll) {
      edge += edgeOf(text)
      continue
    }
    rolled = tried
    break
  }
  if (rolled === null) throw new FlextaleDataError(`table ${table} kept asking for a reroll`)
  const outcome = { ...base, kind, detail: detail(rolled), edge } as Outcome
  if (kind === 'trap' || kind === 'obstacle') {
    outcome.status = 'open'
    outcome.dc = rollDc(rolling)
    outcome.edge = Math.max(-1, Math.min(1, edge + outcome.dc.edge))
  } else if (kind === 'combat') {
    outcome.status = 'pending'
  } else {
    outcome.status = 'noted'
  }
  return outcome
}

function detail(rolled: TableRoll): Detail {
  return { table: rolled.table, roll: rolled.roll, result: rolled.result }
}

function edgeOf(text: string): number {
  const low = text.toLowerCase()
  if (low.includes('disadvantage')) return -1
  return low.includes('advantage') ? 1 : 0
}

/** Roll the DC table for a trap or obstacle: a modifier added to the d20, plus an advantage edge. */
function rollDc(rolling: Rolling): Dc {
  const table = `difficulty-class-${rolling.letter}-${rolling.family}`
  let edge = 0
  for (let attempt = 0; attempt < MAX_REROLLS; attempt++) {
    const rolled = roll(rolling.dataDir, table, rolling.dice)
    const text = pyStrip(rolled.result)
    const low = text.toLowerCase()
    if (low.startsWith('susceptible') || low.startsWith('resistant')) {
      const susceptible = low.startsWith('susceptible')
      rolling.events.push(card('flextale.difficulty_class', rolled, 'DC', susceptible ? 'susceptible' : 'resistant'))
      edge += susceptible ? -1 : 1
      continue
    }
    // Every family's DC table has its rows on the same rolls, and only the osr rows give the modifier.
    const osr = `difficulty-class-${rolling.letter}-${DEFAULT_FAMILY}`
    const graded = rolling.family === DEFAULT_FAMILY ? text : pyStrip(resultAt(rolling.dataDir, osr, rolled.roll))
    const match = DC_MODIFIER.exec(graded)
    let modifier: number
    if (match) modifier = pyInt(match[2]!)! * (match[1] === '+' ? 1 : -1) + 0
    else if (graded.toLowerCase().startsWith('normal')) modifier = 0
    else throw new FlextaleDataError(`cannot read the DC result '${head(graded, 40)}' of table quickstart/${osr}`)
    rolling.events.push(card('flextale.difficulty_class', rolled, 'DC', match ? 'modified' : 'normal'))
    return { table: rolled.table, roll: rolled.roll, result: head(text, 60), modifier, edge }
  }
  throw new FlextaleDataError(`table ${table} kept asking for a reroll`)
}
