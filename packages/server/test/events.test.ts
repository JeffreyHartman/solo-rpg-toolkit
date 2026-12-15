/**
 * Tests for event declarations and responders (ADR 0014 as amended by ADR 0019), through `buildRegistry` and
 * `Engine.act`: every event is declared, a trigger runs on a broadcast event, and one responder answers a
 * one-responder event.
 */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Engine } from '../src/engine.ts'
import { PluginError } from '../src/errors.ts'
import { ENGINE_EVENTS, ONE_RESPONDER } from '../src/events.ts'
import { judgmentRequest } from '../src/judgment.ts'
import { pyDict } from '../src/python.ts'
import { buildRegistry, PLAYER, type Plugin, type PluginFactory, type Registry } from '../src/registry.ts'
import type { Event } from '../src/state.ts'
import { BUILTIN_PLUGINS, makeCampaign, reopen, tempFolder, testPlugin, type CampaignOptions } from './fixtures.ts'

/** Build a registry of one ruleset `owl` whose registration runs `register`. */
function owl(register: (registry: Registry, plugin: Plugin) => void): Registry {
  return buildRegistry(['owl'], { owl: () => testPlugin('owl', 'ruleset', register) })
}

/** An engine on a campaign whose plugins are `factories`, in that order. */
function engineOf(t: TestContext, factories: Record<string, PluginFactory>, options: CampaignOptions = {}): Engine {
  const root = makeCampaign(join(tempFolder(t), 'campaign'), { ...options, plugins: Object.keys(factories) })
  return reopen(root, undefined, factories)
}

function types(events: Event[]): string[] {
  return events.map((e) => e.type)
}

function refused(...parts: string[]): (e: unknown) => boolean {
  return (e) => e instanceof PluginError && parts.every((part) => e.message.includes(part))
}

test('a trigger on an undeclared event stops the campaign from opening', () => {
  assert.throws(() => owl((r) => r.addTrigger('owl.night', () => [])), refused("a trigger of 'owl'", "'owl.night'", 'not declared'))
  assert.throws(() => owl((r) => r.addTrigger('bat.night', () => [])), refused("a trigger of 'owl'", "'bat.night'", 'not declared'))
  assert.doesNotThrow(() => owl((r) => {
    r.addEvent('owl.night', 'broadcast', 'Night falls.')
    r.addTrigger('owl.night', () => [])
  }))
  assert.doesNotThrow(() => owl((r) => r.addTrigger('moved', () => [])))
})

test('a trigger on an engine event gets its declared fields, so a misspelled event or field fails the type check', () => {
  assert.doesNotThrow(() => owl((r) => r.addTrigger('moved', (_state, event) => {
    // @ts-expect-error `moved` has the field `from`, not `form`.
    return event.form === event.from ? [] : []
  })))
  // @ts-expect-error The engine declares `moved`, not `movd`, and a plugin event carries a prefix.
  assert.throws(() => owl((r) => r.addTrigger('movd', () => [])), refused("'movd'", 'not declared'))
})

test('a stocking trigger on an undeclared event stops the campaign from opening', () => {
  const burrow = () => testPlugin('burrow', 'module', (r, p) => r.addStocker(p, { 'burrow.night': () => [] }))

  assert.throws(() => buildRegistry(['burrow'], { burrow }), refused("a trigger of 'burrow'", "'burrow.night'", 'not declared'))
})

test('a responder on an undeclared event stops the campaign from opening', () => {
  assert.throws(() => owl((r) => r.addResponder('owl.question', () => [])), refused("a responder of 'owl'", "'owl.question'", 'not declared'))
  assert.doesNotThrow(() => owl((r) => {
    r.addEvent('owl.question', 'one-responder', 'Who asks?')
    r.addResponder('owl.question', () => [])
  }))
  assert.doesNotThrow(() => owl((r) => r.addResponder('encounter', () => [])))
})

test('a trigger on a one-responder event and a responder on a broadcast event stop the campaign from opening', () => {
  assert.throws(() => owl((r) => {
    r.addEvent('owl.question', 'one-responder', 'Who asks?')
    r.addTrigger('owl.question', () => [])
  }), refused("a trigger of 'owl'", "one-responder event 'owl.question'", 'addResponder'))
  assert.throws(() => owl((r) => {
    r.addEvent('owl.night', 'broadcast', 'Night falls.')
    r.addResponder('owl.night', () => [])
  }), refused("a responder of 'owl'", "broadcast event 'owl.night'", 'addTrigger'))
})

