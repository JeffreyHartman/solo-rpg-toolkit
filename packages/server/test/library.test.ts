/** Tests for `Library`: list, create and open campaigns in one folder. Ported from `tests/test_harness_library.py`. */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { CampaignPaths, createCampaign, loadJson, STATE_VERSION } from '../src/campaign.ts'
import { CampaignFileError, PluginError } from '../src/errors.ts'
import { Library, type NewCampaignForm } from '../src/library.ts'
import { ScriptedDice } from '../src/rng.ts'
import type { State } from '../src/state.ts'
import { BUILTIN_PLUGINS, tempFolder, testPlugin } from './fixtures.ts'

const FIGHTER_ROLLS = [3, 3, 3, 4, 4, 4, 2, 2, 3, 5, 5, 4, 6, 5, 5, 3, 3, 4, 5, 3, 4, 4]

function library(t: TestContext): Library {
  const factories = { ...BUILTIN_PLUGINS, tomb: () => testPlugin('tomb', 'module') }
  return new Library(join(tempFolder(t), 'campaigns'), factories, () => new ScriptedDice([...FIGHTER_ROLLS]))
}

const ROLL_SCORES = { type: 'ose.roll_scores', method: '3d6' }
const CREATE_FIGHTER = { type: 'procedure', name: 'ose.create_character', inputs: { class: 'Fighter', character_name: 'Brannoc' } }

test('only installed plugins are offered by kind', (t) => {
  assert.deepEqual(library(t).installed(), { ruleset: ['ose'], module: ['flextale', 'mythic', 'tomb'] })
})

test('a new campaign has a vault a referee folder and an empty party', (t) => {
  const lib = library(t)
  const id = lib.create('Tomb Delve', { ruleset: 'ose', modules: ['flextale', 'tomb'] })

  const paths = new CampaignPaths(join(lib.root, id))
  assert.ok(statSync(paths.vault).isDirectory() && statSync(paths.referee).isDirectory() && statSync(paths.state).isFile())
  const [engine] = lib.open(id)
  assert.deepEqual(engine.state().party.members, [])
  assert.deepEqual(lib.campaigns(), [{ id, name: 'Tomb Delve', plugins: ['ose', 'flextale', 'tomb'], members: [], session: 1 }])
})

const WRONG_KINDS: NewCampaignForm[] = [
  { ruleset: 'flextale', modules: [] },
  { ruleset: 'ose', modules: ['ose'] },
  { ruleset: 'ose', modules: ['nope'] },
  { ruleset: 'nope', modules: [] },
]

for (const [index, args] of WRONG_KINDS.entries()) {
  test(`a plugin of the wrong kind or not installed is refused [args${index}]`, (t) => {
    const lib = library(t)

    assert.throws(() => lib.create('Bad', args), PluginError)

    assert.deepEqual(lib.campaigns(), [])
  })
}

test('a new campaign holds no map and offers no move', (t) => {
  const lib = library(t)
  const id = lib.create('Delve', { ruleset: 'ose', modules: ['flextale'] })

  const state = loadJson<State>(new CampaignPaths(join(lib.root, id)).state)
  assert.equal(state.version, STATE_VERSION)
  assert.deepEqual([state.maps, state.active_map], [{}, null])
  const [engine] = lib.open(id)
  assert.deepEqual(engine.availableActions(), [])
  assert.deepEqual(engine.routes(), {})
})

test('the premise from the form goes into the campaign note', (t) => {
  const lib = library(t)
  const id = lib.create('Delve', { ruleset: 'ose', modules: [], premise: 'Find the lost bell in the drowned abbey' })

  const note = readFileSync(join(new CampaignPaths(join(lib.root, id)).vault, '_Campaign.md'), 'utf8')
  assert.ok(note.includes('## Premise\n\nFind the lost bell in the drowned abbey\n'))
})

test('an empty premise leaves the premise for the referee to write', (t) => {
  const lib = library(t)
  const id = lib.create('Delve', { ruleset: 'ose', modules: [], premise: '  ' })

  const note = readFileSync(join(new CampaignPaths(join(lib.root, id)).vault, '_Campaign.md'), 'utf8')
  assert.ok(note.includes('## Premise\n\nNone yet.'))
})

test('a character made before the party is placed has a note with no position', (t) => {
  const lib = library(t)
  const [engine] = lib.open(lib.create('Delve', { ruleset: 'ose', modules: [] }))
  engine.act(ROLL_SCORES)

  engine.act(CREATE_FIGHTER)

  const vault = engine.paths.vault
  assert.ok(readFileSync(join(vault, 'Characters', 'Brannoc.md'), 'utf8').includes('> - Position: nowhere yet'))
  assert.ok(readFileSync(join(vault, 'State.md'), 'utf8').includes('Position: nowhere yet'))
})

test('two campaigns cannot share a name', (t) => {
  const lib = library(t)
  lib.create('Delve', { ruleset: 'ose', modules: [] })

  assert.throws(() => lib.create('delve', { ruleset: 'ose', modules: [] }), CampaignFileError)
})

