/**
 * The Referee adapter interface and the parts every adapter shares, ported from `referee/base.py`. The session-flow
 * request texts (`end_session_request`, `recap_request`, `opening_request`) come with #158.
 */
import type { CampaignPaths } from '../campaign.ts'
import { playerState } from '../playerview.ts'
import { loads, pyDumps, pyLen, type PyValue } from '../python.ts'
import type { State } from '../state.ts'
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

export interface Referee {
  turn(playerInput: string, digest?: string | null): AsyncIterable<RefereeEvent>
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

/** The browser copy of `parts`: `{label, chars, text}`, where `chars` is what the Referee got. */
export function playerParts(
  parts: ContextPart[],
  playerInput: string,
  digest: string | null,
): { label: string; chars: number; text: string }[] {
  const shown: { label: string; chars: number; text: string }[] = []
  for (const part of parts) {
    let text: string
    if (part.kind === 'system' || part.kind === 'opening') text = part.text
    else if (part.kind === 'state') text = pyDumps(playerState(loads(part.text) as unknown as State) as unknown as PyValue, 2)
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
  parts.push(contextPart('State snapshot', pyDumps(snapshot as unknown as PyValue, 2), 'state'))
  if (digest) parts.push(contextPart('Digest', digest, 'digest'))
  parts.push(contextPart('Player input', playerInput, 'input'))
  return parts
}

/** The user message for one turn: the session opening, the state snapshot, the digest, then the player's input. */
export function turnPrompt(playerInput: string, snapshot: State, opening: string | null = null, digest: string | null = null): string {
  const head = opening ? `<session>\n${opening}\n</session>\n\n` : ''
  const changes = digest ? `<digest>\n${digest}\n</digest>\n\n` : ''
  return `${head}<state>\n${pyDumps(snapshot as unknown as PyValue, 2)}\n</state>\n\n${changes}${playerInput}`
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
