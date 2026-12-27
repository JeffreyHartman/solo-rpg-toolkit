/**
 * `solo-harness` on the TypeScript server, ported from `main`, `_serve` and `_demo` of `cli.py`. `cli.ts` passes in what reads
 * the machine, so a test can drive `main` with no socket.
 */
import { existsSync, mkdirSync } from 'node:fs'

import { helpWidth } from './argparse-help.ts'
import { CampaignPaths, createCampaign } from './campaign.ts'
import { DEMO_MAP, DEMO_MAPS, DEMO_PARTY, DEMO_START } from './demo.ts'
import type { MapData } from './mapstate.ts'
import { openCampaign, type Engine } from './engine.ts'
import { HarnessError, UserConfigError } from './errors.ts'
import { Library, type RefereeFactory } from './library.ts'
import { pyCopy, pyDict, pyOSErrorText, pyPath, pyRepr, pyStrerror, pyStrip, type PyDict } from './python.ts'
import { defaultDataDir } from '../../../plugins/flextale/server/index.ts'
import { libraryReport } from '../../../plugins/ose/server/bestiary.ts'
import { BookShelf } from './books.ts'
import { builtinImporters, builtinPlugins } from './plugins/index.ts'
import type { Referee } from './referee/base.ts'
import { ScriptedReferee } from './referee/scripted.ts'
import { AgentSdkReferee, type ClientFactory } from './referee/sdk.ts'
import { defaultRulesDir } from './rulebook.ts'
import { Registry, type PluginFactory } from './registry.ts'
import { RandomDice, SeededRandom } from './rng.ts'
import { diceFromScript, loadScript, refereeTurns } from './script.ts'
import { createApp, type App } from './server.ts'
import { BIND_HOST, checkReferee, DEFAULT_PORT, demoOptions, HelpRequest, serveOptions, topHelpRequest, UsageError, type DemoOptions } from './serve.ts'
import { configFile, saveCampaigns, savedCampaigns } from './userconfig.ts'

const DEFAULT_CAMPAIGNS = '~/solo-campaigns'

/** With no `--port`, `serve` tries this many ports from `DEFAULT_PORT` up, and takes the first one that is free. */
const PORT_TRIES = 20

export interface MainDeps {
  /** The checkout whose `web/dist` is the default web build, and whose `templates/ose/data` holds the OSE tables. */
  repo: string
  /**
   * Serve `app` on `host` and `port`, and call `listening` with the port once the server listens. Rejects with the
   * error of `listen` when the server cannot listen.
   */
  run: (app: App, host: string, port: number, listening: (port: number) => void) => Promise<void>
  /** The address of the interface that routes off this machine. */
  lanIp: () => Promise<string>
  stdout: (line: string) => void
  stderr: (line: string) => void
  /** The width of the terminal on standard output, if any. argparse wraps its usage and help to it when `COLUMNS` is not set. */
  columns?: number
  /** Plugin factories that a campaign may name besides the built-in plugins, for tests. */
  plugins?: Record<string, PluginFactory>
  /** The environment, which can name the data folder of the rules library and the FlexTale tables (`XDG_DATA_HOME`). */
  env: Readonly<Record<string, string | undefined>>
  /** The home folder, which holds the rules library and the FlexTale tables when the environment names no data folder. */
  home: string
  /**
   * The folder of the process, where a relative campaigns folder starts. A campaign path of `serve` or `demo` stays as
   * typed, so that messages print it as typed, and Node reads it from the folder of the process.
   */
  cwd: string
  /**
   * Ask the user `question` in the terminal and resolve to the answer, or to null at the end of the input. Absent
   * when the input is no terminal.
   */
  prompt?: (question: string) => Promise<string | null>
  /** Make the Agent SDK Referee of `--referee sdk`. The default is `AgentSdkReferee` on `env`. Tests pass a fake. */
  sdkReferee?: (engine: Engine, paths: CampaignPaths, model: string, effort: string) => Referee
  /** The connection of the default Agent SDK Referee. The default is `SdkClient`. Tests pass a fake. */
  sdkClient?: ClientFactory
}

