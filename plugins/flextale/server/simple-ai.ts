/**
 * The FlexTale Simple AI, ported from `plugins/flextale/simple_ai.py`: each monster's turn rolls an action table and,
 * for an attack, a target table.
 *
 * `decide` appends the two mechanics cards and a `monster_decision` event for the ruleset to resolve. The result text
 * is read by keyword: "attack" attacks, "flee" flees, and any other action is reported without a mechanical effect. A
 * target text with "weak" or "lowest" picks the member with the fewest HP, "strong" or "highest" the most, and
 * anything else the first member still standing.
 */
import type { InputSpec } from '@solo-rpg/shared/protocol'
import { combatOf, findRow } from '../../../packages/server/src/combat.ts'
import { IllegalActionError } from '../../../packages/server/src/errors.ts'
import { hitPoints, monsterLabel, standing } from '../../../packages/server/src/party.ts'
import { pyDict, pyMin, truthy } from '../../../packages/server/src/python.ts'
import { AUTO, REFEREE, type CommandContext, type Registry } from '../../../packages/server/src/registry.ts'
import type { Event, Member, State } from '../../../packages/server/src/state.ts'
import { card, roll } from './tabledata.ts'

const ACTION_TABLE = 'simple-ai-action'
const TARGET_TABLE = 'simple-ai-target'

export function register(registry: Registry, dataDir: string): void {
  const run = (state: State, monsterId: string, ctx: CommandContext) => decide(state, monsterId, dataDir, ctx)
  registry.addProcedure('flextale.simple_ai', (state, command, ctx) => run(state, (command.inputs as { monster: string }).monster, ctx), AUTO, {
    label: 'Monster action', inputs: pyDict<InputSpec>([['monster', { type: 'string', label: 'Monster id' }]]), starters: [REFEREE],
  })
  registry.addResponder('monster_turn', (state, event, ctx) => run(state, event.monster, ctx))
}

export function decide(state: State, monsterId: string, dataDir: string, ctx: CommandContext): Event[] {
  const combat = combatOf(state)
  const monster = combat === null ? null : findRow(combat, monsterId)
  if (monster === null || truthy(monster.out)) return []
  const who = monsterLabel(monster)
  const action = roll(dataDir, ACTION_TABLE, ctx.dice)
  const text = action.result
  const low = text.toLowerCase()
  const kind = low.includes('attack') ? 'attack' : low.includes('flee') ? 'flee' : 'other'
  const events: Event[] = [card('flextale.simple_ai_action', action, who, kind)]
  const decision: Event = { type: 'monster_decision', monster: monsterId, kind, action: text, target: null, text: `${who} chooses: ${text}.` }
  if (kind === 'attack') {
    const target = roll(dataDir, TARGET_TABLE, ctx.dice)
    const pick = pickOf(target.result)
    events.push({ ...card('flextale.simple_ai_target', target, who, pick), fold: true })
    decision.target = pickMember(state, pick)
  }
  return [...events, decision]
}

function pickOf(text: string): string {
  const low = text.toLowerCase()
  if (low.includes('weak') || low.includes('lowest')) return 'weakest'
  if (low.includes('strong') || low.includes('highest')) return 'strongest'
  return 'first'
}

function pickMember(state: State, pick: string): string {
  const members = standing(state)
  if (!members.length) throw new IllegalActionError('no party member is standing to be attacked')
  if (pick === 'weakest') return pyMin(members, (m) => hitPoints(m)).id
  if (pick === 'strongest') return pyMax(members, (m) => hitPoints(m)).id
  return members[0]!.id
}

/** Python's `max(items, key=key)`: the first item with the largest key. */
function pyMax(items: readonly Member[], key: (item: Member) => number): Member {
  let best = items[0]!
  for (const item of items.slice(1)) if (key(item) > key(best)) best = item
  return best
}
