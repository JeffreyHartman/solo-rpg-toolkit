/**
 * WebSocket tests for the Books screen: the rows, the browse dialog, and a check and an import that run in the
 * background. Ported from `tests/test_harness_server_books.py`.
 *
 * The importer is the hidden `FakeImporter` or a slower stand-in, and every PDF is a small file that the test writes.
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, rmdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { ServerMessage } from '@solo-rpg/shared/protocol'
import { BookShelf, type BookImporter, type Detection, type Progress } from '../src/books.ts'
import { FakeImporter } from '../src/plugins/fake.ts'
import { serveApp, tempFolder, type Client } from './fixtures.ts'

type Of<K extends ServerMessage['type']> = Extract<ServerMessage, { type: K }>

function fakePdf(path: string, book?: string): string {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, book ? `%FAKE ${book}\n` : '%PDF-1.7\n')
  return path
}

async function client(t: TestContext, tmp: string, importer?: BookImporter): Promise<Client> {
  const books = new BookShelf(new Map([['fake', importer ?? new FakeImporter(join(tmp, 'rules'))]]), join(tmp, 'harness.json'), true)
  const ws = await (await serveApp(t, null, null, null, null, books, tmp)).connect()
  await ws.receive()
  return ws
}

/** The first message of type `kind`, and every message before it. */
async function receiveUntil<K extends ServerMessage['type']>(ws: Client, kind: K): Promise<[Of<K>, ServerMessage[]]> {
  const seen: ServerMessage[] = []
  for (;;) {
    const message = await ws.receive()
    if (message.type === kind) return [message as Of<K>, seen]
    seen.push(message)
  }
}

test('the books message answers with the rows when no campaign is open', async (t) => {
  const ws = await client(t, tempFolder(t))
  ws.send({ type: 'books' })
  const reply = (await ws.receive()) as Of<'books'>

  assert.equal(reply.type, 'books')
  assert.deepEqual(reply.importers.map((r) => r.id), ['fake'])
  assert.deepEqual(reply.busy, {})
})

test('browse sends the folder listing and starts at home', async (t) => {
  const tmp = tempFolder(t)
  fakePdf(join(tmp, 'Book.pdf'))
  const ws = await client(t, tmp)
  ws.send({ type: 'browse' })
  const reply = (await ws.receive()) as Of<'folder'>

  assert.equal(reply.type, 'folder')
  assert.deepEqual([reply.path, reply.error === undefined ? reply.pdfs : null], [tmp, ['Book.pdf']])
})

test('browse of a missing folder answers with its error', async (t) => {
  const tmp = tempFolder(t)
  const ws = await client(t, tmp)
  ws.send({ type: 'browse', path: join(tmp, 'gone') })
  const reply = (await ws.receive()) as Of<'folder'>

  assert.equal(reply.type, 'folder')
  assert.ok(reply.error?.startsWith('No folder at'))
})

test('choose saves the pick and checks it without importing', async (t) => {
  const tmp = tempFolder(t)
  fakePdf(join(tmp, 'pdfs', 'a.pdf'), 'fake.md')
  const ws = await client(t, tmp)
  ws.send({ type: 'choose_books', importer: 'fake', paths: [join(tmp, 'pdfs')] })
  const [busy] = await receiveUntil(ws, 'books')
  const [done, before] = await receiveUntil(ws, 'books')

  assert.deepEqual(busy.busy, { fake: 'check' })
  assert.deepEqual(before.filter((m) => m.type === 'book_progress' && m.done === 1), [
    { type: 'book_progress', importer: 'fake', step: 'check', done: 1, total: 1 },
  ])
  const row = done.importers[0]!
  assert.deepEqual(done.busy, {})
  assert.deepEqual(row.pick, [join(tmp, 'pdfs')])
  assert.equal(row.check!.found[0]!.book, 'Fake Rules')
  assert.equal(existsSync(join(tmp, 'rules')), false)
})

test('import books imports the checked books and sends the report', async (t) => {
  const tmp = tempFolder(t)
  fakePdf(join(tmp, 'pdfs', 'a.pdf'), 'fake.md')
  const ws = await client(t, tmp)
  ws.send({ type: 'choose_books', importer: 'fake', paths: [join(tmp, 'pdfs')] })
  await receiveUntil(ws, 'books')
  await receiveUntil(ws, 'books')
  ws.send({ type: 'import_books', importer: 'fake' })
  await receiveUntil(ws, 'books')
  const [done] = await receiveUntil(ws, 'books')

  const row = done.importers[0]!
  assert.equal(row.report!.ok, true)
  assert.equal(row.status.have, 1)
  assert.ok(statSync(join(tmp, 'rules', 'fake', 'fake.md')).isFile())
})

test('a failed check puts its message on the row', async (t) => {
  const tmp = tempFolder(t)
  const ws = await client(t, tmp)
  mkdirSync(join(tmp, 'unmounted'))
  ws.send({ type: 'choose_books', importer: 'fake', paths: [join(tmp, 'unmounted')] })
  await receiveUntil(ws, 'books')
  await receiveUntil(ws, 'books')
  rmdirSync(join(tmp, 'unmounted'))
  ws.send({ type: 'check_books', importer: 'fake' })
  await receiveUntil(ws, 'books')
  const [done] = await receiveUntil(ws, 'books')

  assert.match(done.importers[0]!.error!, /is not there/)
})

