/**
 * The fake test ruleset, ported from `plugins/fake.py`: the smallest ruleset that proves the web app draws a
 * character sheet and a card from plugin data alone.
 *
 * It is left out of the plugin lists of the Main menu, and a campaign uses it by its name, `fake`. `FakeImporter` is
 * its book importer for the Books screen, shown only when `solo-harness serve --test-importers` asks for hidden
 * importers.
 */
import type { BookCheck, BookStatus, FoundBook } from '@solo-rpg/shared/protocol'
import { closeSync, mkdirSync, openSync, readSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import { statusOfFiles, type BookImporter, type ImportReport, type Progress } from '../books.ts'
import { IllegalActionError } from '../errors.ts'
import { isFile } from '../files.ts'
import { pyDict, pyItem, pyPath, pyStrip, type PyDict, type PyValue } from '../python.ts'
import { addMember, member } from '../party.ts'
import { AUTO, type CommandContext, type Plugin, type Registry } from '../registry.ts'
import { type FieldSpecData } from '../fields.ts'
import type { RuleSpecData } from '../rules.ts'
import type { Event, State } from '../state.ts'

const MEMBER_FIELDS: PyDict<FieldSpecData> = pyDict([
  ['name', { type: 'string', label: 'Name', edit: 'free' }],
  ['grit', {
    type: 'track', label: 'Grit', edit: 'correction', card: true, min: 0,
    roll: { procedure: 'fake.push', member: 'member' },
  }],
  ['pack', {
    type: 'list', label: 'Pack', edit: 'correction', row_key: 'name',
    fields: pyDict<FieldSpecData>([
      ['name', { type: 'string', label: 'Item' }],
      ['count', { type: 'integer', label: 'Count' }],
      ['wear', { type: 'track', label: 'Wear', min: 0 }],
    ]),
  }],
])

const PUSH_OUTCOMES = [
  { id: 'strong', label: 'Strong hit', tone: 'good' },
  { id: 'weak', label: 'Weak hit', tone: 'mixed' },
  { id: 'miss', label: 'Miss', tone: 'bad' },
]
const LABELS: Record<string, string> = { strong: 'Strong hit', weak: 'Weak hit', miss: 'Miss' }
const PUSH_RANGES = [
  { outcome: 'strong', min: 5, max: 6 },
  { outcome: 'weak', min: 3, max: 4 },
  { outcome: 'miss', min: 1, max: 2 },
]

/** One rule index entry. No book exists; the rules library of a test holds a synthetic `fake.md`. */
const RULES: PyDict<RuleSpecData> = pyDict([
  ['fake.push', { book: 'Fake Rules', section: 'Pushing On', pages: '3', file: 'fake.md', heading: 'Pushing On' }],
])

export class FakeRuleset implements Plugin {
  readonly name = 'fake'
  readonly kind = 'ruleset' as const
  readonly hidden = true

  register(registry: Registry): void {
    registry.addRules(RULES)
    registry.addMemberFields(this, MEMBER_FIELDS)
    registry.addProcedure('fake.make_character', makeCharacter, AUTO, {
      label: 'Make a character',
      inputs: pyDict([['character_name', { type: 'string', label: 'Name' }]]),
    })
    registry.setCreationProcedure(this, 'fake.make_character')
    registry.addProcedure('fake.push', push, AUTO, {
      label: 'Push on',
      inputs: pyDict([['member', { type: 'member', label: 'Character' }]]),
      outcomes: PUSH_OUTCOMES,
      rule: 'fake.push',
    })
  }
}

function makeCharacter(state: State, command: Record<string, unknown>, _ctx: CommandContext): Event[] {
  const inputs = command.inputs as PyDict<PyValue>
  const name = pyStrip(inputs.character_name as string)
  const members = state.party.members
  if (!name) throw new IllegalActionError('a character needs a name')
  if (members.some((m) => m.name === name)) {
    throw new IllegalActionError(`the party already has a character named '${name}'`)
  }
  const added = addMember(state, pyDict<PyValue>([['name', name], ['grit', pyDict([['value', 3], ['max', 3]])], ['pack', []]]))
  return [{ type: 'character_created', member: added.id, text: `${name} joins the party.` }]
}

/** Roll a d6: 5 or 6 is a strong hit, 3 or 4 a weak hit, and 1 or 2 a miss. */
function push(state: State, command: Record<string, unknown>, ctx: CommandContext): Event[] {
  const inputs = command.inputs as PyDict<PyValue>
  const who = member(state, inputs.member)
  const roll = ctx.dice.roll(1, 6)
  const outcome = PUSH_RANGES.find((r) => r.min <= roll && roll <= r.max)!.outcome
  return [{
    type: 'mechanics', procedure: 'fake.push', outcome, dice: 'd6', rolls: [roll], total: roll,
    ranges: PUSH_RANGES.map((r) => pyDict(Object.entries(r))), detail: 'd6, no modifier',
    text: `${who.name} pushes on: rolled ${roll}. ${LABELS[outcome]}.`,
  }]
}

/** The books of the fake importer by the file each writes: the name and the synthetic text. */
export const FAKE_BOOKS: PyDict<readonly [string, string]> = pyDict([
  ['fake.md', ['Fake Rules', '# Fake Rules\n\n## Pushing On\n\nWhen a character presses forward, roll a d6.\n']],
  ['fake-extra.md', ['Fake Extras', '# Fake Extras\n\n## Resting\n\nA synthetic section.\n']],
])

export const FAKE_MARK = '%FAKE '

/**
 * Imports "PDFs" that are small files starting `%FAKE <file>`, where `<file>` is a key of `FAKE_BOOKS`. A
 * `%FAKE refused` file is refused, a `%FAKE skipped` file is skipped, and any other file is not recognised.
 */
export class FakeImporter implements BookImporter {
  readonly title = 'Fake Rules'
  readonly hidden = true
  readonly folder: string

  constructor(rulesDir: string) {
    this.folder = pyPath(rulesDir, 'fake')
  }

  detect(pdfs: readonly string[], progress: Progress): Promise<BookCheck> {
    const found: FoundBook[] = []
    const unrecognised: string[] = []
    const refused: string[] = []
    const skipped: string[] = []
    for (const [i, pdf] of pdfs.entries()) {
      const mark = fakeMark(pdf)
      if (Object.hasOwn(FAKE_BOOKS, mark)) found.push({ book: FAKE_BOOKS[mark]![0], pdf })
      else if (mark === 'refused') refused.push(`${basename(pdf)}: a fake book that this importer refuses`)
      else if (mark === 'skipped') skipped.push(`${basename(pdf)}: Fake Sequel: not supported yet: no test copy`)
      else unrecognised.push(pdf)
      progress(i + 1, pdfs.length)
    }
    return Promise.resolve({ found, unrecognised, refused, skipped })
  }

  run(found: readonly FoundBook[], progress: Progress): Promise<ImportReport> {
    mkdirSync(this.folder, { recursive: true })
    const lines: string[] = []
    for (const [i, book] of found.entries()) {
      const file = fakeMark(book.pdf)
      const [name, text] = pyItem(FAKE_BOOKS, file)
      const path = pyPath(this.folder, file)
      writeFileSync(path, text)
      lines.push(`${name}: written to ${path}`)
      progress(i + 1, found.length)
    }
    return Promise.resolve({ lines, ok: true })
  }

  status(): BookStatus {
    const held = Object.entries(FAKE_BOOKS).filter(([file]) => isFile(pyPath(this.folder, file)))
    const status = statusOfFiles(held.map(([file]) => pyPath(this.folder, file)), Object.keys(FAKE_BOOKS).length)
    return { ...status, books: held.map(([, [name]]) => name) }
  }
}

/** The text after `%FAKE ` on the first line of `pdf`, read as `readline(80)` does, or `''` for any other file. */
function fakeMark(pdf: string): string {
  const head = Buffer.alloc(80)
  let length: number
  try {
    const fd = openSync(pdf, 'r')
    try {
      length = readSync(fd, head, 0, 80, 0)
    } finally {
      closeSync(fd)
    }
  } catch {
    return ''
  }
  let line = head.subarray(0, length)
  const end = line.indexOf(0x0a)
  if (end >= 0) line = line.subarray(0, end + 1)
  const mark = Buffer.from(FAKE_MARK)
  if (!line.subarray(0, mark.length).equals(mark)) return ''
  return pyStrip(line.subarray(mark.length).toString('utf8'))
}
