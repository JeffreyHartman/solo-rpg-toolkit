/**
 * OSE ability checks and saving throws, ported from `plugins/ose/checks.py`: procedures that roll a d20 against a
 * target number, and the answer to a check request (ADR 0018).
 *
 * The target comes from the character's `abilities` or `saves` in the engine state when the character has them.
 * Otherwise it is a proposal input.
 */
import { ABILITIES, SAVES } from '../../../packages/server/src/character.ts'
import { IllegalActionError } from '../../../packages/server/src/errors.ts'
import { CHECK_STEPS, type CheckRequest, type CheckStep, type EngineEvent } from '../../../packages/server/src/events.ts'
import { judgmentRequest } from '../../../packages/server/src/judgment.ts'
import { member } from '../../../packages/server/src/party.ts'
import { pyDict, pyGet, pySigned, type PyDict, type PyValue } from '../../../packages/server/src/python.ts'
import {
  CONFIRM, REFEREE, type CommandContext, type CommandHandler, type InputSpec, type Registry, type Responder, type TargetSource,
} from '../../../packages/server/src/registry.ts'
import type { Event, Member, State } from '../../../packages/server/src/state.ts'

const MEMBER = { type: 'member', label: 'Character' }
const MODIFIER = { type: 'integer', label: 'Modifier added to the d20', default: 0 }
export const CHECK_OUTCOMES = [{ id: 'success', label: 'Success', tone: 'good' }, { id: 'failure', label: 'Failure', tone: 'bad' }]

const CHECK = 'ose.check'
const CHECK_AGAINST = 'ose.check_against'
const SAVE_PREFIX = 'save vs '

/**
 * The d20 modifier of each check step, in the terms of the OSE ability check rule: -4 is easy and +4 very difficult.
 * A roll-under ability check adds it, and a save takes it off.
 */
export const STEP_MODIFIERS: Readonly<Record<CheckStep, number>> = { easy: -4, normal: 0, hard: 2, very_hard: 4, extreme: 6 }

export function register(registry: Registry): void {
  registry.addJudgmentCategory(CHECK_AGAINST, 'Ability or save of a check')
  registry.addProcedure(CHECK, check, undefined, {
    label: 'Check at a difficulty',
    inputs: pyDict<InputSpec>([['member', MEMBER], ['step', { type: 'string', label: 'Difficulty', choices: [...CHECK_STEPS], default: 'normal' }]]),
    judgmentCategories: [CHECK_AGAINST],
    starters: [REFEREE],
    outcomes: CHECK_OUTCOMES,
    rule: 'ose.ability_checks',
  })
  registry.addResponder('check_requested', checkResponder)
  registry.addProcedure('ose.ability_check', abilityCheck, CONFIRM, {
    label: 'Ability check',
    inputs: pyDict<InputSpec>([['member', MEMBER], ['ability', { type: 'string', label: 'Ability', choices: [...ABILITIES] }], ['modifier', MODIFIER]]),
    target: true,
    outcomes: CHECK_OUTCOMES,
    rule: 'ose.ability_checks',
    targetSource: scoreTarget('abilities', 'ability', (name, key) => `${name}'s ${key} score`),
  })
  registry.addProcedure('ose.saving_throw', savingThrow, CONFIRM, {
    label: 'Saving throw',
    inputs: pyDict<InputSpec>([['member', MEMBER], ['save', { type: 'string', label: 'Save', choices: [...SAVES] }], ['modifier', MODIFIER]]),
    target: true,
    outcomes: CHECK_OUTCOMES,
    rule: 'ose.saving_throws',
    targetSource: scoreTarget('saves', 'save', (name, key) => `${name}'s save vs ${key}`),
  })
}

type Inputs = { member: string; modifier: number; [key: string]: PyValue }

export const abilityCheck: CommandHandler = (state, command, ctx) => {
  const inputs = command.inputs as Inputs
  const target = command.target as { value: number }
  const who = member(state, inputs.member)
  return [rollUnder(ctx, 'ose.ability_check', inputs.modifier, target.value, (total) =>
    `${who.name} checks ${inputs.ability as string}: rolled ${total}, needs ${target.value} or less.`)]
}

export const savingThrow: CommandHandler = (state, command, ctx) => {
  const inputs = command.inputs as Inputs
  const target = command.target as { value: number }
  const who = member(state, inputs.member)
  return [rollOver(ctx, 'ose.saving_throw', inputs.modifier, target.value, (total) =>
    `${who.name} saves vs ${inputs.save as string}: rolled ${total}, needs ${target.value} or more.`)]
}

