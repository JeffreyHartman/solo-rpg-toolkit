/**
 * Tests for the `read_rule` engine tool (ADR 0008). Ported from `tests/test_harness_referee_rules.py`.
 *
 * Every rule file here is synthetic text that the test writes.
 */
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Engine } from '../src/engine.ts'
import type { RefereeEvent, ToolResultEvent } from '../src/referee/events.ts'
import { Call, ScriptedReferee } from '../src/referee/scripted.ts'
import { systemPrompt } from '../src/referee/sdk.ts'
import { ScriptedDice } from '../src/rng.ts'
import { makeCampaign, one, refereeTurn, reopen, tempFolder } from './fixtures.ts'

type ToolStartEvent = Extract<RefereeEvent, { type: 'tool_start' }>

const FAKE_BOOK = '# Fake Rules\n\n## Pushing On\n\nA synthetic rule: roll a d6.\n\n## Resting\n\nAnother rule.\n'

function fakeEngine(temp: string, rulesDir: string | null): Engine {
  const root = makeCampaign(join(temp, 'c'), { plugins: ['fake'], party: [{ name: 'Wren' }] })
  return reopen(root, new ScriptedDice([]), {}, rulesDir)
}

async function readRule(temp: string, rulesDir: string | null, key: string): Promise<[Engine, ToolStartEvent, ToolResultEvent]> {
  const engine = fakeEngine(temp, rulesDir)
  const referee = new ScriptedReferee(engine, engine.paths, [[Call('mcp__engine__read_rule', { key })]])
  const events: RefereeEvent[] = []
  for await (const event of referee.turn('Can Wren push on?')) events.push(event)
  const [start, result] = events
  assert.ok(start?.type === 'tool_start' && result?.type === 'tool_result')
  return [engine, start, result]
}

test('read rule returns the page that the panel shows', async (t) => {
  const temp = tempFolder(t)
  const library = join(temp, 'rules')
  mkdirSync(join(library, 'fake'), { recursive: true })
  writeFileSync(join(library, 'fake', 'fake.md'), FAKE_BOOK)

  const [engine, start, result] = await readRule(temp, library, 'fake.push')

  assert.equal(start.label, 'Reading the rule Pushing On')
  assert.ok(result.ok)
  assert.deepEqual(result.output, engine.rulePage('fake.push'))
  assert.equal((result.output as { text: string }).text, '## Pushing On\n\nA synthetic rule: roll a d6.')
  assert.deepEqual(result.events, [])
})

test('read rule with no local text says so and names the book', async (t) => {
  const [, , result] = await readRule(tempFolder(t), null, 'fake.push')

  const output = result.output as Record<string, unknown>
  assert.equal(output.text, null)
  assert.equal(output.message, 'No local text. See the book.')
  assert.equal(output.pages, '3')
})

test('read rule with an unknown key fails with a clear message', async (t) => {
  const [, start, result] = await readRule(tempFolder(t), null, 'fake.nothing')

  assert.equal(start.label, 'Reading the rule fake.nothing')
  assert.equal(result.ok, false)
  assert.ok(result.error!.includes("no rule 'fake.nothing'"))
})

test('the system prompt lists each rule key with its title and the link form', (t) => {
  const engine = fakeEngine(tempFolder(t), null)

  const prompt = systemPrompt([], engine.paths, engine.ruleCitations())

  assert.ok(prompt.includes('- fake.push: Pushing On (Fake Rules, p. 3)'))
  assert.ok(prompt.includes('- toolkit.edit: Referee edit (Solo RPG Toolkit, no page)'))
  assert.ok(prompt.includes('[[rule:<key>]]'))
  assert.ok(prompt.includes('mcp__engine__read_rule'))
})

/** Invented text under the headings of the Adventures booklet, which repeats four of them. */
const FAKE_ADVENTURES = `<!-- page 8 -->

# Damage, Healing, and Death

Fake damage.

## Healing

Fake healing.

<!-- page 17 -->

# Wilderness Adventuring

## Surprise

Fake wilderness surprise.

<!-- page 20 -->

# Encounters

Fake sequence.

## Surprise

Fake surprise.

## Encounter Distance

Fake distance.

<!-- page 21 -->

## Actions

### Monster Reaction Roll

Fake reactions.

<!-- page 22 -->

# Evasion and Pursuit

Fake evasion.

<!-- page 23 -->

Fake pursuit.

<!-- page 44 -->

# Awarding XP

Fake awards.

<!-- page 54 -->

# Encounters

## Encounter Distance

Fake summary.

# Referee Reference

## Healing

Fake healing summary.
`

const FAKE_CHARACTERS = `<!-- page 30 -->

# Thief

Fake thief.

## Thief Skills

Fake skills.

<!-- page 32 -->

# Experience

Fake experience.

## Levelling Up

Fake levels.
`

const OPENED: [key: string, text: string, pages: string][] = [
  ['ose.natural_healing', '## Healing\n\nFake healing.', '8'],
  ['ose.encounters', '# Encounters\n\nFake sequence.', '20-21'],
  ['ose.surprise', '## Surprise\n\nFake surprise.', '20'],
  ['ose.encounter_distance', '## Encounter Distance\n\nFake distance.', '20'],
  ['ose.monster_reactions', '### Monster Reaction Roll\n\nFake reactions.', '21'],
  ['ose.evasion', '# Evasion and Pursuit\n\nFake evasion.\n\nFake pursuit.', '22-23'],
  ['ose.awarding_xp', '# Awarding XP\n\nFake awards.', '44'],
  ['ose.thief_skills', '## Thief Skills\n\nFake skills.', '30'],
  ['ose.gaining_levels', '## Levelling Up\n\nFake levels.', '32'],
]
for (const [key, text, pages] of OPENED) {
  test(`read rule opens ${key} in the booklet`, async (t) => {
    const root = tempFolder(t)
    mkdirSync(join(root, 'rules', 'ose'), { recursive: true })
    writeFileSync(join(root, 'rules', 'ose', 'adventures.md'), FAKE_ADVENTURES)
    writeFileSync(join(root, 'rules', 'ose', 'characters.md'), FAKE_CHARACTERS)
    const engine = reopen(makeCampaign(join(root, 'campaign'), { plugins: ['ose'] }), new ScriptedDice([]), {}, join(root, 'rules'))

    const page = one(await refereeTurn(engine, Call('mcp__engine__read_rule', { key }))).output as { text: string; pages: string }

    assert.ok(page.text.startsWith(text), page.text)
    assert.equal(page.pages, pages)
  })
}
