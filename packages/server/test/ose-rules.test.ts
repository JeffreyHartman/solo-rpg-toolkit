/**
 * Tests for the OSE optional rules that a campaign declares in its settings, through real campaign loading. Ported
 * from `tests/test_harness_ose_rules.py`.
 *
 * A Library-made OSE campaign uses Ascending Armour Class and Variable Weapon Damage. A campaign with no declaration
 * uses descending AC and the default damage die.
 */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { CampaignPaths, loadState, writeJson } from '../src/campaign.ts'
import type { Engine } from '../src/engine.ts'
import { Library } from '../src/library.ts'
import { ScriptedDice } from '../src/rng.ts'
import type { Event } from '../src/state.ts'
import { BUILTIN_PLUGINS, goblinFight, makeCampaign, reopen, tempFolder, TORCH_LIT, type NewMember } from './fixtures.ts'

const BRANNOC: NewMember = { name: 'Brannoc', class: 'Fighter', level: 1, hp: { value: 6, max: 6 }, ac_modifier: 4, abilities: { STR: 14 }, saves: {} }
// Initiative party 5, monsters 2. The attack d20 rolls 12. The damage d6 rolls 4.
const ROLLS = [5, 2, 12, 4]

function intoAFight(root: string): void {
  const paths = new CampaignPaths(root)
  const state = loadState(paths)
  state.party.members = [{ id: 'c1', ...BRANNOC }]
  Object.assign(state, TORCH_LIT)
  state.combat = goblinFight(state.active_map)
  writeJson(paths.state, state)
}

type Card = Event & { target: { source: string }; text: string; attacker: string; defender: string }

function attackCards(engine: Engine): Map<string, Card> {
  engine.act({ type: 'procedure', name: 'ose.initiative' }, 'referee')
  const events = engine.act({ type: 'procedure', name: 'ose.attack', inputs: { member: 'c1', monster: 'm1' } })
  return new Map(events.filter((e) => e.type === 'mechanics').map((e) => [e.procedure as string, e as Card]))
}

test('a new ose campaign uses ascending ac and variable weapon damage', (t) => {
  const library = new Library(join(tempFolder(t), 'campaigns'), BUILTIN_PLUGINS, () => new ScriptedDice([...ROLLS]))
  const campaignId = library.create('Delve', { ruleset: 'ose', modules: [] })
  intoAFight(join(library.root, campaignId))
  const [engine] = library.open(campaignId)

  const cards = attackCards(engine)

  assert.ok(cards.get('ose.attack')!.target.source.includes('ascending AC 13'))
  assert.ok(cards.get('ose.damage')!.text.includes('default'))
})

test('a campaign with no declaration uses descending ac and the default die', (t) => {
  const root = makeCampaign(join(tempFolder(t), 'campaign'), { plugins: ['ose'], party: [] })
  intoAFight(root)
  const engine = reopen(root, new ScriptedDice([...ROLLS]))

  const cards = attackCards(engine)

  assert.equal(cards.get('ose.attack')!.target.source, 'OSE attack throw: THAC0 19, STR +1 vs AC 6')
  assert.equal(cards.get('ose.attack')!.outcome, 'hit')
  assert.deepEqual([cards.get('ose.attack')!.attacker, cards.get('ose.attack')!.defender], ['Brannoc', 'goblin m1'])
  assert.ok(cards.get('ose.damage')!.dice === '1d6' && !cards.get('ose.damage')!.text.includes('default'))
})
