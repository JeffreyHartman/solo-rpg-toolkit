/**
 * The OSE closed-door procedure, ported from `plugins/ose/doors.py`: the strongest living member tries to force
 * the door with a d6, and a door that holds costs a turn.
 */
import { byCodePoint, pyDict, pyGet, pyStr, type PyDict, type PyValue } from '../../../packages/server/src/python.ts'
import { CHECK_OUTCOME_CARDS } from '../../../packages/server/src/events.ts'
import { living } from '../../../packages/server/src/death.ts'
import type { DoorHandler, Plugin, Registry } from '../../../packages/server/src/registry.ts'
import { moveTrigger } from './dungeon-turn.ts'

/** `[highest STR, chance in 6]` from the OSE ability score table, lowest first. A higher STR has a 5-in-6 chance. */
const FORCE_CHANCE = [[8, 1], [12, 2], [15, 3], [17, 4]] as const
/** The STR of a party with no score on record: an average score. */
const DEFAULT_STR = 10

export function register(registry: Registry, plugin: Plugin): void {
  registry.addDoorProcedure(plugin, 'closed', 'ose.force_door', forceDoor, {
    label: 'Force the door', outcomes: CHECK_OUTCOME_CARDS, rule: 'ose.doors',
  })
  registry.addTrigger('door_held', moveTrigger)
}

/** Python's `max` of `(score, name)` tuples: the highest score, and on a tie the name that sorts last. */
function strongest(scored: [number, string][]): [number, string] {
  return scored.reduce((best, next) => (next[0] > best[0] || (next[0] === best[0] && byCodePoint(next[1], best[1]) > 0) ? next : best))
}

/** Roll a d6 for the living member with the highest STR. A roll at or under their chance opens the door. */
export const forceDoor: DoorHandler = (state, attempt, ctx) => {
  const scored = living(state)
    .map((m): [PyValue, string] => [pyGet((Object.hasOwn(m, 'abilities') ? m.abilities : pyDict()) as PyDict<PyValue>, 'STR') ?? null, m.name])
    .filter((pair): pair is [number, string] => pair[0] !== null)
  const [score, who] = scored.length ? strongest(scored) : [DEFAULT_STR, 'The party']
  const chance = FORCE_CHANCE.find(([top]) => score <= top)?.[1] ?? 5
  const roll = ctx.dice.roll(1, 6)
  const opened = roll <= chance
  return [opened, [{
    type: 'mechanics',
    procedure: 'ose.force_door',
    outcome: opened ? 'success' : 'failure',
    dice: 'd6',
    rolls: [roll],
    total: roll,
    target: { value: chance, compare: '<=', source: `${chance}-in-6 for STR ${pyStr(score)}` },
    ranges: [{ outcome: 'success', max: chance }, { outcome: 'failure', min: chance + 1 }],
    detail: `d6 ${roll} vs ${chance}-in-6 for STR ${pyStr(score)}`,
    text: `${who} forces the ${pyStr(attempt.label)}: rolled ${roll}, needs ${chance} or less. ${opened ? 'Success' : 'Failure'}.`,
  }]]
}
