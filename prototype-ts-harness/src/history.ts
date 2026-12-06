/** The chat history, ported from `history.py`: every chat entry of a campaign, one JSON object per line of `engine/chat.jsonl`. */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { asciiJson, type CampaignPaths } from './campaign.ts'
import { playerEvents } from './playerview.ts'
import type { Event } from './state.ts'
import type { HistoryEntry } from '../../web/src/lib/protocol.ts'

export type Entry = { type: 'player' | 'narration'; text: string } | { type: 'events'; events: Event[] }
export type StoredEntry = Entry & { session: number }

export function recordHistory(paths: CampaignPaths, session: number, entries: Entry[]): void {
  mkdirSync(dirname(paths.chatHistory), { recursive: true })
  appendFileSync(paths.chatHistory, entries.map((e) => asciiJson({ session, ...e }) + '\n').join(''))
}

export function readHistory(paths: CampaignPaths): StoredEntry[] {
  if (!existsSync(paths.chatHistory)) return []
  return readFileSync(paths.chatHistory, 'utf8').split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line) as StoredEntry)
}

/** The chat history for the browser: hidden events are left out, and an entry left with no events is dropped. */
export function playerHistory(paths: CampaignPaths): HistoryEntry[] {
  const shown: HistoryEntry[] = []
  for (const entry of readHistory(paths)) {
    if (entry.type === 'events') {
      const events = playerEvents(entry.events)
      if (events.length) shown.push({ ...entry, events } as HistoryEntry)
    } else {
      shown.push(entry)
    }
  }
  return shown
}
