/**
 * The engine's writes into the vault, ported in part from `vault.py`: the raw log of a session and the lookup of its
 * session note. The vault notes and the state note come with the campaigns ticket.
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { CampaignPaths } from './campaign.ts'
import { byCodePoint, pad3 } from './python.ts'
import type { Event } from './state.ts'

/** Add one line to the raw log of `session` for each event: its text, or its type when it has none. */
export function appendRawLog(paths: CampaignPaths, session: number, events: Event[]): void {
  const path = openRawLog(paths, session)
  appendFileSync(path, events.map((e) => `- ${e.text || e.type}\n`).join(''))
}

/** The raw log of `session`, made with its heading and listed in `_index.md` when it does not exist yet. */
function openRawLog(paths: CampaignPaths, session: number): string {
  const path = paths.rawLog(session)
  mkdirSync(dirname(path), { recursive: true })
  if (!existsSync(path)) {
    writeFileSync(path, `# Session ${pad3(session)} raw log\n\n`)
    const stem = basename(path, '.md')
    appendFileSync(join(dirname(path), '_index.md'), `- [[Sessions/Raw/${stem}|${stem}]]\n`)
  }
  return path
}

/** The vault path of the clean note for `session` in `Sessions/` (`Session NNN - Title.md`), or null if it has none yet. */
export function sessionNote(paths: CampaignPaths, session: number): string | null {
  const folder = join(paths.vault, 'Sessions')
  if (!existsSync(folder)) return null
  const prefix = `Session ${pad3(session)}`
  const notes = readdirSync(folder).filter((f) => f.startsWith(prefix) && f.endsWith('.md')).sort(byCodePoint)
  return notes[0] !== undefined ? `Sessions/${notes[0]}` : null
}