test('a bad pick is an error to the sender', async (t) => {
  const ws = await client(t, tempFolder(t))
  ws.send({ type: 'choose_books', importer: 'nobody', paths: ['/x'] })

  assert.deepEqual(await ws.receive(), { type: 'error', message: "no importer 'nobody'" })
})

/** A check that waits for the test to let it go, so the test can talk to the server while the check runs. */
class WaitingImporter extends FakeImporter {
  release: () => void = () => {}
  private readonly released = new Promise<void>((resolve) => (this.release = resolve))

  override async detect(pdfs: readonly string[], progress: Progress): Promise<Detection> {
    await this.released
    return super.detect(pdfs, progress)
  }
}

test('the server answers while a check runs and refuses a second one', async (t) => {
  const tmp = tempFolder(t)
  fakePdf(join(tmp, 'pdfs', 'a.pdf'), 'fake.md')
  const importer = new WaitingImporter(join(tmp, 'rules'))
  const ws = await client(t, tmp, importer)
  ws.send({ type: 'choose_books', importer: 'fake', paths: [join(tmp, 'pdfs')] })
  await receiveUntil(ws, 'books')
  ws.send({ type: 'browse', path: tmp })
  const [listing] = await receiveUntil(ws, 'folder')
  ws.send({ type: 'import_books', importer: 'fake' })
  const [refusal] = await receiveUntil(ws, 'error')
  importer.release()
  const [done] = await receiveUntil(ws, 'books')

  assert.deepEqual(listing.error === undefined ? listing.folders : null, ['pdfs'])
  assert.match(refusal.message, /busy/)
  assert.ok(done.importers[0]!.check!.found.length)
})

test('with no book shelf the books messages are errors', async (t) => {
  const ws = await (await serveApp(t, null)).connect()
  await ws.receive()
  ws.send({ type: 'books' })
  assert.equal((await ws.receive()).type, 'error')
})

/** An importer whose import throws `error`, as a bug of an importer would. */
class FailingImporter extends FakeImporter {
  private readonly error: Error

  constructor(rulesDir: string, error: Error) {
    super(rulesDir)
    this.error = error
  }

  override run(): Promise<never> {
    return Promise.reject(this.error)
  }
}

const FAILURES: [string, () => Error, string][] = [
  ['TypeError', () => new TypeError('bad'), 'TypeError: bad'],
  ['EACCES', () => Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES', syscall: 'open', path: '/r/fake.md' }),
    "PermissionError: [Errno 13] Permission denied: '/r/fake.md'"],
]

for (const [name, make, want] of FAILURES) {
  test(`an importer bug puts its class and message on the row and frees it [${name}]`, async (t) => {
    const tmp = tempFolder(t)
    fakePdf(join(tmp, 'pdfs', 'a.pdf'), 'fake.md')
    const ws = await client(t, tmp, new FailingImporter(join(tmp, 'rules'), make()))
    ws.send({ type: 'choose_books', importer: 'fake', paths: [join(tmp, 'pdfs')] })
    await receiveUntil(ws, 'books')
    await receiveUntil(ws, 'books')
    ws.send({ type: 'import_books', importer: 'fake' })
    await receiveUntil(ws, 'books')
    const [done] = await receiveUntil(ws, 'books')

    assert.equal(done.importers[0]!.error, want)
    assert.deepEqual(done.busy, {})
  })
}

test('bad input to the books messages gets the Python answers and the connection stays', async (t) => {
  const tmp = tempFolder(t)
  const ws = await client(t, tmp)
  const replies: ServerMessage[] = []
  for (const message of [
    { type: 'choose_books' },
    { type: 'choose_books', importer: 'fake', paths: 'not a list' },
    { type: 'choose_books', importer: 'fake', paths: [null] },
    { type: 'check_books', importer: null },
    { type: 'import_books', importer: '__proto__' },
    { type: 'browse', path: 'relative' },
    { type: 'browse', path: '~/../..' },
  ]) {
    ws.send(message)
    replies.push(await ws.receive())
  }
  ws.send({ type: 'check_books', importer: 'fake' })
  const [busy] = await receiveUntil(ws, 'books')
  const [done] = await receiveUntil(ws, 'books')

  assert.deepEqual(JSON.parse(JSON.stringify(replies.slice(0, 6))), [
    { type: 'error', message: "no importer ''" },
    { type: 'error', message: 'a pick is one or more full paths of folders or PDFs' },
    { type: 'error', message: 'a pick is one or more full paths of folders or PDFs' },
    { type: 'error', message: "no importer ''" },
    { type: 'error', message: "no importer '__proto__'" },
    { type: 'folder', path: 'relative', error: 'Type a full path, starting with / or ~/: relative' },
  ])
  const root = replies[6]!
  assert.ok(root.type === 'folder' && root.error === undefined && root.parent === null, JSON.stringify(root))
  assert.equal(root.path, dirname(dirname(tmp)))
  assert.deepEqual(busy.busy, { fake: 'check' })
  assert.equal(done.importers[0]!.error, 'Choose a folder or PDFs first.')
})