test('two responders on one event stop the campaign from opening, and the error names both plugins', () => {
  const answering = (name: string) => () => testPlugin(name, 'module', (r) => r.addResponder('encounter', () => []))

  assert.throws(
    () => buildRegistry(['owl', 'bat'], { owl: answering('owl'), bat: answering('bat') }),
    refused("'encounter'", 'two responders', "'owl'", "'bat'"),
  )
})

test('a command that emits an undeclared event fails, and the state does not change', (t) => {
  const engine = engineOf(t, {
    owl: () => testPlugin('owl', 'ruleset', (r) => {
      r.addCommand('owl.hoot', (state) => {
        state.party.members[0]!.name = 'Hooted'
        return [{ type: 'owl.hoot', text: 'Hoot.' }]
      }, [PLAYER])
    }),
  })

  assert.throws(() => engine.act({ type: 'owl.hoot' }), refused("'owl.hoot'", 'not declared'))
  assert.equal(engine.state().party.members[0]!.name, 'Brannoc')
})

test('a trigger that emits an undeclared event fails the command', (t) => {
  const engine = engineOf(t, {
    owl: () => testPlugin('owl', 'ruleset', (r) => {
      r.addEvent('owl.hoot', 'broadcast', 'The owl hoots.')
      r.addCommand('owl.hoot', () => [{ type: 'owl.hoot', text: 'Hoot.' }], [PLAYER])
      r.addTrigger('owl.hoot', () => [{ type: 'owl.echo', text: 'Echo.' }])
    }),
  })

  assert.throws(() => engine.act({ type: 'owl.hoot' }), refused("'owl.echo'", 'not declared'))
})

test('broadcast triggers run engine, then ruleset, then modules in campaign plugin order', (t) => {
  const hearing = (name: string, kind: Plugin['kind']) => () => testPlugin(name, kind, (r, p) => {
    r.addEvent(`${name}.heard`, 'broadcast', 'A plugin heard time pass.')
    r.addTrigger('time_passed', () => [{ type: `${name}.heard`, text: `${name} heard.` }])
    if (kind !== 'ruleset') return
    r.setTimeUnits(p, pyDict([['turn', { label: 'turn', seconds: 600 }]]))
    r.setLightSources(p, ['torch'], 'turn')
    r.addCommand(`${name}.wait`, (state, _command, ctx) => [ctx.passTime(state, 600)], [PLAYER])
  })
  const torch = { id: 'l1', source: 'torch', bearer: 'c1', remaining: { value: 1, max: 6 } }
  const engine = engineOf(
    t, { bat: hearing('bat', 'module'), owl: hearing('owl', 'ruleset'), mole: hearing('mole', 'module') }, { changes: { light: [torch] } },
  )

  assert.deepEqual(types(engine.act({ type: 'owl.wait' })), ['time_passed', 'light_out', 'owl.heard', 'bat.heard', 'mole.heard'])
})

test('the one-responder engine events are monster_turn, monster_decision, encounter, light_requested and check_requested', () => {
  const oneResponder = Object.entries(ENGINE_EVENTS).filter(([, spec]) => spec.kind === ONE_RESPONDER).map(([name]) => name)

  assert.deepEqual(oneResponder.sort(), ['check_requested', 'encounter', 'light_requested', 'monster_decision', 'monster_turn'])
})

test('a one-responder event with no responder makes the engine wake the Referee with a reason that names the event', (t) => {
  const engine = engineOf(t, {
    owl: () => testPlugin('owl', 'ruleset', (r) => {
      r.addCommand('owl.lurk', () => [{ type: 'encounter', cause: 'wandering', monsters: '2 bats', text: 'Bats!' }], [PLAYER])
    }),
  })

  const events = engine.act({ type: 'owl.lurk' })

  assert.deepEqual(types(events), ['encounter', 'wake'])
  assert.equal(events[1]!.reason, 'no plugin answers encounter: Bats!')
})

