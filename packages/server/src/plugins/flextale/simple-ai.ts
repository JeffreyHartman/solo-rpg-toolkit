/**
 * The FlexTale Simple AI, ported from `plugins/flextale/simple_ai.py`: each monster's turn rolls an action table and,
 * for an attack, a target table.
 *
 * `decide` appends the two mechanics cards and a `monster_decision` event for the ruleset to resolve. The result text
 * is read by keyword: "attack" attacks, "flee" flees, and any other action is reported without a mechanical effect. A
 * target text with "weak" or "lowest" picks the member with the fewest HP, "strong" or "highest" the most, and
 * anything else the first member still standing.
 */
import { IllegalActionError } from '../../errors.ts'
import { hitPoints, monsterLabel, standing } from '../../party.ts'
import { pyDict, pyGet, pyMin, truthy, type PyValue } from '../../python.ts'
import { AUTO, REFEREE, type CommandContext, type InputSpec, type Registry } from '../../registry.ts'
import type { Event, Member, State } from '../../state.ts'
import { card, roll } from './tabledata.ts'

const ACTION_TABLE = 'simple-ai-action'
const TARGET_TABLE = 'simple-ai-target'

export function register(registry: Registry, dataDir: string): void {
  const run = (state: State, monsterId: string, ctx: CommandContext) => decide(state, monsterId, dataDir, ctx)
  registry.addProcedure('simple_ai', (state, command, ctx) => run(state, (command.inputs as { monster: string }).monster, ctx), AUTO, {
    label: 'Monster action', inputs: pyDict<InputSpec>([['monster', { type: 'string', label: 'Monster id' }]]), starters: [REFEREE],
  })
  registry.addTrigger('monster_turn', (state, event, ctx) => run(state, event.monster as string, ctx))
}

type Row = { id: PyValue; out: PyValue; [key: string]: PyValue }

/** The combat row `rowId`, as `combat.find_row`. TODO(#156): use the port of `combat.py`. */
function findRow(combat: { rows: Row[] }, rowId: string): Row | null {
  return combat.rows.find((r) => r.id === rowId) ?? null
}

export function decide(state: State, monsterId: string, dataDir: string, ctx: CommandContext): Event[] {
  const combat = pyGet(state, 'combat', null) as { rows: Row[] } | null
  const monster = truthy(combat) ? findRow(combat!, monsterId) : null
  if (monster === null || truthy(monster.out)) return []
  const who = monsterLabel(monster)
  const action = roll(dataDir, ACTION_TABLE, ctx.dice)
  const text = action.result
  const low = text.toLowerCase()
  const kind = low.includes('attack') ? 'attack' : low.includes('flee') ? 'flee' : 'other'
  const events: Event[] = [card('simple-ai-action', action, who, kind)]
  const decision: Event = { type: 'monster_decision', monster: monsterId, kind, action: text, target: null, text: `${who} chooses: ${text}.` }
  if (kind === 'attack') {
    const target = roll(dataDir, TARGET_TABLE, ctx.dice)
    const pick = pickOf(target.result)
    events.push({ ...card('simple-ai-target', target, who, pick), fold: true })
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
  if (pick === 'weakest') return pyMin(members, (m) => hitPoints(m)).name
  if (pick === 'strongest') return pyMax(members, (m) => hitPoints(m)).name
  return members[0]!.name
}

/** Python's `max(items, key=key)`: the first item with the largest key. */
function pyMax(items: readonly Member[], key: (item: Member) => number): Member {
  let best = items[0]!
  for (const item of items.slice(1)) if (key(item) > key(best)) best = item
  return best
}
