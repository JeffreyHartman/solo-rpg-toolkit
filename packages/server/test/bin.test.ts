/**
 * Tests for the programs of `bin/`: each runs through a symlink in another folder, as npm links them into
 * `node_modules/.bin`, and `solo-harness serve` ends by its signal.
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { connectTo, makeCampaign, type Client } from './fixtures.ts'

const BIN = fileURLToPath(new URL('../bin', import.meta.url))
const PACKAGE = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { bin: Record<string, string> }

test('the package declares the three programs and no solo-roll or solo-campaign', () => {
  assert.deepEqual(Object.keys(PACKAGE.bin).sort(), ['solo-flextale-import', 'solo-harness', 'solo-ose-import'])
  for (const [name, path] of Object.entries(PACKAGE.bin)) assert.equal(basename(path), name)
})

for (const name of Object.keys(PACKAGE.bin)) {
  test(`${name} runs through a symlink in another folder`, (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'bin-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    symlinkSync(join(BIN, name), join(dir, name))
    const result = spawnSync(join(dir, name), ['--help'], { encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, new RegExp(`^usage: ${name}`))
  })
}

test('solo-harness serve ends by SIGTERM at once, also during a scripted pause', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bin-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const campaign = makeCampaign(join(dir, 'camp'))
  const script = join(dir, 'script.json')
  writeFileSync(script, JSON.stringify({ referee: [[{ pause: 30 }]] }))
  const port = await freePort()
  const env = { ...process.env, HOME: dir, XDG_CONFIG_HOME: join(dir, 'config'), XDG_DATA_HOME: join(dir, 'data') }
  const child = spawn(join(BIN, 'solo-harness'), [
    'serve', campaign, '--port', String(port), '--referee', 'scripted', '--script', script, '--web-dist', join(dir, 'none'),
  ], { env, stdio: ['ignore', 'pipe', 'inherit'] })
  t.after(() => child.kill('SIGKILL'))
  const exited = new Promise<NodeJS.Signals | null>((resolve) => child.once('exit', (_code, signal) => resolve(signal)))
  const client = await connectWhenUp(port)
  await client.receive()
  client.send({ type: 'say', text: 'Hello?' })
  await client.receive()

  const start = performance.now()
  child.kill('SIGTERM')

  assert.equal(await exited, 'SIGTERM')
  assert.ok(performance.now() - start < 2000)
})

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = createServer()
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo
      server.close(() => resolve(port))
    })
  })
}

async function connectWhenUp(port: number): Promise<Client> {
  for (let tries = 0; ; tries++) {
    try {
      return await connectTo(port)
    } catch (error) {
      if (tries > 100) throw error
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
  }
}
