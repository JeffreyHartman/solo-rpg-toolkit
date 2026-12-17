import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repo = resolve(here, '..', '..')

/** A synthetic rules library with the text of the fake ruleset's one rule. */
export const FAKE_RULES = join(here, 'data', 'rules')

/** A temp folder of "PDFs" that the hidden test importer reads: one fake book, one other PDF and a subfolder. */
export function fakeShelf(): string {
  const folder = mkdtempSync(join(tmpdir(), 'books-e2e-'))
  writeFileSync(join(folder, 'fake one.pdf'), '%FAKE fake.md\n')
  writeFileSync(join(folder, 'notes.pdf'), '%PDF-1.7\n')
  mkdirSync(join(folder, 'more'))
  writeFileSync(join(folder, 'more', 'fake two.pdf'), '%FAKE fake-extra.md\n')
  writeFileSync(join(folder, 'more', 'fake sequel.pdf'), '%FAKE skipped\n')
  return folder
}

export interface Harness {
  url: string
  campaign: string
  stop: () => Promise<void>
}

export interface HarnessOptions {
  seed?: number
  /** The demo campaign's ruleset by name (`solo-harness demo --ruleset`); the default is OSE with FlexTale. */
  ruleset?: string
  /** Edits the demo campaign's engine state before the server opens it. */
  editState?: (state: Record<string, any>) => void
  /** Edits the demo campaign's `campaign.json`, for example its plugin list, before the server opens it. */
  editCampaign?: (campaign: Record<string, any>) => void
  /** Fixed dice in the order the engine asks for them, in place of the seed. The Referee is then the scripted one, with the turns of `referee` or none. */
  dice?: number[]
  /** The turns of the scripted Referee, in the step format of `launchScripted`. Read only with `dice`. */
  referee?: unknown[][]
  /** The rules library (`solo-harness serve --rules`); the default is an empty folder, so no rule has local text. */
  rules?: string
  /** Shows the hidden test importer on the Books screen (`serve --test-importers`). */
  testImporters?: boolean
}

/** The `solo-harness` of this checkout. */
const HARNESS_BIN = join(repo, 'packages', 'server', 'bin', 'solo-harness')

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const probe = createServer()
    probe.once('error', fail)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number }
      probe.close(() => done(port))
    })
  })
}

async function waitFor(url: string, child: ChildProcess, log: () => string): Promise<void> {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`solo-harness exited early:\n${log()}`)
    try {
      if ((await fetch(url)).ok) return
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`solo-harness did not answer at ${url}:\n${log()}`)
}

/**
 * Makes a demo campaign in a temp folder and serves it on a free port with no Referee
 * and a fixed dice seed. HOME and the data folder are temp folders too, so the browse dialog
 * and the Books screen never read the real ones. Needs `web/dist` built (`npm run build`).
 */
export async function startHarness(options: HarnessOptions = {}): Promise<Harness> {
  const bin = HARNESS_BIN
  const dir = mkdtempSync(join(tmpdir(), 'harness-e2e-'))
  const campaign = join(dir, 'demo')
  const ruleset = options.ruleset ? ['--ruleset', options.ruleset] : []
  const demo = spawnSync(bin, ['demo', campaign, ...ruleset], { encoding: 'utf8' })
  if (demo.status !== 0) throw new Error(`solo-harness demo failed:\n${demo.stderr}`)

  if (options.editState) {
    const file = join(campaign, 'engine', 'state.json')
    const state = JSON.parse(readFileSync(file, 'utf8'))
    options.editState(state)
    writeFileSync(file, JSON.stringify(state, null, 2))
  }

  if (options.editCampaign) {
    const file = join(campaign, 'campaign.json')
    const config = JSON.parse(readFileSync(file, 'utf8'))
    options.editCampaign(config)
    writeFileSync(file, JSON.stringify(config, null, 2))
  }

  let referee = ['--referee', 'none', '--seed', String(options.seed ?? 7)]
  if (options.dice) {
    const script = join(dir, 'script.json')
    writeFileSync(script, JSON.stringify({ dice: options.dice, referee: options.referee ?? [] }))
    referee = ['--referee', 'scripted', '--script', script]
  }
  const rules = options.rules ?? join(dir, 'rules')
  const books = options.testImporters ? ['--test-importers'] : []
  const data = join(dir, 'xdg')
  cpSync(join(here, 'data', 'flextale'), join(data, 'solo-rpg-toolkit', 'flextale'), { recursive: true })
  const home = join(dir, 'home')
  mkdirSync(home)
  const { url, child } = await serve(
    bin, dir, ['serve', campaign, ...referee, '--rules', rules, ...books],
    { HOME: home, XDG_DATA_HOME: data, XDG_CONFIG_HOME: join(dir, 'config') },
  )
  return { url, campaign, stop: () => stopServer(child, dir) }
}

async function stopServer(child: ChildProcess, dir: string): Promise<void> {
  if (child.exitCode === null) {
    const exited = new Promise((r) => child.once('exit', r))
    child.kill('SIGTERM')
    await exited
  }
  rmSync(dir, { recursive: true, force: true })
}

/** The exit code of `solo-harness serve` when its port is in use. */
const PORT_IN_USE = 3

/**
 * Starts `solo-harness` with `args` plus a free port and the built web app; removes `dir` if it fails. Another process
 * can take the free port before `solo-harness` binds it, so a port in use gets a new port, up to five times.
 */
async function serve(bin: string, dir: string, args: string[], env: Record<string, string> = {}) {
  for (let tries = 1; ; tries++) {
    const port = await freePort()
    const child = spawn(bin, [...args, '--port', String(port), '--web-dist', join(repo, 'web', 'dist')], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...env },
    })
    let output = ''
    child.stdout?.on('data', (chunk) => (output += chunk))
    child.stderr?.on('data', (chunk) => (output += chunk))
    const url = `http://127.0.0.1:${port}/`
    try {
      await waitFor(url, child, () => output)
      return { url, child, output }
    } catch (error) {
      child.kill()
      if (child.exitCode === PORT_IN_USE && tries < 5) continue
      rmSync(dir, { recursive: true, force: true })
      throw error
    }
  }
}

export interface ScriptedHarness {
  url: string
  /** The folder that holds the campaigns the browser creates. */
  campaigns: string
  stop: () => Promise<void>
}

/**
 * Serves an empty campaign folder with the `ScriptedReferee` and fixed dice from `script`
 * (`solo-harness serve --script`). The synthetic FlexTale tables in `e2e/data/flextale` are the
 * generator's data, so no book text is involved.
 */
export async function startScriptedHarness(script: Record<string, unknown>): Promise<ScriptedHarness> {
  const dir = mkdtempSync(join(tmpdir(), 'harness-e2e-'))
  const campaigns = join(dir, 'campaigns')
  const data = join(dir, 'xdg')
  mkdirSync(campaigns)
  cpSync(join(here, 'data', 'flextale'), join(data, 'solo-rpg-toolkit', 'flextale'), { recursive: true })
  const scriptFile = join(dir, 'script.json')
  writeFileSync(scriptFile, JSON.stringify(script))
  const { url, child } = await serve(
    HARNESS_BIN, dir, ['serve', '--campaigns', campaigns, '--referee', 'scripted', '--script', scriptFile],
    { XDG_DATA_HOME: data, XDG_CONFIG_HOME: join(dir, 'config') },
  )
  return { url, campaigns, stop: () => stopServer(child, dir) }
}
