/**
 * The setting `mythic.interpretation`: who reads the results of a Mythic procedure that the player starts. With
 * `player` the procedure is a quiet direct action; with `referee` a random event or an altered or interrupted scene
 * wakes the Referee.
 */
import { pyStr } from '../../../packages/server/src/python.ts'
import type { CommandContext, CommandHandler } from '../../../packages/server/src/registry.ts'
import type { CampaignSettings } from '../../../packages/server/src/settings.ts'
import { wake, type Event } from '../../../packages/server/src/state.ts'
import { MYTHIC } from './chaos.ts'
import { RANDOM_EVENT } from './random-event.ts'
import { START_SCENE } from './scenes.ts'

export const INTERPRETATION = 'interpretation'
export const PLAYER_READS = 'player'
export const REFEREE_READS = 'referee'

function interpretation(ctx: CommandContext): string {
  if (ctx.settings === null) return PLAYER_READS
  return pyStr((ctx.settings as CampaignSettings).get(MYTHIC, INTERPRETATION, PLAYER_READS))
}

function needsReferee(card: Event): boolean {
  if (card.type !== 'mechanics') return false
  return card.procedure === RANDOM_EVENT || (card.procedure === START_SCENE && card.outcome !== 'expected')
}

/**
 * `handler` with one wake after its events when the interpretation is `referee` and they hold a random event or an
 * altered or interrupted scene. The Referee command drops it again (`referee.ts`), since the Referee reads its own
 * results in its turn.
 */
export function interpreted(handler: CommandHandler): CommandHandler {
  return (state, command, ctx) => {
    const events = handler(state, command, ctx)
    if (interpretation(ctx) !== REFEREE_READS || !events.some(needsReferee)) return events
    const texts = events.filter((e) => e.type === 'mechanics').map((e) => pyStr(e.text))
    return [...events, wake(`interpret the Mythic result: ${texts.join(' ')}`)]
  }
}