/** OSE optional rule: d20 plus `modifier` at or under `score` succeeds. A natural 1 always succeeds and a 20 always fails. */
function rollUnder(ctx: CommandContext, procedure: string, modifier: number, score: number, text: (total: number) => string): Event {
  const natural = ctx.dice.roll(1, 20)
  const total = natural + modifier
  const success = natural === 1 || (natural !== 20 && total <= score)
  const event = card(procedure, natural, total, success, '<=', score, text(total))
  if (natural === 1 || natural === 20) event.flags = [`natural ${natural}`]
  return event
}

/** d20 plus `modifier` at or over the save target `score` succeeds. */
function rollOver(ctx: CommandContext, procedure: string, modifier: number, score: number, text: (total: number) => string): Event {
  const natural = ctx.dice.roll(1, 20)
  const total = natural + modifier
  return card(procedure, natural, total, total >= score, '>=', score, text(total))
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

/** The answer to `check_requested`: a judgment call for the ability or save, which resumes `ose.check`. */
const checkResponder: Responder<EngineEvent<'check_requested'>> = (state, event) => {
  const { member: who, step, reason, source } = event
  return [askAgainst(state, { member: who, step, reason, source })]
}

/** Asks for the ability or save of `request` from those the member has; the answer resumes `ose.check`. */
function askAgainst(state: State, request: CheckRequest): Event {
  const who = member(state, request.member)
  const options = [
    ...ABILITIES.filter((a) => scoreOf(who, 'abilities', a) !== null),
    ...SAVES.filter((s) => scoreOf(who, 'saves', s) !== null).map((s) => `${SAVE_PREFIX}${s}`),
  ]
  if (!options.length) throw new IllegalActionError(`${who.name} has no ability scores or saves to check`)
  const asked = `Which ability or save does ${who.name} roll for this ${stepLabel(request.step)} check?`
  return judgmentRequest(CHECK_AGAINST, request.reason ? `${request.reason} ${asked}` : asked, {
    suggestion: options.includes('DEX') ? 'DEX' : options[0]!,
    reason: 'Dexterity covers most quick physical actions; pick a save when the danger calls for one.',
    options,
    data: { request: pyDict(Object.entries(request)) },
    resume: { procedure: CHECK, inputs: { member: request.member, step: request.step } },
  })
}

function scoreOf(who: Member, field: string, key: string): number | null {
  const value = pyGet((pyGet(who, field, null) ?? {}) as PyDict<PyValue>, key, null)
  return typeof value === 'number' ? value : null
}

function stepLabel(step: CheckStep): string {
  return step.replace('_', ' ')
}

/**
 * `ose.check`: with no judgment answer it asks for the ability or save. With one, it rolls the check at the step of
 * its request and broadcasts `check_resolved`. Started on its own, the request names `ose.check` as its source.
 */
export const check: CommandHandler = (state, command, ctx) => {
  const inputs = command.inputs as { member: string; step: CheckStep }
  const judgment = command.judgment as { answer: string; data: { request?: CheckRequest } } | undefined
  const request = judgment?.data.request ?? { member: inputs.member, step: inputs.step, reason: '', source: CHECK }
  if (judgment === undefined) return [askAgainst(state, request)]
  return rollCheck(state, request, judgment.answer, ctx)
}

function rollCheck(state: State, request: CheckRequest, against: string, ctx: CommandContext): Event[] {
  const who = member(state, request.member)
  const save = against.startsWith(SAVE_PREFIX) ? against.slice(SAVE_PREFIX.length) : null
  const score = save === null ? scoreOf(who, 'abilities', against) : scoreOf(who, 'saves', save)
  if (score === null) throw new IllegalActionError(`${who.name} has no ability or save '${against}'`)
  const modifier = STEP_MODIFIERS[request.step]
  if (modifier === undefined) throw new IllegalActionError(`a check step must be one of ${CHECK_STEPS.join(', ')}, got '${request.step}'`)
  const step = stepLabel(request.step)
  let event: Event
  if (save === null) {
    event = rollUnder(ctx, CHECK, modifier, score, (total) => `${who.name} checks ${against} (${step}): rolled ${total}, needs ${score} or less.`)
    event.target = { value: score, source: `${who.name}'s ${against} score`, compare: '<=' }
  } else {
    event = rollOver(ctx, CHECK, -modifier, score, (total) => `${who.name} saves vs ${save} (${step}): rolled ${total}, needs ${score} or more.`)
    event.target = { value: score, source: `${who.name}'s save vs ${save}`, compare: '>=' }
    event.rule = 'ose.saving_throws'
  }
  return [event, { type: 'check_resolved', request, outcome: event.outcome }]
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
    detail: `d20 ${natural}, modifier ${pySigned(total - natural)} = ${total} vs ${need}`,
    text: `${text} ${success ? 'Success' : 'Failure'}.`,
  }
}
