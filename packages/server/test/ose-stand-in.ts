/**
 * A registry with the OSE procedures that the Python tests of proposals and judgment calls use: `ability_check`,
 * `saving_throw`, `search` and `listen`, and the `rules` judgment call category. Each handler takes its d20 or d6 from
 * `rolls`, in order, as `ScriptedDice` gives them.
 *
 * TODO(#155): replace this stand-in with the OSE plugin, which rolls with the campaign dice.
 */
import type { TestContext } from 'node:test'
import { join } from 'node:path'
import type { Engine } from '../src/engine.ts'
import { IllegalActionError } from '../src/errors.ts'
import { CONFIRM, Registry, type CommandHandler, type InputSpec } from '../src/registry.ts'
import type { Event, Member, State } from '../src/state.ts'
import { pyDict } from '../src/python.ts'
import { makeCampaign, openTestCampaign, tempFolder, TEST_RULES, type CampaignOptions } from './fixtures.ts'

export const ABILITIES = ['STR', 'INT', 'WIS', 'DEX', 'CON', 'CHA']
export const SAVES = ['death', 'wands', 'paralysis', 'breath', 'spells']

const MEMBER = { type: 'string', label: 'Character' }
const MODIFIER = { type: 'integer', label: 'Modifier added to the d20', default: 0 }

/** The party member called `name`, as `party.member` of Python finds it. */
function member(state: State, name: string): Member {
  const found = state.party.members.find((m) => m.name === name)
  if (found === undefined) throw new IllegalActionError(`no party member named '${name}'`)
  return found
}

/** The next scripted roll. Throws as `ScriptedDice` does when the script has run out. */
function roll(rolls: number[]): number {
  const next = rolls.shift()
  if (next === undefined) throw new Error('the scripted dice ran out')
  return next
}

function card(procedure: string, natural: number, total: number, success: boolean, compare: string, text: string): Event {
  return {
    type: 'mechanics',
    procedure,
    outcome: success ? 'success' : 'failure',
    dice: 'd20',
    rolls: [natural],
    total,
    target: { compare },
    text: `${text} ${success ? 'Success' : 'Failure'}.`,
  }
}

function inputsAndTarget(command: Record<string, unknown>): [Record<string, unknown>, { value: number }] {
  return [command.inputs as Record<string, unknown>, command.target as { value: number }]
}

function scoreTarget(fieldName: string, inputName: string, source: (name: string, key: string) => string) {
  return (state: State, inputs: Record<string, unknown>) => {
    const found = member(state, inputs.member as string)
    const key = inputs[inputName] as string
    const value = (found[fieldName] as Record<string, number> | undefined)?.[key]
    return value === undefined ? null : { value, source: source(found.name, key) }
  }
}

// The outcomes of `checks.py` and `dungeon_turn.py`.
const CHECK_OUTCOMES = [{ id: 'success', label: 'Success', tone: 'good' }, { id: 'failure', label: 'Failure', tone: 'bad' }]
const SEARCH_OUTCOMES = [{ id: 'found', label: 'Found', tone: 'good' }, { id: 'nothing', label: 'Nothing found', tone: 'mixed' }]
const LISTEN_OUTCOMES = [{ id: 'heard', label: 'A sound', tone: 'good' }, { id: 'nothing', label: 'Nothing heard', tone: 'mixed' }]

/** The stand-in registry. `rolls` is the scripted dice, which the handlers take from in order. */
export function oseRegistry(rolls: number[] = []): Registry {
  const registry = new Registry()
  registry.addRules(TEST_RULES)
  const abilityCheck: CommandHandler = (state, command) => {
    const [inputs, target] = inputsAndTarget(command)
    const who = member(state, inputs.member as string)
    const natural = roll(rolls)
    const total = natural + (inputs.modifier as number)
    const success = natural === 1 || (natural !== 20 && total <= target.value)
    const event = card('ability_check', natural, total, success, '<=',
      `${who.name} checks ${inputs.ability as string}: rolled ${total}, needs ${target.value} or less.`)
    if (natural === 1 || natural === 20) event.flags = [`natural ${natural}`]
    return [event]
  }
  const savingThrow: CommandHandler = (state, command) => {
    const [inputs, target] = inputsAndTarget(command)
    const who = member(state, inputs.member as string)
    const natural = roll(rolls)
    const total = natural + (inputs.modifier as number)
    return [card('saving_throw', natural, total, total >= target.value, '>=',
      `${who.name} saves vs ${inputs.save as string}: rolled ${total}, needs ${target.value} or more.`)]
  }
  registry.addJudgmentCategory('rules', 'Rules the OSE book leaves open')
  registry.addProcedure('ability_check', abilityCheck, CONFIRM, {
    label: 'Ability check',
    inputs: pyDict<InputSpec>([['member', MEMBER], ['ability', { type: 'string', label: 'Ability', choices: ABILITIES }], ['modifier', MODIFIER]]),
    target: true,
    outcomes: CHECK_OUTCOMES,
    rule: 'test.rule',
  })
  registry.addTargetSource('ability_check', scoreTarget('abilities', 'ability', (name, key) => `${name}'s ${key} score`))
  registry.addProcedure('saving_throw', savingThrow, CONFIRM, {
    label: 'Saving throw',
    inputs: pyDict<InputSpec>([['member', MEMBER], ['save', { type: 'string', label: 'Save', choices: SAVES }], ['modifier', MODIFIER]]),
    target: true,
    outcomes: CHECK_OUTCOMES,
    rule: 'test.rule',
  })
  registry.addTargetSource('saving_throw', scoreTarget('saves', 'save', (name, key) => `${name}'s save vs ${key}`))
  registry.addProcedure('search', () => {
    const rolled = roll(rolls)
    return [
      { type: 'mechanics', procedure: 'search', outcome: rolled === 1 ? 'found' : 'nothing', rolls: [rolled], text: 'The party searches.' },
      { type: 'turn', text: 'A turn passes.' },
    ]
  }, undefined, { label: 'Search for secret doors', outcomes: SEARCH_OUTCOMES, rule: 'test.rule' })
  registry.addProcedure('listen', () => [{ type: 'mechanics', procedure: 'listen', outcome: 'nothing', text: 'The party listens.' }], undefined, {
    label: 'Listen at the door',
    outcomes: LISTEN_OUTCOMES,
    rule: 'test.rule',
  })
  return registry
}

/** An engine on a `makeCampaign` campaign in a temp folder of `t`, with the stand-in registry and `rolls`. */
export function oseEngine(t: TestContext, rolls: number[] = [], options: CampaignOptions = {}, name = 'ose'): Engine {
  return openTestCampaign(makeCampaign(join(tempFolder(t), name), options), oseRegistry(rolls))
}
