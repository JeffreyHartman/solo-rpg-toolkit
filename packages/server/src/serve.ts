/** The command line of `solo-harness`: the help, and the options of `serve` and `demo`. */
import { join } from 'node:path'
import type { ParseArgsOptionsConfig } from 'node:util'
import { readCommandLine, usageError } from './command-line.ts'
import { HarnessError } from './errors.ts'

export const DEFAULT_PORT = 8765
const MAX_PORT = 65535
export const BIND_HOST = '0.0.0.0'

const REFEREES = ['sdk', 'none', 'scripted'] as const

export const HARNESS_HELP = `usage: solo-harness [-h] {serve,demo} ...

With no subcommand, runs serve.

subcommands:
  serve       serve a campaign on the LAN (the default subcommand)
  demo        create a campaign with a small hand-made map

options:
  -h, --help  show this help message and exit

Run "solo-harness serve -h" or "solo-harness demo -h" for the options of each.`

const SERVE_HELP = `usage: solo-harness serve [options] [campaign]

Serve one campaign folder, or a folder of campaigns. With neither, serve the
saved campaigns folder; with none saved, ask for one in a terminal and save it.

arguments:
  campaign            a campaign folder to open at start; it does not change the
                      saved campaigns folder

options:
  -h, --help          show this help message and exit
  --campaigns DIR     a folder of campaigns: the browser can create and open
                      campaigns in it. It is saved as the default for the next
                      serve, in $XDG_CONFIG_HOME/solo-rpg-toolkit/harness.json
                      (default: ~/.config/solo-rpg-toolkit/harness.json)
  --port PORT         port to serve on (default: the first free port from
                      ${DEFAULT_PORT} up)
  --seed SEED         a whole number that seeds the dice; each opened campaign
                      draws its own dice seed from it
  --web-dist DIR      built web app folder (default: web/dist in this checkout)
  --referee REFEREE   sdk: Claude through the Agent SDK on your plan (the
                      default); none: no Referee; scripted: the turns of
                      --script, for tests
  --script FILE       JSON {"dice": [...], "referee": [[{"say": text} |
                      {"call": {tool, input}} | {"pause": seconds} |
                      {"fail": error}, ...], ...]}: fixed dice for every
                      campaign, and one list of steps per Referee turn
  --rules DIR         the rules library: one folder of markdown for each plugin
                      (default: $XDG_DATA_HOME/solo-rpg-toolkit/rules, or
                      ~/.local/share/solo-rpg-toolkit/rules)
  --model MODEL       set the campaign's Referee model (default: keep it)
  --effort EFFORT     set the campaign's Referee effort (default: keep it)
  --test-importers    show the hidden importers on the Books screen, for tests`

const DEMO_HELP = `usage: solo-harness demo [-h] [--ruleset RULESET] campaign

arguments:
  campaign           the folder of the new campaign

options:
  -h, --help         show this help message and exit
  --ruleset RULESET  the ruleset by name (default: ose, with the FlexTale
                     generator)`

export const SERVE_OPTIONS = {
  campaigns: { type: 'string' },
  port: { type: 'string' },
  seed: { type: 'string' },
  'web-dist': { type: 'string' },
  referee: { type: 'string', default: 'sdk' },
  script: { type: 'string' },
  rules: { type: 'string' },
  model: { type: 'string' },
  effort: { type: 'string' },
  'test-importers': { type: 'boolean' },
} as const satisfies ParseArgsOptionsConfig

export interface ServeOptions {
  /** The campaign folder as the command line gives it. */
  campaign?: string
  /** The folder of campaigns of `--campaigns`, as the command line gives it. */
  campaigns?: string
  /** The port of `--port`. With none, `main` takes the first free port from `DEFAULT_PORT` up. */
  port?: number
  webDist: string
  referee: (typeof REFEREES)[number]
  seed?: string
  /** The script file of `--script`, which `--referee scripted` needs. */
  script?: string
  /** The rules library of `--rules`. With none, `main` takes the default library. */
  rules?: string
  /** `--test-importers`: the Books screen shows the hidden importers, such as the fake one of the browser tests. */
  testImporters: boolean
  /** The Referee model of `--model`, which the Agent SDK Referee saves in the campaign settings before it starts. */
  model?: string
  /** The Referee effort of `--effort`, saved as `model` is. */
  effort?: string
}

/**
 * The options of `serve` from `argv`, the arguments after `serve`. `repo` is the checkout whose `web/dist` is the
 * default web build.
 *
 * @throws CommandLineExit for `-h` and for a wrong command line.
 */
export function serveOptions(argv: string[], repo: string): ServeOptions {
  const { values, positionals } = readCommandLine(argv, SERVE_OPTIONS, SERVE_HELP)
  const { port, seed } = values
  if (port !== undefined && !(/^\d+$/.test(port) && Number(port) <= MAX_PORT)) {
    throw usageError(SERVE_HELP, `--port must be a whole number from 0 to ${MAX_PORT}, not '${port}'`)
  }
  if (seed !== undefined && !/^-?\d+$/.test(seed)) throw usageError(SERVE_HELP, `--seed must be a whole number, not '${seed}'`)
  const referee = REFEREES.find((name) => name === values.referee)
  if (referee === undefined) throw usageError(SERVE_HELP, `--referee must be one of ${REFEREES.join(', ')}, not '${values.referee}'`)
  const [campaign, extra] = positionals
  if (extra !== undefined) throw usageError(SERVE_HELP, `serve takes one campaign folder: remove '${extra}'`)
  return {
    ...(campaign ? { campaign } : {}),
    ...(values.campaigns ? { campaigns: values.campaigns } : {}),
    ...(port === undefined ? {} : { port: Number(port) }),
    webDist: values['web-dist'] ?? join(repo, 'web', 'dist'),
    referee,
    ...(seed === undefined ? {} : { seed }),
    ...(values.script === undefined ? {} : { script: values.script }),
    ...(values.rules ? { rules: values.rules } : {}),
    testImporters: values['test-importers'] === true,
    ...(values.model === undefined ? {} : { model: values.model }),
    ...(values.effort === undefined ? {} : { effort: values.effort }),
  }
}

/** Throw `HarnessError` for a scripted Referee with no script. `main` checks this after it chooses the campaigns folder. */
export function checkReferee(options: ServeOptions): void {
  if (options.referee === 'scripted' && !options.script) throw new HarnessError('--referee scripted needs --script FILE')
}

export interface DemoOptions {
  /** The folder of the new campaign, as the command line gives it. */
  campaign: string
  ruleset: string
}

/**
 * The options of `demo` from `argv`, the arguments after `demo`.
 *
 * @throws CommandLineExit for `-h` and for a wrong command line.
 */
export function demoOptions(argv: string[]): DemoOptions {
  const { values, positionals } = readCommandLine(argv, { ruleset: { type: 'string', default: 'ose' } }, DEMO_HELP)
  const [campaign, extra] = positionals
  if (campaign === undefined) throw usageError(DEMO_HELP, 'demo needs a folder for the new campaign')
  if (extra !== undefined) throw usageError(DEMO_HELP, `demo takes one campaign folder: remove '${extra}'`)
  return { campaign, ruleset: values.ruleset }
}
