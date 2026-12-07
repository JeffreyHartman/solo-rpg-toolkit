/**
 * Sends the same browser messages to the Python server and to the TypeScript server, and prints each reply that
 * differs. Each server serves its own copy of one demo campaign on a free port of 127.0.0.1.
 *
 * Usage: `node scripts/compare-servers.ts scripts/compare/move-slice.json`. The file holds `steps`, a list of browser
 * messages, and `plugins`, the plugin list of the campaign. With `"plugins": []` both servers run with no ruleset, so
 * a difference is a defect of the port. With `referee`, the turns of a script file, both servers run the scripted
 * Referee on them; with none, they run no Referee.
 *
 * With `dice`, both servers roll those values in order, as the `dice` of a script file. With `party`, the campaign
 * starts with those party members in place of Brannoc.
 *
 * With `rules`, a map of file paths to text, both servers read that rules library through `--rules`. `records` maps
 * vault paths to text that both vaults get, and `links` maps campaign paths to the relative symlink target to make.
 *
 * With `"library": true`, each server serves a campaigns folder through `--campaigns`, with the demo campaign as its
 * campaign `demo`, and opens no campaign at start. Each server reads its own empty user config. In the replies, the
 * folder of each server's copy reads as `<root>`, so a path in an error text compares equal.
 *
 * With `shelf`, a map of paths to text, both servers run with `--test-importers`, and the files are the PDFs of the
 * Books screen in one folder that both read. A step names that folder as `<shelf>`. Each server gets its own home
 * folder, rules library and data folder, which read as `<home>`, `<rules>` and `<data>` in the replies.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { fileURLToPath } from 'node:url'
import { WebSocket } from 'ws'
import { loadJson, writeJson } from '../src/campaign.ts'
import { loads } from '../src/python.ts'
import type { Member, State } from '../src/state.ts'

const server = fileURLToPath(new URL('..', import.meta.url))
const repo = fileURLToPath(new URL('../../..', import.meta.url))
const PYTHON_BIN = process.env.PYTHON_HARNESS_BIN ?? join(repo, '.venv', 'bin', 'solo-harness')
const TS_BIN = join(server, 'bin', 'solo-harness')
const QUIET_MS = 300

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer().once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number }
      probe.close(() => resolve(port))
    })
  })
}

async function start(
  bin: string, serve: string[], referee: string[], config: string, extraEnv: Record<string, string> = {},
): Promise<{ child: ChildProcess; port: number }> {
  const port = await freePort()
  const env = { ...process.env, XDG_CONFIG_HOME: config, ...extraEnv }
  const child = spawn(bin, ['serve', ...serve, ...referee, '--seed', '7', '--port', String(port)], { stdio: 'ignore', env })
  for (let i = 0; i < 300; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/`)).ok) return { child, port }
    } catch {
      await new Promise((r) => setTimeout(r, 100))
    }
  }
  throw new Error(`${bin} did not answer on port ${port}`)
}

/** The messages that `port` sends on connect and after each step, each list ended when the socket is quiet. */
async function record(port: number, steps: unknown[], names: [string, string][]): Promise<unknown[][]> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`)
  let got: unknown[] = []
  const named = (text: string) => names.reduce((done, [path, name]) => done.replaceAll(path, name), text)
  ws.on('message', (data: Buffer) => got.push(loads(named(data.toString()))))
  ws.on('close', (code) => got.push({ closed: code }))
  await new Promise((resolve) => ws.once('open', resolve))
  const quiet = async () => {
    let seen = -1
    while (seen !== got.length) {
      seen = got.length
      await new Promise((r) => setTimeout(r, QUIET_MS))
    }
    const out = got
    got = []
    return out
  }
  const replies = [await quiet()]
  for (const step of steps) {
    ws.send(JSON.stringify(step).replaceAll('<shelf>', names.find(([, name]) => name === '<shelf>')?.[0] ?? '<shelf>'))
    replies.push(await quiet())
  }
  ws.close()
  return replies
}

/** The paths where `a` and `b` differ, as `$.key[0]` strings. */
function differences(a: unknown, b: unknown, path = '$'): string[] {
  if (isDeepStrictEqual(a, b)) return []
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) {
    return [`${path}: python ${JSON.stringify(a)} typescript ${JSON.stringify(b)}`]
  }
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])]
  return keys.flatMap((k) => differences((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], Array.isArray(a) ? `${path}[${k}]` : `${path}.${k}`))
}

/** Set `plugins` in the campaign at `root`, give it `party`, and explore its crypt. */
function editCampaign(root: string, plugins: string[] | undefined, party: Member[] = [{ name: 'Brannoc', hp: { value: 6, max: 6 } }]): void {
  const state = loadJson<State>(join(root, 'engine', 'state.json'))
  state.party.members = party
  state.maps['level-1']!.areas.crypt!.fog = 'explored'
  writeJson(join(root, 'engine', 'state.json'), state)
  if (plugins === undefined) return
  const settings = loadJson(join(root, 'campaign.json'))
  settings.plugins = plugins
  writeJson(join(root, 'campaign.json'), settings)
}

/** Write each file of `files`, a map of paths under `root` to text. */
function writeFiles(root: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
}

interface Steps {
  steps: unknown[]
  plugins?: string[]
  referee?: unknown[]
  dice?: number[]
  party?: Member[]
  rules?: Record<string, string>
  records?: Record<string, string>
  links?: Record<string, string>
  library?: boolean
  shelf?: Record<string, string>
}

async function main(file: string): Promise<number> {
  const { steps, plugins, referee, dice, party, rules, records, links, library, shelf } = loadJson<Steps>(file)
  const dir = mkdtempSync(join(tmpdir(), 'compare-servers-'))
  const script = join(dir, 'script.json')
  const scripted = referee !== undefined || dice !== undefined
  if (scripted) writeFileSync(script, JSON.stringify({ referee: referee ?? [], ...(dice === undefined ? {} : { dice }) }))
  const refereeArgs = scripted ? ['--referee', 'scripted', '--script', script] : ['--referee', 'none']
  if (rules !== undefined) {
    writeFiles(join(dir, 'rules'), rules)
    refereeArgs.push('--rules', join(dir, 'rules'))
  }
  const servers: ChildProcess[] = []
  try {
    const root = (side: string) => join(dir, side)
    const campaign = (side: string) => (library ? join(root(side), 'demo') : root(side))
    const demo = spawnSync(PYTHON_BIN, ['demo', campaign('python')], { encoding: 'utf8' })
    if (demo.status !== 0) throw new Error(demo.stderr)
    editCampaign(campaign('python'), plugins, party)
    writeFiles(join(campaign('python'), 'vault'), records ?? {})
    for (const [path, target] of Object.entries(links ?? {})) symlinkSync(target, join(campaign('python'), path))
    cpSync(root('python'), root('typescript'), { recursive: true, verbatimSymlinks: true })
    const serve = (side: string) => (library ? ['--campaigns', root(side)] : [root(side)])
    if (shelf !== undefined) writeFiles(join(dir, 'shelf'), shelf)
    const side = (name: string) => `${name}-side`
    const names = (name: string): [string, string][] => [
      ...(shelf === undefined ? [] : [
        [join(dir, side(name), 'rules'), '<rules>'], [join(dir, side(name), 'data'), '<data>'],
        [join(dir, side(name), 'home'), '<home>'], [join(dir, 'shelf'), '<shelf>'],
      ] as [string, string][]),
      [root(name), '<root>'],
    ]
    const books = (name: string): [string[], Record<string, string>] => {
      if (shelf === undefined) return [[], {}]
      for (const folder of ['rules', 'data', 'home']) mkdirSync(join(dir, side(name), folder), { recursive: true })
      return [
        ['--test-importers', '--rules', join(dir, side(name), 'rules')],
        { HOME: join(dir, side(name), 'home'), XDG_DATA_HOME: join(dir, side(name), 'data') },
      ]
    }
    const [pythonBooks, pythonEnv] = books('python')
    const [typescriptBooks, typescriptEnv] = books('typescript')
    const python = await start(PYTHON_BIN, serve('python'), [...refereeArgs, ...pythonBooks], join(dir, 'python-config'), pythonEnv)
    const typescript = await start(TS_BIN, serve('typescript'), [...refereeArgs, ...typescriptBooks], join(dir, 'typescript-config'), typescriptEnv)
    servers.push(python.child, typescript.child)
    const [a, b] = await Promise.all([record(python.port, steps, names('python')), record(typescript.port, steps, names('typescript'))])
    let differ = 0
    for (const [i, step] of [null, ...steps].entries()) {
      const found = differences(a[i], b[i])
      if (found.length === 0) continue
      differ++
      console.log(`\n${i === 0 ? 'connect' : JSON.stringify(step)}`)
      for (const line of found) console.log(`  ${line.length > 400 ? `${line.slice(0, 400)}...` : line}`)
    }
    console.log(`\n${differ} of ${steps.length + 1} replies differ`)
    return differ === 0 ? 0 : 1
  } finally {
    for (const child of servers) child.kill('SIGTERM')
    rmSync(dir, { recursive: true, force: true })
  }
}

process.exit(await main(process.argv[2] ?? join(server, 'scripts', 'compare', 'move-slice.json')))
