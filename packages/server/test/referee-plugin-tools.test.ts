/**
 * Tests for the Referee tools that `RefereeTools` makes from the plugin commands that the Referee can start, and for
 * the description and inputs that `addCommand` needs for such a command (#189).
 */
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Engine } from '../src/engine.ts'
import { PluginError } from '../src/errors.ts'
import type { RefereeEvent, ToolResultEvent } from '../src/referee/events.ts'
import { Call, ScriptedReferee } from '../src/referee/scripted.ts'
import { RefereeTools } from '../src/referee/tools.ts'
import { PLAYER, REFEREE, type Registry } from '../src/registry.ts'
import { bareEngine, one } from './fixtures.ts'

const HOOT_INPUTS = {
  type: 'object',
  properties: { loudness: { type: 'string', description: 'soft or loud' } },
  required: ['loudness'],
}

const HOOT = { description: 'Hoot into the night, soft or loud.', inputs: HOOT_INPUTS }

/** An engine on the ruleset `bare` with the Referee command `bare.hoot` and the player command `bare.blink`. */
function owlEngine(t: TestContext): Engine {
  return bareEngine(t, {}, (registry) => {
    registry.addEvent('bare.hooted', 'broadcast', 'The owl hooted.')
    registry.addEvent('bare.blinked', 'broadcast', 'The owl blinked.')
    registry.addCommand('bare.hoot', (_state, command) => [{ type: 'bare.hooted', text: `A ${String(command.loudness)} hoot.` }], [REFEREE], HOOT)
    registry.addCommand('bare.blink', () => [{ type: 'bare.blinked', text: 'Blink.' }], [PLAYER])
  })
}

async function runTurn(engine: Engine, tool: string, input: Record<string, unknown>): Promise<ToolResultEvent> {
  const referee = new ScriptedReferee(engine, engine.paths, [[Call(tool, input)]])
  const events: RefereeEvent[] = []
  for await (const event of referee.turn('Go on.')) events.push(event)
  return one(events.filter((e): e is ToolResultEvent => e.type === 'tool_result'))
}

test('a plugin command that the referee starts is a referee tool with its description and input schema', (t) => {
  const engine = owlEngine(t)
  const tools = new RefereeTools(engine, engine.paths)

  const hoot = tools.engineToolList.find((tool) => tool.name === 'bare-hoot')

  assert.deepEqual([hoot?.description, hoot?.inputSchema], [HOOT.description, HOOT_INPUTS])
  assert.ok(tools.engineToolNames.includes('mcp__engine__bare-hoot'))
})

test('a command that only the player starts is no referee tool', (t) => {
  const engine = owlEngine(t)

  const names = new RefereeTools(engine, engine.paths).engineToolNames

  assert.deepEqual(names.filter((name) => name.includes('bare')), ['mcp__engine__bare-hoot'])
})

test('calling a plugin command tool runs the command as the referee', async (t) => {
  const engine = owlEngine(t)

  const result = await runTurn(engine, 'mcp__engine__bare-hoot', { loudness: 'soft' })

  assert.ok(result.ok, result.error)
  assert.deepEqual(result.events.map((e) => e.text), ['A soft hoot.'])
  assert.deepEqual(result.output, { events: result.events })
})

test('a plugin command tool shows its label in the chat', (t) => {
  const engine = bareEngine(t, {}, (registry) => {
    registry.addCommand('bare.hoot', () => [], [REFEREE], { ...HOOT, label: 'Hooting' })
  })

  assert.equal(new RefereeTools(engine, engine.paths).label('mcp__engine__bare-hoot', {}), 'Hooting')
})

/** Register the command `bare.hoot` that `register` adds, in a campaign of the ruleset `bare`. */
function register(t: TestContext, add: (registry: Registry) => void): () => Engine {
  return () => bareEngine(t, {}, add)
}

function refused(...parts: string[]): (e: unknown) => boolean {
  return (e) => e instanceof PluginError && parts.every((part) => e.message.includes(part))
}

test('a referee command with no description or inputs fails registration', (t) => {
  const hoot = (tool?: unknown) => register(t, (r) => r.addCommand('bare.hoot', () => [], [REFEREE], tool as never))

  assert.throws(hoot(), refused("command 'bare.hoot'", 'needs a description'))
  assert.throws(hoot({ description: '  ', inputs: HOOT_INPUTS }), refused('needs a description'))
  assert.throws(hoot({ description: HOOT.description }), refused('needs inputs'))
  assert.throws(hoot({ description: HOOT.description, inputs: { loudness: 'str' } }), refused('needs inputs'))
  assert.throws(hoot({ description: HOOT.description, inputs: { type: 'object', properties: { type: {} } } }), refused("input named 'type'"))
})

test('a command that both actors start needs a description and inputs too', (t) => {
  assert.throws(register(t, (r) => r.addCommand('bare.hoot', () => [])), refused("command 'bare.hoot'", 'needs a description'))
})

test('a referee command name has only lower-case letters, digits and _ after the prefix', (t) => {
  assert.throws(register(t, (r) => r.addCommand('bare.loud.hoot', () => [], [REFEREE], HOOT)), refused("command 'bare.loud.hoot'", 'only lower-case'))
  assert.throws(register(t, (r) => r.addCommand('bare.Hoot', () => [], [REFEREE], HOOT)), refused('only lower-case'))
})

test('a player command needs no description', (t) => {
  assert.doesNotThrow(register(t, (r) => r.addCommand('bare.blink', () => [], [PLAYER])))
})