test('the responder of a one-responder event answers it, and no wake follows', (t) => {
  const engine = engineOf(t, {
    owl: () => testPlugin('owl', 'ruleset', (r) => {
      r.addEvent('owl.fight', 'broadcast', 'The owl fights.')
      r.addCommand('owl.lurk', () => [{ type: 'encounter', cause: 'wandering', monsters: '2 bats', text: 'Bats!' }], [PLAYER])
      r.addResponder('encounter', (_state, event) => [{ type: 'owl.fight', text: `The owl fights ${event.monsters}.` }])
    }),
  })

  assert.deepEqual(engine.act({ type: 'owl.lurk' }).map((e) => e.text), ['Bats!', 'The owl fights 2 bats.'])
})

for (const [what, register] of [
  ['trigger', (r: Registry) => r.addTrigger('owl.hoot', () => { throw new Error('the trigger breaks') })],
  ['responder', (r: Registry) => r.addResponder('encounter', () => { throw new Error('the responder breaks') })],
] as const) {
  test(`a ${what} that throws fails the command, and the state does not change`, (t) => {
    const engine = engineOf(t, {
      owl: () => testPlugin('owl', 'ruleset', (r) => {
        r.addEvent('owl.hoot', 'broadcast', 'The owl hoots.')
        r.addCommand('owl.hoot', (state) => {
          state.party.members[0]!.name = 'Hooted'
          return [{ type: 'owl.hoot', text: 'Hoot.' }, { type: 'encounter', cause: 'wandering', monsters: 'a bat', text: 'A bat!' }]
        }, [PLAYER])
        register(r)
      }),
    })

    assert.throws(() => engine.act({ type: 'owl.hoot' }), new RegExp(`the ${what} breaks`))
    assert.equal(engine.state().party.members[0]!.name, 'Brannoc')
  })
}

test("FlexTale's Simple AI answers monster_turn, so a second monster AI stops the campaign from opening", () => {
  const brute = () => testPlugin('brute', 'module', (r) => r.addResponder('monster_turn', () => []))

  assert.throws(
    () => buildRegistry(['ose', 'flextale', 'brute'], { ...BUILTIN_PLUGINS, brute }),
    refused("'monster_turn' has two responders: 'flextale' and 'brute'"),
  )
})

/** A ruleset `owl` whose responder on `check_requested` asks a judgment call that resumes the procedure `owl.roll`. */
function askingOwl(): PluginFactory {
  return () => testPlugin('owl', 'ruleset', (r) => {
    r.addJudgmentCategory('owl.pick', 'Pick a talon')
    r.addEvent('owl.rolled', 'broadcast', 'The owl rolled.')
    r.addProcedure('owl.roll', (_state, command) => {
      const judgment = command.judgment as { answer: string; data: { why: string } }
      return [{ type: 'owl.rolled', text: `Rolled ${(command.inputs as { who: string }).who} with ${judgment.answer} for ${judgment.data.why}.` }]
    }, 'auto', { judgmentCategories: ['owl.pick'], starters: ['referee'] })
    r.addCommand('owl.ask', () => [{ type: 'check_requested', member: 'c1', step: 'hard', reason: 'a trap', source: 'owl.ask' }], [PLAYER])
    r.addResponder('check_requested', (_state, event) => [judgmentRequest('owl.pick', 'Which talon?', {
      suggestion: 'left', reason: 'It is stronger.', options: ['left', 'right'], data: { why: event.reason },
      resume: { procedure: 'owl.roll', inputs: { who: event.member } },
    })])
  })
}

test('a responder that ends with a judgment request raises a judgment call, and the answer runs the procedure it names', (t) => {
  const engine = engineOf(t, { owl: askingOwl() })

  assert.deepEqual(types(engine.act({ type: 'owl.ask' })), ['check_requested', 'judgment_call'])
  const card = engine.state().judgments!.pending[0] as { id: string; options: string[] }
  assert.deepEqual(card.options, ['left', 'right'])

  const answered = engine.act({ type: 'answer_judgment', id: card.id, answer: 'right' })

  assert.deepEqual(answered.map((e) => e.text).slice(1), ['Rolled c1 with right for a trap.'])
})

test('a judgment request of a responder that the Referee owns runs the procedure at once with the suggestion', (t) => {
  const engine = engineOf(t, { owl: askingOwl() })
  engine.changeSetting('judgment', 'owl.pick', 'referee')

  const events = engine.act({ type: 'owl.ask' })

  assert.deepEqual(types(events), ['check_requested', 'judgment_decided', 'owl.rolled'])
  assert.equal(events[2]!.text, 'Rolled c1 with left for a trap.')
})
