/**
 * What the campaign screen shows, ported from `sessions.py`: the current session, whether it is open, and the sessions
 * so far.
 *
 * A session is open when its raw log exists (ADR 0007). No other flag exists. Session 1 is the exception to the
 * offers: until the opening turn places the party, it offers "Start the campaign" even when open, since the character
 * made before the start, or a failed opening turn, opened it.
 */
import type { CampaignScreen } from '@solo-rpg/shared/protocol'
import { existsSync } from 'node:fs'
import { loadJson, type CampaignPaths } from './campaign.ts'
import { sessionNote } from './vault.ts'

export const RESUME_SESSION = 'resume_session'
export const START_SESSION = 'start_session'
export const START_WITHOUT_RECAP = 'start_without_recap'
export const CLOSE_WITHOUT_WRITEUP = 'close_without_writeup'
export const OPENING_TURN = 'opening_turn'

export function isOpen(paths: CampaignPaths, session: number): boolean {
  return existsSync(paths.rawLog(session))
}

/** True for a campaign whose opening turn has not placed the party yet. */
export function unstarted(session: number, placed: boolean): boolean {
  return session === 1 && !placed
}

/**
 * The campaign screen for the campaign at `paths` whose current session is `session`. `placed` says whether the party
 * stands on a map. `offers` lists the buttons, each a label and the message type it sends. `sessions` lists each
 * session that has a raw log, oldest first, with its session note's vault path or null.
 */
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
  const settings = loadJson(paths.settings)
  const name = (Object.hasOwn(settings, 'name') ? settings.name : paths.name) as string
  return { name, session, open: currentOpen, offers, sessions }
}
