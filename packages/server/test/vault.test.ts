/**
 * Tests for the campaign vault: the layout `createCampaign` writes, the engine's mechanical block in character notes,
 * and the Referee's records through `ScriptedReferee`. Ported from `tests/test_harness_vault.py`.
 */
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { test, type TestContext } from 'node:test'
import { CampaignPaths, createCampaign, loadState } from '../src/campaign.ts'
import { isRelativeTo } from '../src/rulebook.ts'
import { pyResolve, UnicodeDecodeError, type PyValue } from '../src/python.ts'
import type { ToolResultEvent } from '../src/referee/events.ts'
import { Call, ScriptedReferee, type Step } from '../src/referee/scripted.ts'
import { characterNote, createVault, renameCharacterNote, writeCharacterNotes } from '../src/vault.ts'
import { HAND_MADE_MAP, NO_WANDERING_PLUGINS, reopen as reopenWith, tempFolder, one } from './fixtures.ts'

/** `open_engine` of `harness_fixtures.py`: the shipped plugins, OSE with no wandering checks, and no dice. */
const reopen = (root: string) => reopenWith(root, undefined, NO_WANDERING_PLUGINS)

const FOLDERS = ['Characters', 'NPCs', 'Locations', 'Threads', 'Lore & World', 'Sessions', 'Sessions/Raw']

/** `make_campaign` of `harness_fixtures.py`: an OSE campaign with Brannoc at the gate, made by `createCampaign`. */
function makeCampaign(t: TestContext, party: Record<string, PyValue>[] = [{ name: 'Brannoc' }]): string {
  return createCampaign(join(tempFolder(t), 'campaign'), ['ose'], { mapData: HAND_MADE_MAP, start: 'gate', party })
}

function frontmatter(note: string): Record<string, string> {
  const text = readFileSync(note, 'utf8')
  assert.ok(text.startsWith('---\n'), `${note} has no frontmatter`)
  const block = text.split('---\n')[1]!
  const pairs = block.split('\n').filter((line) => line.includes(': ')).map((line) => {
    const at = line.indexOf(': ')
    return [line.slice(0, at), line.slice(at + 2)]
  })
  return Object.fromEntries(pairs) as Record<string, string>
}

function markdownUnder(folder: string): string[] {
  const found: string[] = []
  for (const name of readdirSync(folder)) {
    const path = join(folder, name)
    if (statSync(path).isDirectory()) found.push(...markdownUnder(path))
    else if (name.endsWith('.md')) found.push(path)
  }
  return found
}

