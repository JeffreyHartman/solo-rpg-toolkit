/**
 * The Referee adapter interface and the parts every adapter shares, ported from `referee/base.py`, with the turn
 * inputs of the session flow: End session, the recap and the opening turn.
 */
import { duration } from '@solo-rpg/shared/duration'
import type { EngineState } from '@solo-rpg/shared/protocol'
import type { CampaignPaths } from '../campaign.ts'
import { relative, sep } from 'node:path'
import { loads, pad3, pyDumps, pyLen, pyReadTextStrict, pySplitlines, pyStr, type PyValue } from '../python.ts'
import { activeMap, area, hasMap, partyArea } from '../mapstate.ts'
import type { GameMap, State } from '../state.ts'
import type { TimeUnit } from '../time.ts'
import { sessionNote } from '../vault.ts'
import type { RefereeEvent } from './events.ts'

export const HIDDEN_PART = '(The player does not see this part.)'

export type ContextKind = 'system' | 'opening' | 'state' | 'digest' | 'input' | 'tool'

/** One thing the Referee got in a turn, for the context drawer: `{label, chars, text, kind}`. */
export interface ContextPart {
  label: string
  chars: number
  text: string
  kind: ContextKind
}

export interface TurnInput {
  playerInput: string
  snapshot: State
  prompt: string
  conversation: number
  model: string
  effort: string
  digest: string | null
}

/**
 * What a turn is for. All that the Referee says in an out-of-character turn is an answer to the player. A write-up runs
 * in a new conversation of its own, and the next turn goes on with the session's conversation.
 */
export type TurnKind = 'play' | 'out-of-character' | 'recap' | 'write-up'

/** True for a turn that gets the player view of the state and no Referee folder (ADR 0021). */
export function getsPlayerView(kind: TurnKind): boolean {
  return kind === 'recap' || kind === 'write-up'
}

export interface Referee {
  turn(playerInput: string, digest?: string | null, kind?: TurnKind): AsyncIterable<RefereeEvent>
  close(): Promise<void>
  newSession(): Promise<void>
  setModel(model: string): Promise<void>
  setEffort(effort: string): Promise<void>
  compact(): Promise<void>
  contextUsage(): Promise<number | null>
  turnContext(): ContextPart[]
}

export function contextPart(label: string, text: string, kind: ContextKind = 'tool'): ContextPart {
  return { label, chars: pyLen(text), text, kind }
}

/**
 * The browser copy of `parts`: `{label, chars, text}`, where `chars` is what the Referee got. `shownState` makes the
 * browser copy of a state part, `Engine.playerState`.
 */
export function playerParts(
  parts: ContextPart[],
  playerInput: string,
  digest: string | null,
  shownState: (state: State) => EngineState,
): { label: string; chars: number; text: string }[] {
  const shown: { label: string; chars: number; text: string }[] = []
  for (const part of parts) {
    let text: string
    if (part.kind === 'system' || part.kind === 'opening') text = part.text
    else if (part.kind === 'state') text = pyDumps(shownState(loads(part.text) as unknown as State) as unknown as PyValue, 2)
    else if (part.kind === 'digest') text = digest || HIDDEN_PART
    else if (part.kind === 'input') text = playerInput
    else text = HIDDEN_PART
    shown.push({ label: part.label, chars: part.chars, text })
  }
  return shown
}

/** The parts of `turnPrompt`, plus the system prompt when the adapter has one. */
export function promptParts(
  playerInput: string,
  snapshot: State,
  opening: string | null,
  system: string | null = null,
  digest: string | null = null,
): ContextPart[] {
  const parts: ContextPart[] = system !== null ? [contextPart('System prompt', system, 'system')] : []
  if (opening) parts.push(contextPart('Session opening', opening, 'opening'))
  parts.push(contextPart('State snapshot', pyDumps(snapshot as unknown as PyValue), 'state'))
  if (digest) parts.push(contextPart('Digest', digest, 'digest'))
  parts.push(contextPart('Player input', playerInput, 'input'))
  return parts
}

