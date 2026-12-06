/**
 * Runs the browser specs of `ported-specs.json` against the TypeScript server, through `SOLO_HARNESS_BIN`. It builds
 * the web app first when `web/dist` has no `index.html`. Extra arguments go to `playwright test`.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { loads } from '../src/python.ts'

const server = fileURLToPath(new URL('..', import.meta.url))
const repo = fileURLToPath(new URL('../../..', import.meta.url))
const web = `${repo}web`

function run(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = process.env): void {
  const result = spawnSync(command, args, { cwd, env, stdio: 'inherit' })
  if (result.status !== 0) process.exit(result.status ?? 1)
}

const specs = loads(readFileSync(`${server}ported-specs.json`, 'utf8')) as string[]
if (!existsSync(`${web}/dist/index.html`)) run('npm', ['run', 'build', '--workspace', 'web'], repo)
run(
  'npx',
  ['playwright', 'test', ...specs.map((spec) => `e2e/${spec}`), ...process.argv.slice(2)],
  web,
  { ...process.env, SOLO_HARNESS_BIN: `${server}bin/solo-harness` },
)