/**
 * Run `solo-harness` with `argv`, and return the exit code. With no subcommand, `argv` are the arguments of `serve`.
 * `demo` makes the demo campaign, and `serve` serves a campaign or a folder of campaigns.
 */
export async function main(argv: string[], deps: MainDeps): Promise<number> {
  try {
    if (argv[0] === '-h' || argv[0] === '--help') throw topHelpRequest()
    const flextaleData = defaultDataDir(deps.env, deps.home)
    const defaultRules = defaultRulesDir(deps.env, deps.home)
    const pluginsWith = (rulesDir: string): Record<string, PluginFactory> => ({
      ...builtinPlugins(
        flextaleData, pyPath(deps.repo, 'templates', 'ose', 'data'), pyPath(deps.repo, 'data'),
        pyPath(deps.repo, 'plugins', 'mythic', 'rules'), rulesDir,
      ),
      ...deps.plugins,
    })
    if (argv[0] === 'demo') return demo(demoOptions(argv.slice(1)), pluginsWith(defaultRules), deps)
    const options = serveOptions(argv[0] === 'serve' ? argv.slice(1) : argv, deps.repo)
    const { cwd } = deps
    const config = configFile(deps.env, deps.home)
    const saveTo = options.campaigns ? config : null
    if (!options.campaigns && !options.campaign) options.campaigns = await campaignsFolder(config, deps, cwd)
    checkReferee(options)
    const script = options.referee === 'scripted' ? loadScript(options.script!) : null
    const scriptedDice = script === null ? undefined : diceFromScript(script)
    const seeds = new SeededRandom(options.seed)
    const dice = () => scriptedDice ?? new RandomDice(seeds.getrandbits64())
    const rulesDir = options.rules ?? defaultRules
    const plugins = pluginsWith(rulesDir)
    const books = new BookShelf(builtinImporters(rulesDir, flextaleData), config, options.testImporters)
    const clientFactory = deps.sdkClient ? { clientFactory: deps.sdkClient } : {}
    const sdkReferee = deps.sdkReferee ?? ((engine, paths, model, effort) => new AgentSdkReferee(engine, paths, { env: deps.env, model, effort, ...clientFactory }))
    const makeReferee: RefereeFactory | null = options.referee === 'none' ? null : (engine: Engine, paths: CampaignPaths): Referee => {
      if (script !== null) return new ScriptedReferee(engine, paths, refereeTurns(script))
      for (const key of ['model', 'effort'] as const) {
        if (options[key] !== undefined) engine.changeSetting('referee', key, options[key])
      }
      const chosen = engine.settings().referee
      return sdkReferee(engine, paths, chosen.model, chosen.effort)
    }
    let engine: Engine | null = null
    let referee = null
    if (options.campaign) {
      engine = openCampaign(options.campaign, dice(), plugins, rulesDir, makeReferee !== null)
      referee = makeReferee === null ? null : makeReferee(engine, engine.paths)
    }
    let library: Library | null = null
    if (options.campaigns) {
      const campaigns = pyPath(cwd, options.campaigns)
      makeFolder(campaigns)
      library = new Library(campaigns, plugins, dice, makeReferee, rulesDir)
      if (saveTo !== null) saveCampaigns(saveTo, campaigns)
    }
    const webDist = existsSync(pyPath(options.webDist, 'index.html')) ? options.webDist : null
    const app = createApp(engine, webDist, referee, library, books, deps.home)
    const lanIp = await deps.lanIp()
    const announce = (port: number) => {
      deps.stdout(libraryReport(rulesDir))
      deps.stdout(`Harness for ${options.campaign || options.campaigns!}: http://${lanIp}:${port}/`)
    }
    const ports = options.port === undefined ? Array.from({ length: PORT_TRIES }, (_, i) => DEFAULT_PORT + i) : [options.port]
    for (const [i, port] of ports.entries()) {
      try {
        await deps.run(app, BIND_HOST, port, announce)
        break
      } catch (error) {
        const failed = error as NodeJS.ErrnoException
        if (failed.syscall !== 'listen') throw error
        if (failed.code === 'EADDRINUSE' && i < ports.length - 1) continue
        deps.stderr(`ERROR:    ${bindErrorText(error, BIND_HOST, port)}`)
        return 3
      }
    }
    return 0
  } catch (error) {
    if (error instanceof HelpRequest) {
      deps.stdout(error.text(helpWidth(deps.env, deps.columns)))
      return 0
    }
    if (error instanceof UsageError) {
      deps.stderr(error.text(helpWidth(deps.env, deps.columns)))
      return 2
    }
    if (!(error instanceof HarnessError)) throw error
    deps.stderr(`solo-harness: ${error.message}`)
    return 1
  }
}

