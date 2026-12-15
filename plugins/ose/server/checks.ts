/**
 * OSE ability checks and saving throws, ported from `plugins/ose/checks.py`: procedures that roll a d20 against a
 * target number.
 *
 * The target comes from the character's `abilities` or `saves` in the engine state when the character has them.
 * Otherwise it is a proposal input.
 */
import { ABILITIES, SAVES } from '../../../packages/server/src/character.ts'
import { member } from '../../../packages/server/src/party.ts'
import { pyDict, pyGet, type PyDict, type PyValue } from '../../../packages/server/src/python.ts'
import { CONFIRM, type CommandHandler, type InputSpec, type Registry, type TargetSource } from '../../../packages/server/src/registry.ts'
import type { Event } from '../../../packages/server/src/state.ts'

const MEMBER = { type: 'string', label: 'Character' }
const MODIFIER = { type: 'integer', label: 'Modifier added to the d20', default: 0 }
export const CHECK_OUTCOMES = [{ id: 'success', label: 'Success', tone: 'good' }, { id: 'failure', label: 'Failure', tone: 'bad' }]

export function register(registry: Registry): void {
  registry.addProcedure('ose.ability_check', abilityCheck, CONFIRM, {
    label: 'Ability check',
    inputs: pyDict<InputSpec>([['member', MEMBER], ['ability', { type: 'string', label: 'Ability', choices: [...ABILITIES] }], ['modifier', MODIFIER]]),
    target: true,
    outcomes: CHECK_OUTCOMES,
    rule: 'ose.ability_checks',
  })
  registry.addTargetSource('ose.ability_check', scoreTarget('abilities', 'ability', (name, key) => `${name}'s ${key} score`))
  registry.addProcedure('ose.saving_throw', savingThrow, CONFIRM, {
    label: 'Saving throw',
    inputs: pyDict<InputSpec>([['member', MEMBER], ['save', { type: 'string', label: 'Save', choices: [...SAVES] }], ['modifier', MODIFIER]]),
    target: true,
    outcomes: CHECK_OUTCOMES,
    rule: 'ose.saving_throws',
  })
  registry.addTargetSource('ose.saving_throw', scoreTarget('saves', 'save', (name, key) => `${name}'s save vs ${key}`))
}

type Inputs = { member: string; modifier: number; [key: string]: PyValue }

/** OSE optional rule: d20 plus modifier at or under the score succeeds. A natural 1 always succeeds and a 20 always fails. */
export const abilityCheck: CommandHandler = (state, command, ctx) => {
  const inputs = command.inputs as Inputs
  const target = command.target as { value: number }
  const who = member(state, inputs.member)
  const natural = ctx.dice.roll(1, 20)
  const total = natural + inputs.modifier
  const success = natural === 1 || (natural !== 20 && total <= target.value)
  const event = card('ose.ability_check', natural, total, success, '<=', target.value,
    `${who.name} checks ${inputs.ability as string}: rolled ${total}, needs ${target.value} or less.`)
  if (natural === 1 || natural === 20) event.flags = [`natural ${natural}`]
  return [event]
}

/** d20 plus modifier at or over the save target succeeds. */
export const savingThrow: CommandHandler = (state, command, ctx) => {
  const inputs = command.inputs as Inputs
  const target = command.target as { value: number }
  const who = member(state, inputs.member)
  const natural = ctx.dice.roll(1, 20)
  const total = natural + inputs.modifier
  return [card('ose.saving_throw', natural, total, total >= target.value, '>=', target.value,
    `${who.name} saves vs ${inputs.save as string}: rolled ${total}, needs ${target.value} or more.`)]
}

function scoreTarget(field: string, inputName: string, source: (name: string, key: string) => string): TargetSource {
  return (state, inputs) => {
    const found = member(state, inputs.member)
    const key = inputs[inputName]
    const scores = (Object.hasOwn(found, field) ? found[field] : pyDict()) as PyDict<PyValue>
    const value = pyGet(scores, key)
    if (value === undefined || value === null) return null
    return { value: value as number, source: source(found.name, key as string) }
  }
}

/** Python's `f"{n:+d}"`. */
function signed(n: number): string {
  return n < 0 ? `${n}` : `+${n}`
}

/** A d20 check card. `text` gets the outcome label, and the ranges count the total, not the natural roll. */
function card(procedure: string, natural: number, total: number, success: boolean, compare: string, need: number, text: string): Event {
  const ranges = compare === '<='
    ? [{ outcome: 'success', max: need }, { outcome: 'failure', min: need + 1 }]
    : [{ outcome: 'success', min: need }, { outcome: 'failure', max: need - 1 }]
  return {
    type: 'mechanics',
    procedure,
    outcome: success ? 'success' : 'failure',
    dice: 'd20',
    rolls: [natural],
    total,
    target: { compare },
    ranges,
    detail: `d20 ${natural}, modifier ${signed(total - natural)} = ${total} vs ${need}`,
    text: `${text} ${success ? 'Success' : 'Failure'}.`,
  }
}
