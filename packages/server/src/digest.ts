/**
 * The digest, ported from `digest.py`: one short line for each command whose events the Referee has not seen (ADR
 * 0005), and one for each hidden event that it gets, so that its mark covers no shown event (ADR 0021). It reads the
 * `events` entries of the chat history, so the events have no second log.
 */
import type { HistoryEntry } from '@solo-rpg/shared/protocol'
import { eventLine, isHidden, playerEvents, refereeEvents, refereeLine, toldEvents } from './playerview.ts'
import { pyStrip, truthy, type PyValue } from './python.ts'
import type { Event, State } from './state.ts'

export const DIGEST_HEAD = 'What changed after your last turn, without you:'

const SKIPPED = new Set(['session_ended', 'session_started'])

type EventLine = (event: Event) => string

export interface Digest {
  referee: string | null
  player: string | null
}

/** The digest of the events that `view` keeps of `entries`, in the words of `line`, or null when none is worth a line. */
function digest(entries: HistoryEntry[], view: (events: Event[]) => Event[], line: EventLine): string | null {
  const lines: string[] = []
  for (const entry of entries) {
    if (entry.type !== 'events') continue
    const told = toldEvents(view(entry.events))
    const shown = groupLine(told.filter((e) => !isHidden(e)), line)
    if (shown) lines.push(shown)
    lines.push(...told.filter(isHidden).map(line))
  }
  if (lines.length === 0) return null
  return [DIGEST_HEAD, ...lines.map((text) => `- ${text}`)].join('\n')
}

/** The digest of `entries` for the Referee, with the party where `state` has it, and its copy for the player. */
export function digests(entries: HistoryEntry[], state: State): Digest {
  return {
    referee: digest(entries, (events) => refereeEvents(events, state), refereeLine),
    player: digest(entries, playerEvents, eventLine),
  }
}

/** The lines of one command's events in order, joined, without a line that an earlier one already holds. */
function groupLine(events: Event[], line: EventLine): string {
  const lines: string[] = []
  for (const event of events) {
    if (SKIPPED.has(event.type) || truthy(event.route as PyValue)) continue
    const text = pyStrip(line(event))
    if (!lines.some((kept) => kept.includes(text.replace(/\.+$/, '')))) lines.push(text)
  }
  return lines.join(' ')
}