/** The user message for one turn: the session opening, the state snapshot, the digest, then the player's input. */
export function turnPrompt(playerInput: string, snapshot: State, opening: string | null = null, digest: string | null = null): string {
  const head = opening ? `<session>\n${opening}\n</session>\n\n` : ''
  const changes = digest ? `<digest>\n${digest}\n</digest>\n\n` : ''
  return `${head}<state>\n${pyDumps(snapshot as unknown as PyValue)}\n</state>\n\n${changes}${playerInput}`
}

/** What the first turn of a conversation tells the Referee: it remembers nothing, so it reads the vault. */
export function sessionOpening(paths: CampaignPaths, session: number): string {
  const reads = ['`Home.md`', '`_Campaign.md`']
  let earlier: string | null = null
  for (let s = session - 1; s > 0; s--) {
    const note = sessionNote(paths, s)
    if (note !== null) {
      earlier = note
      break
    }
  }
  if (earlier !== null) reads.push(`\`${earlier}\``)
  else if (session > 1) reads.push('the raw logs in `Sessions/Raw/`')
  return (
    `Session ${session} starts. This is a new conversation: you remember nothing from earlier sessions. ` +
    `Before you narrate, learn the story from the vault: read ${reads.join(', ')}, and follow their links to the records you need.`
  )
}

/**
 * The turn input of the write-up of `session`: write the clean session note from the raw log, then update the records.
 * If sessions were played after it, the party of `state` has moved on, so the request does not name its place, and it
 * says to keep what those later sessions wrote in the records.
 */
export function endSessionRequest(paths: CampaignPaths, session: number, state: State): string {
  const playedOn = state.session > session + 1
  const place = playedOn ? null : partyPlace(state)
  const later = playedOn
    ? 'Sessions after it already updated the records: where a record says what a later session established, keep that. ' +
      `The party has moved on since: the raw log tells where session ${session} left it.\n`
    : ''
  const lines = pySplitlines(pyReadTextStrict(paths.rawLog(session))).length
  return (
    `The player ended session ${session}. ${place === null ? '' : `The party stands in ${place}. `}` +
    'Do not narrate. Do this, then reply with one line that names the note:\n' +
    `1. Read the raw log \`${raw(paths, session)}\` to its end. It has ${lines} lines, and the last ones tell where the session stopped.\n` +
    `2. Write the clean session note \`Sessions/Session ${pad3(session)} - <Title>.md\`, with a short title of your choice, ` +
    `frontmatter \`type: session\` and \`session: ${session}\`, a summary of what happened in play order, ` +
    'and [[wikilinks]] to the records it mentions. Add its line to `Sessions/_index.md`.\n' +
    '3. Update the records in `NPCs/` and `Locations/` that the session touched (status, location, what changed), ' +
    'and write records that are missing, with a line in each folder index.\n' +
    later +
    'Follow `Conventions.md`.'
  )
}

/**
 * The turn input of the recap at the start of the session of `state`: retell the previous session from its note, or from
 * its raw log. The recap also reads the raw log of each earlier session in `owed`, whose write-up has not run.
 */
export function recapRequest(paths: CampaignPaths, state: State, owed: readonly number[]): string {
  const session = state.session
  const place = partyPlace(state)
  const previous = session - 1
  const note = sessionNote(paths, previous)
  let source = note !== null
    ? `the session note \`${note}\` and the records that it links`
    : `the raw log \`${raw(paths, previous)}\`, since session ${previous} has no session note`
  const older = owed.filter((s) => s < previous)
  if (older.length) {
    const logs = older.map((s) => `\`${raw(paths, s)}\``).join(', ')
    const names = older.join(', ')
    source += older.length === 1
      ? `. Session ${names} has no session note yet, so read its raw log too: ${logs}`
      : `. Sessions ${names} have no session note yet, so read their raw logs too: ${logs}`
  }
  return (
    `The player starts session ${session}. Before play, give a recap of the story so far in 3 to 6 sentences. ` +
    `Read ${source}. The recap is not play: do not call engine tools, do not move the story on, and end with ` +
    `where the party stands now${place === null ? '' : `: ${place}`}.`
  )
}

/** A row of `Engine.makeProcedures`: a generator's make procedure and its parameters. */
interface MakeProcedureRow {
  plugin: string
  procedure: string
  params: { name: string; label: string }[]
}

const FEW_HOURS = 3 * 3600