/** Create the demo campaign: OSE with FlexTale, or the ruleset `options.ruleset` alone. */
function demo(options: DemoOptions, plugins: Record<string, PluginFactory>, deps: MainDeps): number {
  const { ruleset } = options
  const factory = Object.hasOwn(plugins, ruleset) ? plugins[ruleset]! : null
  const plugin = factory === null ? null : factory()
  if (plugin === null || plugin.kind !== 'ruleset') throw new HarnessError(`no ruleset '${ruleset}'`)
  const registry = new Registry()
  registry.addPlugin(plugin)
  const stocked = (map: MapData): MapData => ({ ...map, stocker: registry.defaultStocker() })
  const root = createCampaign(pyPath(options.campaign), ruleset === 'ose' ? ['ose', 'flextale'] : [ruleset], {
    mapData: stocked(DEMO_MAP), start: DEMO_START, party: pyCopy(DEMO_PARTY), settings: pyCopy(plugin.campaignSettings ?? {}) as PyDict<PyDict>,
    extraMaps: pyDict(Object.entries(DEMO_MAPS).map(([id, map]) => [id, stocked(map)])),
  })
  deps.stdout(`Demo campaign created at ${root}. Run: solo-harness serve ${root}`)
  return 0
}

/** The saved campaigns folder. With none saved, ask with `deps.prompt`, make the folder, and save it in `config`. */
async function campaignsFolder(config: string, deps: MainDeps, cwd: string): Promise<string> {
  const saved = savedCampaigns(config)
  if (saved !== null) return saved
  if (deps.prompt === undefined) {
    throw new HarnessError('no campaigns folder is saved yet: run solo-harness serve --campaigns DIR once to choose one')
  }
  const answer = await deps.prompt(`Where do you want to keep your campaigns? [${DEFAULT_CAMPAIGNS}] `)
  if (answer === null) throw new HarnessError('no campaigns folder chosen: run solo-harness serve --campaigns DIR')
  const folder = userPath(pyStrip(answer) || DEFAULT_CAMPAIGNS, deps.home, cwd)
  makeFolder(folder)
  saveCampaigns(config, folder)
  deps.stdout(`Saved ${folder} as your campaigns folder in ${config}.`)
  return folder
}

/** The text of uvicorn's error for a socket that cannot listen on `host` and `port`. */
function bindErrorText(error: unknown, host: string, port: number): string {
  const errno = -((error as NodeJS.ErrnoException).errno ?? 0)
  return `[Errno ${errno}] error while attempting to bind on address (${pyRepr(host)}, ${port}): ${pyStrerror(error).toLowerCase()}`
}

function makeFolder(folder: string): void {
  try {
    mkdirSync(folder, { recursive: true })
  } catch (error) {
    throw new UserConfigError(`cannot use ${folder} as the campaigns folder: ${pyOSErrorText(error, folder)}`, { cause: error })
  }
}

/** The folder that the answer `text` names: `~` is the home folder, and a relative path starts from `cwd`. */
function userPath(text: string, home: string, cwd: string): string {
  if (text === '~' || text.startsWith('~/')) return pyPath(home, text.slice(2))
  return pyPath(cwd, text)
}
