/**
 * `Conversations`, ported from `referee/conversations.py`: the saved Referee conversations of one campaign, in
 * `referee/conversations/` (ADR 0007).
 *
 * It is an Agent SDK session store. The SDK appends each transcript line of the conversation to
 * `<conversation id>.jsonl` as the turn runs, and loads that file to resume the conversation. `sessions.json` maps each
 * session number to the conversation that a resume of that session continues.
 */
import type { SessionKey, SessionStore, SessionStoreEntry } from '@anthropic-ai/claude-agent-sdk'
import { appendFileSync, existsSync, mkdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { loadJson, writeJson, type CampaignPaths } from '../campaign.ts'
import { loads, pyCopy, pyDict, pyDumps, pyReadTextStrict, pySplitlines, pyStrip, type PyDict, type PyValue, pyPath } from '../python.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export class Conversations implements SessionStore {
  private readonly folder: string
  private readonly index: string
  private readonly saved = new Map<string, Set<unknown>>()

  constructor(paths: CampaignPaths) {
    this.folder = paths.conversations
    this.index = pyPath(paths.conversations, 'sessions.json')
  }

  /**
   * Add `entries` to the conversation file. An entry whose `uuid` is already saved is skipped. The SDK retries a failed
   * batch, so a batch can repeat entries that already reached the file.
   */
  async append(key: SessionKey, entries: SessionStoreEntry[]): Promise<void> {
    const path = this.file(key)
    if (path === null) return
    const conversation = key.sessionId
    if (!this.saved.has(conversation)) {
      const loaded = (await this.load(key)) ?? []
      this.saved.set(conversation, new Set(loaded.filter((e) => Object.hasOwn(e, 'uuid')).map((e) => e.uuid)))
    }
    const saved = this.saved.get(conversation)!
    mkdirSync(dirname(path), { recursive: true })
    let lines = ''
    for (const entry of entries) {
      if (Object.hasOwn(entry, 'uuid')) {
        if (saved.has(entry.uuid)) continue
        saved.add(entry.uuid)
      }
      lines += pyDumps(entry as PyValue) + '\n'
    }
    appendFileSync(path, lines)
  }

  load(key: SessionKey): Promise<SessionStoreEntry[] | null> {
    const path = this.file(key)
    if (path === null || !isFile(path)) return Promise.resolve(null)
    return Promise.resolve(entryLines(path).map((line) => loads(line) as SessionStoreEntry))
  }

  /** The id of the conversation saved for `session`, or null. */
  of(session: number): string | null {
    if (!isFile(this.index)) return null
    return loadJson<PyDict<string>>(this.index)[String(session)] ?? null
  }

  has(conversation: string): boolean {
    const path = this.file({ projectKey: '', sessionId: conversation })
    return path !== null && isFile(path)
  }

  /** The number of entries saved for `conversation`, 0 when it has no file. */
  length(conversation: string): number {
    const path = this.file({ projectKey: '', sessionId: conversation })
    if (path === null || !isFile(path)) return 0
    return entryLines(path).length
  }

  /** Keep the first `length` entries of `conversation` and drop the rest. A `length` of 0 deletes the file. */
  rewind(conversation: string, length: number): void {
    const path = this.file({ projectKey: '', sessionId: conversation })
    if (path === null || !isFile(path)) return
    this.saved.delete(conversation)
    if (length === 0) {
      unlinkSync(path)
      return
    }
    writeFileSync(path, entryLines(path).slice(0, length).map((line) => line + '\n').join(''))
  }

  /** Make `conversation` the one that a resume of `session` continues. The file of an earlier one stays. */
  begin(session: number, conversation: string): void {
    const index = isFile(this.index) ? pyCopy(loadJson<PyDict<string>>(this.index)) : pyDict<string>()
    index[String(session)] = conversation
    writeJson(this.index, index)
  }

  /**
   * The file of a main transcript, or null for any other key. The Referee has no Agent tool, so a subagent key (one with
   * a `subpath`) never arrives.
   */
  private file(key: SessionKey): string | null {
    if (key.subpath || typeof key.sessionId !== 'string' || !UUID.test(key.sessionId)) return null
    return pyPath(this.folder, `${key.sessionId}.jsonl`)
  }
}

/** The lines of `path` that hold an entry, as `splitlines()` and `line.strip()` find them. */
function entryLines(path: string): string[] {
  return pySplitlines(pyReadTextStrict(path)).filter((line) => pyStrip(line) !== '')
}

function isFile(path: string): boolean {
  return existsSync(path) && statSync(path).isFile()
}