test('a saved campaign opens where it stopped', (t) => {
  const lib = library(t)
  const id = lib.create('Delve', { ruleset: 'ose', modules: [] })
  const [engine] = lib.open(id)
  engine.act(ROLL_SCORES)
  engine.act(CREATE_FIGHTER)

  const [reopened] = lib.open(id)

  assert.deepEqual(reopened.state().party.members.map((m) => m.name), ['Brannoc'])
  const [listed] = lib.campaigns()
  assert.ok(listed && 'members' in listed)
  assert.deepEqual(listed.members, ['Brannoc'])
})

test('opening an unknown campaign is refused', (t) => {
  const lib = library(t)

  assert.throws(() => lib.open('missing'), CampaignFileError)
  assert.throws(() => lib.open('../escape'), CampaignFileError)
})

test('the fake test ruleset is not listed but a campaign can use it by name', (t) => {
  const lib = library(t)
  assert.ok(!lib.installed().ruleset.includes('fake'))

  const id = lib.create('Proof', { ruleset: 'fake', modules: [] })

  const [engine] = lib.open(id)
  assert.deepEqual(engine.fieldSpecs().member.map((f) => f.key), ['name', 'grit', 'pack', 'items'])
})

test('campaign.json that is not UTF-8 raises a campaign file error that names the file', (t) => {
  const file = join(tempFolder(t), 'campaign.json')
  writeFileSync(file, Buffer.from('{"name": "caf\xe9"}', 'latin1'))

  assert.throws(() => loadJson(file), new CampaignFileError(`not UTF-8 text: ${file}`))
})

test('a campaign id with a NUL byte names no campaign, as Path.exists reads it', (t) => {
  const lib = library(t)

  assert.throws(() => lib.open('a\0b'), new CampaignFileError("no campaign 'a\0b'"))
})

test('a .. after a symlink in a campaign path names the folder that the link leads to, as Path does', (t) => {
  const temp = realpathSync(tempFolder(t))
  mkdirSync(join(temp, 'real', 'sub'), { recursive: true })
  symlinkSync(join(temp, 'real', 'sub'), join(temp, 'lnk'))

  const root = createCampaign(`${temp}/lnk/../camp`, ['ose'], {})

  assert.equal(root, `${temp}/lnk/../camp`)
  assert.ok(existsSync(join(temp, 'real', 'camp', 'campaign.json')))
  assert.ok(existsSync(join(temp, 'real', 'camp', 'vault', 'Home.md')))
  assert.ok(!existsSync(join(temp, 'camp')))
})

test('a library root with a .. after a symlink creates and lists in the same folder', (t) => {
  const temp = realpathSync(tempFolder(t))
  mkdirSync(join(temp, 'real', 'sub'), { recursive: true })
  symlinkSync(join(temp, 'real', 'sub'), join(temp, 'lnk'))
  const lib = new Library(`${temp}/lnk/../camps`, { ...BUILTIN_PLUGINS }, () => new ScriptedDice([]))
  mkdirSync(join(temp, 'real', 'camps'))

  const id = lib.create('Tomb', { ruleset: 'ose', modules: [] })

  assert.ok(existsSync(join(temp, 'real', 'camps', id, 'campaign.json')))
  assert.deepEqual(lib.campaigns().map((c) => c.id), [id])
})

test('the folder name of a campaign at . is empty, as Path(".").name is', () => {
  assert.deepEqual([new CampaignPaths('.').name, new CampaignPaths('a/b').name], ['', 'b'])
})

const DAMAGED: [string, string | Buffer, RegExp][] = [
  ['text that is not JSON', '{ not json', /^invalid JSON in .*state\.json: /],
  ['bytes that are not UTF-8', Buffer.from([0x7b, 0xff, 0x7d]), /^not UTF-8 text: .*state\.json$/],
  ['no party', '{"version": 1}', /^no party in .*state\.json$/],
  ['an old save format', '{"party": {"members": []}, "session": 1}', /old one-map save format/],
]

for (const [damage, content, reason] of DAMAGED) {
  test(`a campaign whose state is damaged is listed with the reason and hides no other campaign [${damage}]`, (t) => {
    const lib = library(t)
    const bad = lib.create('Bad', { ruleset: 'ose', modules: [] })
    lib.create('Good', { ruleset: 'ose', modules: [] })
    writeFileSync(new CampaignPaths(join(lib.root, bad)).state, content)

    const [broken, good] = lib.campaigns()

    assert.deepEqual(good, { id: 'good', name: 'Good', plugins: ['ose'], members: [], session: 1 })
    assert.ok(broken && 'reason' in broken)
    assert.deepEqual([broken.id, broken.name], [bad, 'Bad'])
    assert.match(broken.reason, reason)
    assert.throws(() => lib.open(bad), { message: broken.reason })
  })
}

test('a campaign whose campaign.json is damaged is listed by its folder name', (t) => {
  const lib = library(t)
  const id = lib.create('Tomb Delve', { ruleset: 'ose', modules: [] })
  writeFileSync(new CampaignPaths(join(lib.root, id)).settings, '{ not json')

  const [broken] = lib.campaigns()

  assert.equal(broken?.name, 'tomb-delve')
  assert.ok('reason' in broken)
})