/** Each wikilink that Obsidian could not resolve, by vault path or by note name. Obsidian does not link inside inline code. */
function unresolvedLinks(vault: string): string[] {
  const files = markdownUnder(vault)
  const notes = files.map((p) => relative(vault, p).split(sep).join('/').replace(/\.md$/, ''))
  const names = new Set(notes.map((n) => n.slice(n.lastIndexOf('/') + 1)))
  const missing: string[] = []
  for (const note of files) {
    const text = readFileSync(note, 'utf8').replace(/`[^`]*`/g, '')
    for (const [, target] of text.matchAll(/\[\[([^\]|#]+)/g)) {
      if (!notes.includes(target!) && !names.has(target!)) missing.push(`${relative(vault, note)} -> ${target}`)
    }
  }
  return missing
}

test('a new campaign has the vault layout with an index in each folder', (t) => {
  const paths = new CampaignPaths(makeCampaign(t))

  for (const note of ['Home.md', '_Campaign.md', 'Conventions.md']) assert.ok(frontmatter(join(paths.vault, note)).type)
  for (const folder of FOLDERS) assert.equal(frontmatter(join(paths.vault, folder, '_index.md')).type, 'index')
  assert.ok(statSync(paths.referee).isDirectory())
  assert.ok(!isRelativeTo(pyResolve(paths.referee), pyResolve(paths.vault)))
})

test('every wikilink in a new vault resolves', (t) => {
  const paths = new CampaignPaths(makeCampaign(t))

  assert.deepEqual(unresolvedLinks(paths.vault), [])
})

test('creating the vault again keeps the notes the owner wrote', (t) => {
  const paths = new CampaignPaths(makeCampaign(t))
  writeFileSync(join(paths.vault, 'Home.md'), 'my own home page')

  createVault(paths, 'Again', ['ose'])

  assert.equal(readFileSync(join(paths.vault, 'Home.md'), 'utf8'), 'my own home page')
})

function mechanicalBlock(note: string): string {
  const text = readFileSync(note, 'utf8')
  assert.equal(text.split('%% engine:begin %%').length, 2)
  assert.equal(text.split('%% engine:end %%').length, 2)
  return text.split('%% engine:begin %%')[1]!.split('%% engine:end %%')[0]!
}

function makeFighterCampaign(t: TestContext): string {
  return makeCampaign(t, [{ name: 'Brannoc', class: 'Fighter', hp: 6, ac: 4 }])
}

test('each party member has a character note with a mechanical block', (t) => {
  const paths = new CampaignPaths(makeFighterCampaign(t))
  const note = join(paths.vault, 'Characters', 'Brannoc.md')

  assert.equal(frontmatter(note).type, 'character')
  const block = mechanicalBlock(note)
  assert.ok(block.includes('- hp: 6') && block.includes('- ac: 4') && block.includes('- class: Fighter'))
  assert.ok(block.includes('Position: Gatehouse'))
  assert.ok(readFileSync(join(paths.vault, 'Characters', '_index.md'), 'utf8').includes('[[Brannoc]]'))
  assert.deepEqual(unresolvedLinks(paths.vault), [])
})

test('the mechanical block follows the engine and the story around it stays', (t) => {
  const campaign = makeFighterCampaign(t)
  const note = join(new CampaignPaths(campaign).vault, 'Characters', 'Brannoc.md')
  writeFileSync(note, readFileSync(note, 'utf8') + '\nBrannoc swore an oath at the gate.\n')
  const engine = reopen(campaign)

  engine.act({ type: 'move', to: 'hall' })

  assert.ok(mechanicalBlock(note).includes('Position: Long Hall'))
  assert.ok(!readFileSync(note, 'utf8').includes('Position: Gatehouse'))
  assert.ok(readFileSync(note, 'utf8').includes('Brannoc swore an oath at the gate.'))
})

test("the mechanical block prints each field from the ruleset's field specs", (t) => {
  const campaign = makeCampaign(t, [{
    name: 'Brannoc', class: 'Fighter', hp: { value: 7, max: 9 }, ac_modifier: 5, abilities: { STR: 14, INT: 9 }, oath: 'the gate',
  }])
  const note = join(new CampaignPaths(campaign).vault, 'Characters', 'Brannoc.md')

  reopen(campaign).act({ type: 'move', to: 'hall' })

  const lines = mechanicalBlock(note).split('\n').filter((line) => line.startsWith('> - ')).map((line) => line.slice(4))
  assert.deepEqual(lines, [
    'Position: Long Hall',
    'Name: Brannoc',
    'Class: Fighter',
    'Next level at: 2000',
    'Hit points: 7/9',
    'Armour class: 4',
    'AC modifier: 5',
    'THAC0: 19',
    'Ability scores: STR 14, INT 9',
    'Saving throw targets: Death 12, Wands 13, Paralysis 14, Breath 15, Spells 16',
    'Hit die: d8',
    'Coins: 0 cp, 0 sp, 0 ep, 0 gp, 0 pp',
    'Items: none',
    'oath: the gate',
  ])
})

async function resultsOf(campaign: string, ...calls: Step[]): Promise<ToolResultEvent[]> {
  const referee = new ScriptedReferee(reopen(campaign), new CampaignPaths(campaign), [calls])
  const results: ToolResultEvent[] = []
  for await (const event of referee.turn('I look around.')) if (event.type === 'tool_result') results.push(event)
  return results
}

function edit(old: string, new_: string, extra: Record<string, unknown> = {}): Step {
  return Call('Edit', { file_path: 'Characters/Brannoc.md', old_string: old, new_string: new_, ...extra })
}

function write(content: string, filePath = 'Characters/Brannoc.md'): Step {
  return Call('Write', { file_path: filePath, content })
}

const BLOCK_CHANGES: [string, (text: string) => Step][] = [
  ['edit inside the block', () => edit('hp: 6', 'hp: 60')],
  ['edit across a marker', () => edit('# Brannoc\n\n%% engine:begin %%', '# Brannoc')],
  ['edit that adds a marker', () => edit('## Goals', '## Goals\n%% engine:end %%')],
  ['replace_all that reaches the block', () => edit('6', '60', { replace_all: true })],
  ['write without the block', () => write('# Brannoc\n\nA new life.\n')],
  ['write with a changed block', (text) => write(text.replace('hp: 6', 'hp: 60'))],
  ['write a second block', (text) => write(text + '\n%% engine:begin %%\nHp: 60\n%% engine:end %%\n')],
  ['write a forged block in a new note', () => write('%% engine:begin %%\nHp: 60\n%% engine:end %%\n', 'Characters/Twin.md')],
]

for (const [id, change] of BLOCK_CHANGES) {
  test(`the referee cannot change the mechanical block [${id}]`, async (t) => {
    const campaign = makeFighterCampaign(t)
    const note = join(new CampaignPaths(campaign).vault, 'Characters', 'Brannoc.md')
    const before = readFileSync(note, 'utf8')

    const [result, ...rest] = await resultsOf(campaign, change(before))

    assert.equal(rest.length, 0)
    assert.equal(result!.denied, true)
    assert.ok(result!.error!.includes('engine'))
    assert.equal(readFileSync(note, 'utf8'), before)
    assert.ok(!existsSync(join(note, '..', 'Twin.md')))
  })
}

test('the referee cannot build a marker from pieces', async (t) => {
  const campaign = makeFighterCampaign(t)
  const twin = join(new CampaignPaths(campaign).vault, 'Characters', 'Twin.md')
  const note = join(new CampaignPaths(campaign).vault, 'Characters', 'Brannoc.md')
  const before = readFileSync(note, 'utf8')

  const results = await resultsOf(
    campaign,
    write('%% engine:begin %\nHp: 60\n%% engine:end %\n', 'Characters/Twin.md'),
    Call('Edit', { file_path: 'Characters/Twin.md', old_string: 'begin %\n', new_string: 'begin %%\n' }),
    Call('Edit', { file_path: 'Characters/Twin.md', old_string: 'end %\n', new_string: 'end %%\n' }),
    edit('# Brannoc\n', '# Brannoc\n%% engine:begi\n'),
    edit('engine:begi\n', 'engine:begin %%\nHp: 60\n'),
  )

  assert.deepEqual(results.map((r) => r.ok), [true, false, false, true, false])
  assert.ok(!readFileSync(twin, 'utf8').includes('%% engine:end %%'))
  assert.equal(readFileSync(note, 'utf8').split('%% engine:begin %%').length, 2)
  assert.ok(before.includes(mechanicalBlock(note)))
})

test('the referee can edit the story around the mechanical block', async (t) => {
  const campaign = makeFighterCampaign(t)
  const note = join(new CampaignPaths(campaign).vault, 'Characters', 'Brannoc.md')
  const block = mechanicalBlock(note)

  const edited = one(await resultsOf(campaign, edit('## Backstory\n', "## Backstory\n\nA miller's son from the hills.\n")))
  const written = one(await resultsOf(campaign, write(readFileSync(note, 'utf8').replace('## Goals\n', '## Goals\n\nFind his brother.\n'))))

  assert.ok(edited.ok === true && written.ok === true)
  assert.ok(readFileSync(note, 'utf8').includes("A miller's son from the hills."))
  assert.ok(readFileSync(note, 'utf8').includes('Find his brother.'))
  assert.equal(mechanicalBlock(note), block)
})

test('a turn that meets an npc writes the record and updates the index', async (t) => {
  const campaign = makeCampaign(t)
  const vault = new CampaignPaths(campaign).vault
  const index = join(vault, 'NPCs', '_index.md')
  const record =
    '---\nname: Old Mag\ntype: npc\nstatus: alive\nmet: Session 001\ndisposition: friendly\n---\n' +
    '# Old Mag\n\nSells rope to [[Brannoc]] at the gate.\n'

  const results = await resultsOf(
    campaign,
    Call('Read', { file_path: 'Conventions.md' }),
    Call('Write', { file_path: 'NPCs/Old Mag.md', content: record }),
    Call('Write', { file_path: 'NPCs/_index.md', content: readFileSync(index, 'utf8') + '- [[Old Mag]] - rope seller\n' }),
  )

  assert.deepEqual(results.map((r) => r.ok), [true, true, true])
  assert.equal(frontmatter(join(vault, 'NPCs', 'Old Mag.md')).type, 'npc')
  assert.ok(readFileSync(index, 'utf8').includes('- [[Old Mag]] - rope seller'))
  assert.deepEqual(unresolvedLinks(vault), [])
})

test('the raw log index links each session log', (t) => {
  const campaign = makeCampaign(t)
  const engine = reopen(campaign)

  engine.act({ type: 'move', to: 'hall' })
  engine.act({ type: 'move', to: 'gate' })

  const vault = new CampaignPaths(campaign).vault
  const index = readFileSync(join(vault, 'Sessions', 'Raw', '_index.md'), 'utf8')
  assert.equal(index.split('[[Sessions/Raw/Session 001|Session 001]]').length, 2)
  assert.deepEqual(unresolvedLinks(vault), [])
})

test('a name with path or yaml characters still gets a linked character note', (t) => {
  const vault = new CampaignPaths(makeCampaign(t, [{ name: 'Mag: of/Rope' }])).vault

  const note = join(vault, 'Characters', 'Mag- of-Rope.md')
  assert.equal(frontmatter(note).name, '"Mag: of/Rope"')
  assert.deepEqual(unresolvedLinks(vault), [])
})

for (const name of ['Cash $$ Money', 'A $& B', 'A $` B', "A $' B", 'A $1 B']) {
  test(`a rename keeps the dollar patterns of the new name as text [${name}]`, (t) => {
    const paths = new CampaignPaths(makeCampaign(t))

    renameCharacterNote(paths, 'Brannoc', name)

    const index = readFileSync(join(paths.vault, 'Characters', '_index.md'), 'utf8')
    assert.ok(index.includes(`- [[${name}]]\n`), index)
    assert.ok(!index.includes('[[Brannoc]]'), index)
  })
}

test('a character note that is not UTF-8 is refused and keeps its bytes', (t) => {
  const paths = new CampaignPaths(makeCampaign(t))
  const note = characterNote(paths, 'Brannoc')
  const latin1 = Buffer.from('Brannoc fears caf\xe9s.\n', 'latin1')
  writeFileSync(note, latin1)

  assert.throws(() => writeCharacterNotes(paths, loadState(paths)), UnicodeDecodeError)

  assert.deepEqual(readFileSync(note), latin1)
})

test('an index that is not UTF-8 is refused by a rename and keeps its bytes', (t) => {
  const paths = new CampaignPaths(makeCampaign(t))
  const index = join(paths.vault, 'Characters', '_index.md')
  const latin1 = Buffer.from('- [[Brannoc]]\n- caf\xe9\n', 'latin1')
  writeFileSync(index, latin1)

  assert.throws(() => renameCharacterNote(paths, 'Brannoc', 'Brann'), UnicodeDecodeError)

  assert.deepEqual(readFileSync(index), latin1)
})
