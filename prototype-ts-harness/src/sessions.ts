/** The campaign screen, ported from `sessions.py`. A session is open when its raw log exists (ADR 0007). */
import { existsSync } from 'node:fs'
import { loadJson, type CampaignPaths } from './campaign.ts'
import { sessionNote } from './vault.ts'
import type { CampaignScreen } from '../../web/src/lib/protocol.ts'

export const RESUME_SESSION = 'resume_session'
export const START_SESSION = 'start_session'
export const START_WITHOUT_RECAP = 'start_without_recap'

export function isOpen(paths: CampaignPaths, session: number): boolean {
  return existsSync(paths.rawLog(session))
}

/** True for a campaign whose opening turn has not placed the party yet. */
export function unstarted(session: number, placed: boolean): boolean {
  return session === 1 && !placed
}

export function campaignScreen(paths: CampaignPaths, session: number, placed = true): CampaignScreen {
  const currentOpen = isOpen(paths, session)
  let offers: CampaignScreen['offers']
  if (unstarted(session, placed)) offers = [{ label: 'Start the campaign', message: START_SESSION }]
  else if (currentOpen) offers = [{ label: `Resume session ${session}`, message: RESUME_SESSION }]
  else if (session === 1) offers = [{ label: 'Start the campaign', message: START_SESSION }]
  else {
    offers = [
      { label: 'Start a new session', message: START_SESSION },
      { label: 'Start without recap', message: START_WITHOUT_RECAP },
    ]
  }
  const sessions: CampaignScreen['sessions'] = []
  for (let n = 1; n <= session; n++) {
    if (isOpen(paths, n)) sessions.push({ number: n, note: sessionNote(paths, n), open: n === session })
  }
  const settings = loadJson<{ name?: string }>(paths.settings)
  return { name: settings.name ?? paths.name, session, open: currentOpen, offers, sessions }
}
