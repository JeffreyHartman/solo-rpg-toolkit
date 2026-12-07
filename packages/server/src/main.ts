/**
 * `solo-harness` on the TypeScript server, ported from `main` and `_serve` of `cli.py`. `cli.ts` passes in what reads
 * the machine, so a test can drive `main` with no socket.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { openCampaign } from './engine.ts'
import { HarnessError } from './errors.ts'
import { defaultDataDir } from './plugins/flextale/index.ts'
import { builtinPlugins } from './plugins/index.ts'
import { ScriptedReferee } from './referee/scripted.ts'
import { defaultRulesDir } from './rulebook.ts'
import type { PluginFactory } from './registry.ts'
import { RandomDice, SeededRandom } from './rng.ts'
import { diceFromScript, loadScript, refereeTurns } from './script.ts'
import { createApp, type App } from './server.ts'
import { BIND_HOST, serveOptions, UsageError } from './serve.ts'

export interface MainDeps {
  /** The checkout whose `web/dist` is the default web build, and whose `templates/ose/data` holds the OSE tables. */
  repo: string
  /** Serve `app` on `host` and `port`. */
  run: (app: App, host: string, port: number) => Promise<void>
  /** The address of the interface that routes off this machine. */
  lanIp: () => Promise<string>
  stdout: (line: string) => void
  stderr: (line: string) => void
  /** Plugin factories that a campaign may name besides the built-in plugins, for tests. */
  plugins?: Record<string, PluginFactory>
  /** The environment, which can name the data folder of the rules library and the FlexTale tables (`XDG_DATA_HOME`). */
  env: Readonly<Record<string, string | undefined>>
  /** The home folder, which holds the rules library and the FlexTale tables when the environment names no data folder. */
  home: string
}

/** Run `solo-harness` with `argv`, and return the exit code. With no subcommand, `argv` are the arguments of `serve`. */
export async function main(argv: string[], deps: MainDeps): Promise<number> {
  const args = argv[0] === 'serve' ? argv.slice(1) : argv
  try {
    if (argv[0] === 'demo') throw new HarnessError('demo runs on the Python harness until #163 ports it')
    const options = serveOptions(args, deps.repo)
    const script = options.referee === 'scripted' ? loadScript(options.script!) : null
    const scriptedDice = script === null ? undefined : diceFromScript(script)
    const seeds = new SeededRandom(options.seed)
    const dice = () => scriptedDice ?? new RandomDice(seeds.getrandbits64())
    const rulesDir = options.rules ?? defaultRulesDir(deps.env, deps.home)
    const engine = openCampaign(options.campaign, dice(), { ...builtinPlugins(defaultDataDir(deps.env, deps.home), join(deps.repo, 'templates', 'ose', 'data')), ...deps.plugins }, rulesDir)
    const referee = script === null ? null : new ScriptedReferee(engine, engine.paths, refereeTurns(script))
    const webDist = existsSync(join(options.webDist, 'index.html')) ? options.webDist : null
    deps.stdout(`Harness for ${options.campaign}: http://${await deps.lanIp()}:${options.port}/`)
    await deps.run(createApp(engine, webDist, referee), BIND_HOST, options.port)
    return 0
  } catch (error) {
    if (error instanceof UsageError) {
      deps.stderr(error.text)
      return 2
    }
    if (!(error instanceof HarnessError)) throw error
    deps.stderr(`solo-harness: ${error.message}`)
    return 1
  }
}
