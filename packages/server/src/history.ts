/**
 * The chat history, ported from `history.py`: every chat entry of a campaign, across sessions, in play order.
 *
 * The engine appends to `engine/chat.jsonl`, one JSON object per line, and nothing rewrites it. Each entry has
 * `session` and `type`: `player` {text, ooc?}, the player's free text, with `ooc` true for an out-of-character
 * message; `narration` {text}, the Referee's narration of one turn, the text after its last tool call; `events`
 * {events}, the engine events of one command, with hidden events kept.
 */
import type { HistoryEntry } from '@solo-rpg/shared/protocol'
import { appendFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { CampaignPaths } from './campaign.ts'
import { playerEvents } from './playerview.ts'
import { loads, pyDumps, pyReadTextStrict, pySplitlines, pyStrip, type PyValue } from './python.ts'
import type { Event } from './state.ts'

export type Entry =
  | { type: 'player'; text: string; ooc?: true }
  | { type: 'narration'; text: string }
  | { type: 'events'; events: Event[] }
export type StoredEntry = Entry & { session: number }

export function recordHistory(paths: CampaignPaths, session: number, entries: Entry[]): void {
  mkdirSync(dirname(paths.chatHistory), { recursive: true })
  appendFileSync(paths.chatHistory, entries.map((e) => pyDumps({ session, ...e } as PyValue) + '\n').join(''))
}

export function readHistory(paths: CampaignPaths): StoredEntry[] {
  if (!existsSync(paths.chatHistory)) return []
  return pySplitlines(pyReadTextStrict(paths.chatHistory))
    .filter((line) => pyStrip(line))
    .map((line) => loads(line) as unknown as StoredEntry)
}

/** The chat history for the browser: hidden events are left out, and an entry left with no events is dropped. */
export function playerHistory(paths: CampaignPaths): HistoryEntry[] {
  const shown: HistoryEntry[] = []
  for (const entry of readHistory(paths)) {
    if (entry.type === 'events') {
      const events = playerEvents(entry.events)
      if (events.length) shown.push({ ...entry, events })
    } else {
      shown.push(entry)
    }
  }
  return shown
}
