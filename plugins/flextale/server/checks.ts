/**
 * The `flextale.encounter_check` procedure, ported from `plugins/flextale/checks.py`: a check against the open trap or obstacle,
 * with its DC from the DC table.
 *
 * The FlexTale DC table gives a modifier that the d20 gets. A roll-under ability check succeeds when
 * `d20 + modifier <= score`, and a save when `d20 + modifier >= save`, so the target number shown to the player is the
 * base score or save minus the DC modifier.
 */
import { ABILITIES } from '../../../packages/server/src/character.ts'
import { IllegalActionError } from '../../../packages/server/src/errors.ts'
import { member } from '../../../packages/server/src/party.ts'
import { pyDict, pyGet, type PyValue } from '../../../packages/server/src/python.ts'
import { CONFIRM, type CommandHandler, type InputSpec, type Registry, type Target, type TargetSource } from '../../../packages/server/src/registry.ts'
import { wake, type Member, type State } from '../../../packages/server/src/state.ts'
import { currentOutcomes, type Outcome } from './encounters.ts'
import { OUTCOMES } from './outcomes.ts'
import { CARD_RULES } from './rule-index.ts'

const ENCOUNTER_CHECK = 'flextale.encounter_check'

export function register(registry: Registry): void {
  registry.addProcedure(ENCOUNTER_CHECK, encounterCheck, CONFIRM, {
    label: 'Check against the encounter',
    inputs: pyDict<InputSpec>([
      ['member', { type: 'string', label: 'Character' }],
      ['against', { type: 'string', label: 'Ability or the name of a save' }],
      ['modifier', { type: 'integer', label: 'Modifier added to the d20', default: 0 }],
    ]),
    target: true,
    outcomes: OUTCOMES[ENCOUNTER_CHECK],
    rule: CARD_RULES[ENCOUNTER_CHECK],
  })
  registry.addTargetSource(ENCOUNTER_CHECK, dcTarget)
}

/** The first trap or obstacle of the current encounter that still waits for a check. */
export function openChallenge(state: State): Outcome | null {
  return currentOutcomes(state).find((o) => (o.kind === 'trap' || o.kind === 'obstacle') && o.status === 'open') ?? null
}

type Inputs = { member: string; against: string; modifier: number }

function isAbility(name: string): boolean {
  return (ABILITIES as readonly string[]).includes(name)
}

function score(state: State, inputs: Inputs): [Member, PyValue] {
  const found = member(state, inputs.member)
  const field = isAbility(inputs.against) ? 'abilities' : 'saves'
  if (!isAbility(inputs.against) && !Object.hasOwn(pyGet(found, 'saves', {}) as object, inputs.against)) {
    throw new IllegalActionError(`${found.name} has no ability or save named '${inputs.against}'`)
  }
  return [found, pyGet(pyGet(found, field, {}) as Record<string, PyValue>, inputs.against, null)]
}

/** Python's `format(n, "+d")`. */
export function signed(n: number): string {
  return n >= 0 ? `+${n}` : `${n}`
}

const dcTarget: TargetSource = (state, inputs) => {
  const challenge = openChallenge(state)
  if (challenge === null) return null
  const [who, base] = score(state, inputs as unknown as Inputs)
  if (base === null || base === undefined) return null
  const dc = challenge.dc!
  return {
    value: (base as number) - dc.modifier,
    source: `FlexTale DC table ${dc.table}: ${signed(dc.modifier)} on the roll, applied to ${who.name}'s ${(inputs as unknown as Inputs).against}`,
  } satisfies Target
}

export const encounterCheck: CommandHandler = (state, command, ctx) => {
  const challenge = openChallenge(state)
  if (challenge === null) throw new IllegalActionError('no trap or obstacle waits for a check')
  const inputs = command.inputs as Inputs
  const target = command.target as { value: number }
  const [who] = score(state, inputs)
  const under = isAbility(inputs.against)
  const rolls = Array.from({ length: challenge.edge === 0 ? 1 : 2 }, () => ctx.dice.roll(1, 20))
  // Advantage keeps the roll that helps: the lower for roll-under, the higher for roll-over.
  const helpsLow = under === challenge.edge > 0
  const natural = helpsLow ? Math.min(...rolls) : Math.max(...rolls)
  const total = natural + inputs.modifier
  let success: boolean
  let need: string
  let ranges: Record<string, PyValue>[]
  if (under) {
    success = natural === 1 || (natural !== 20 && total <= target.value)
    need = `${target.value} or less`
    ranges = [{ outcome: 'success', max: target.value }, { outcome: 'failure', min: target.value + 1 }]
  } else {
    success = total >= target.value
    need = `${target.value} or more`
    ranges = [{ outcome: 'success', min: target.value }, { outcome: 'failure', max: target.value - 1 }]
  }
  const result = success ? 'Success' : 'Failure'
  challenge.status = success ? 'resolved' : 'failed'
  delete challenge.hidden
  const sprung = success ? [] : [wake(`${who.name} fails the check against the ${challenge.kind}`)]
  return [
    {
      type: 'mechanics', procedure: ENCOUNTER_CHECK, outcome: result.toLowerCase(), dice: 'd20', rolls,
      total, target: { compare: under ? '<=' : '>=' }, ranges,
      detail: `d20 ${rolls.join(', ')}, kept ${natural}, modifier ${signed(inputs.modifier)} = ${total} vs ${target.value}`,
      text: `${who.name} checks ${inputs.against} against the ${challenge.kind}: rolled ${total}, needs ${need}. ${result}.`,
    },
    ...sprung,
  ]
}