/** A link time of about three hours as `make_map` takes it, in the longest of `units` that fits, with its length for the reader. */
function exampleLinkTime(units: readonly TimeUnit[]): string {
  const longestFirst = [...units].sort((a, b) => b.seconds - a.seconds)
  const unit = longestFirst.find((u) => u.seconds <= FEW_HOURS) ?? longestFirst.at(-1)!
  const amount = Math.max(1, Math.round(FEW_HOURS / unit.seconds))
  return `\`{amount: ${amount}, unit: "${unit.key}"}\` is ${duration(amount * unit.seconds)}`
}

/**
 * The turn input of the opening turn of a campaign, which makes the first maps and places the party. `makeProcedures`
 * are the rows of `Engine.makeProcedures`. `maps` are the maps that exist already, by id, which a failed opening turn
 * left, so the Referee goes on from them and does not make them again. `units` are the time units of the ruleset: with
 * none, the request asks for no link time.
 */
export function openingRequest(
  makeProcedures: readonly Record<string, unknown>[], maps: Readonly<Record<string, GameMap>>, units: readonly TimeUnit[],
): string {
  const rows = makeProcedures as unknown as MakeProcedureRow[]
  let first: string
  if (rows.length) {
    const named = rows.map((row) => `\`${row.plugin}/${row.procedure}\``).join(', ')
    const which = rows.length > 1 ? 'one of the make procedures' : 'the make procedure'
    first = `Make the first dungeon map with \`make_map\`, source \`generator\`, with ${which} ${named}`
    const params = rows
      .filter((row) => row.params.length)
      .map((row) => `\`${row.plugin}/${row.procedure}\` takes ` + row.params.map((p) => `\`${p.name}\` (${p.label})`).join(', '))
      .join('; ')
    if (params) first += `. ${params}. Set a parameter that gives the map a way further down to \`true\`, so that the campaign can go deeper`
    first += '. Use the map id `level-1`.'
  } else {
    first =
      'This campaign has no generator, so make the first dungeon map by hand with `make_map`, source `referee`, ' +
      'with the map id `level-1`.'
  }
  let existing = ''
  const entries = Object.entries(maps)
  if (entries.length) {
    const list = entries.map(([id, data]) => `- \`${id}\`: ${pyStr(data.name)}`).join('\n')
    existing = `\nThese maps exist already, from an earlier try at this turn. Go on from them, and do not make them again:\n${list}\n`
  }
  const time = units.length ? `, and with a \`time\` of a few hours in a time unit of the ruleset: ${exampleLinkTime(units)}` : ''
  return (
    'The player starts the campaign. This is the opening turn, and it is play. Do these steps in order:\n' +
    '1. Read the premise in `_Campaign.md`. If it has none, write one line there under `## Premise`, ' +
    'in place of the line that says none yet.\n' +
    `2. ${first}\n` +
    '3. Make the town where the campaign starts with `make_map`, source `referee`, with the map id `town`, `settlement: true`, ' +
    'and a name that fits the premise. Give it two to four areas joined by connections, for example a square and a street, all with the fog `explored`. ' +
    'Make the map about 200 by 140 map units, and draw a street or a road long and narrow. ' +
    'Put one feature of each of the kinds `shop`, `inn` and `temple` in it, each with a name of its own as its label, ' +
    'and none in the middle of an area, where the party token stands. ' +
    `One area holds a link to the entrance area of the dungeon map, with a noun for a road or a path that fits the premise as its label${time}.\n` +
    `4. Add the return link, from the entrance area of the dungeon map to that area of the town, ${units.length ? 'with the same `time`, ' : ''}with \`set_map\`.\n` +
    '5. Put the party in the town with `place_party`, then narrate the arrival.\n' +
    'The dungeon map stays hidden until the party takes the link.' +
    existing
  )
}

/** The area and the map where the party stands, or null when it stands on no map. */
function partyPlace(state: State): string | null {
  return hasMap(state) ? `${area(state, partyArea(state))!.name}, on the map ${activeMap(state).name}` : null
}

/** The vault path of the raw log of `session`. */
function raw(paths: CampaignPaths, session: number): string {
  return relative(paths.vault, paths.rawLog(session)).split(sep).join('/')
}
