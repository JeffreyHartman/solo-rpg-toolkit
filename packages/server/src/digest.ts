/**
 * The digest, ported from `digest.py`: one short line for each command whose events the Referee has not seen (ADR
 * 0005). It reads the `events` entries of the chat history, so the events have no second log.
 */
import type { StoredEntry } from './history.ts'
import { playerEvents } from './playerview.ts'
import { pyCopy, pyOr, pyStr, pyStrip, truthy, type PyValue } from './python.ts'
import type { Event } from './state.ts'

export const DIGEST_HEAD = 'What changed after your last turn, without you:'

const SKIPPED = new Set(['session_ended', 'session_started'])

export interface Digest {
  referee: string | null
  player: string | null
}

/** The digest of chat history `entries`, or null when none of them holds an event worth a line. */
export function digest(entries: StoredEntry[]): string | null {
  const lines: string[] = []
  for (const entry of entries) {
    if (entry.type !== 'events') continue
    const line = groupLine(entry.events)
    if (line) lines.push(line)
  }
  if (lines.length === 0) return null
  return [DIGEST_HEAD, ...lines.map((line) => `- ${line}`)].join('\n')
}

/** The digest of `entries` for the Referee and its copy for the player. */
export function digests(entries: StoredEntry[]): Digest {
  const shown = entries.map((e) => {
    if (e.type !== 'events') return e
    const copy = pyCopy(e)
    copy.events = playerEvents(e.events)
    return copy
  })
  return { referee: digest(entries), player: digest(shown) }
}

/** The texts of one command's events in order, without a text that an earlier one already holds. */
export function groupLine(events: Event[]): string {
  const texts: string[] = []
  for (const event of events) {
    const text = pyStrip(pyStr(pyOr(event.text, '')))
    if (SKIPPED.has(event.type) || truthy(event.route as PyValue) || !text || texts.some((kept) => kept.includes(text.replace(/\.+$/, '')))) {
      continue
    }
    texts.push(text)
  }
  return texts.join(' ')
}
