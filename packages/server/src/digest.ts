/**
 * The digest, ported from `digest.py`: one short line for each command whose events the Referee has not seen (ADR
 * 0005), and one for each hidden event, so that its mark covers no shown event (ADR 0021). It reads the `events` entries
 * of the chat history, so the events have no second log.
 */
import type { StoredEntry } from './history.ts'
import { eventLine, isHidden, playerEvents, refereeLine } from './playerview.ts'
import { pyCopy, pyOr, pyStr, pyStrip, truthy, type PyValue } from './python.ts'
import type { Event } from './state.ts'

export const DIGEST_HEAD = 'What changed after your last turn, without you:'

const SKIPPED = new Set(['session_ended', 'session_started'])

type EventLine = (event: Event) => string

export interface Digest {
  referee: string | null
  player: string | null
}

/** The digest of chat history `entries` in the words of `line`, or null when none of them holds an event worth a line. */
function digest(entries: StoredEntry[], line: EventLine): string | null {
  const lines: string[] = []
  for (const entry of entries) {
    if (entry.type !== 'events') continue
    const shown = groupLine(entry.events.filter((e) => !isHidden(e)), line)
    if (shown) lines.push(shown)
    lines.push(...entry.events.filter(isHidden).map(line))
  }
  if (lines.length === 0) return null
  return [DIGEST_HEAD, ...lines.map((text) => `- ${text}`)].join('\n')
}

/** The digest of `entries` for the Referee and its copy for the player. */
export function digests(entries: StoredEntry[]): Digest {
  const shown = entries.map((e) => {
    if (e.type !== 'events') return e
    const copy = pyCopy(e)
    copy.events = playerEvents(e.events)
    return copy
  })
  return { referee: digest(entries, refereeLine), player: digest(shown, eventLine) }
}

/** The lines of one command's events in order, joined, without an event whose text an earlier one already holds. */
export function groupLine(events: Event[], line: EventLine): string {
  const texts: string[] = []
  const lines: string[] = []
  for (const event of events) {
    const text = pyStrip(pyStr(pyOr(event.text, '')))
    if (SKIPPED.has(event.type) || truthy(event.route as PyValue) || !text || texts.some((kept) => kept.includes(text.replace(/\.+$/, '')))) {
      continue
    }
    texts.push(text)
    lines.push(pyStrip(line(event)))
  }
  return lines.join(' ')
}
