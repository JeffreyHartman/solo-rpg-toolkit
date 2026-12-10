/**
 * The flags of `solo-harness serve`, read as `cli.py` reads them with argparse.
 */
import { join } from 'node:path'
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util'
import { formatHelp, formatUsage, type HelpItem, type ParserHelp } from './argparse-help.ts'
import { HarnessError } from './errors.ts'
import { pyInt, pyIntText } from './python.ts'

export const DEFAULT_PORT = 8765
export const BIND_HOST = '0.0.0.0'

const REFEREES = ['sdk', 'none', 'scripted']

const HELP_ITEM: HelpItem = { invocation: '-h, --help', help: 'show this help message and exit' }

const TOP_PARSER: ParserHelp = {
  prog: 'solo-harness',
  optionals: ['[-h]'],
  positionals: ['{serve,demo}', '...'],
  description: 'With no subcommand, runs serve.',
  sections: [
    {
      title: 'positional arguments',
      items: [{
        invocation: '{serve,demo}',
        subitems: [
          { invocation: 'serve', help: 'serve a campaign on the LAN (the default subcommand)' },
          { invocation: 'demo', help: 'create a campaign with a small hand-made map' },
        ],
      }],
    },
    { title: 'options', items: [HELP_ITEM] },
  ],
}

const SERVE_PARSER: ParserHelp = {
  prog: 'solo-harness serve',
  optionals: [
    '[-h]', '[--campaigns CAMPAIGNS]', '[--port PORT]', '[--seed SEED]', '[--web-dist WEB_DIST]',
    '[--referee {sdk,none,scripted}]', '[--script SCRIPT]', '[--rules RULES]', '[--model MODEL]', '[--effort EFFORT]',
  ],
  positionals: ['[campaign]'],
  description: 'Serve one campaign folder, or a folder of campaigns. With neither, serve the saved campaigns folder; ' +
    'with none saved, ask for one in a terminal and save it.',
  sections: [
    {
      title: 'positional arguments',
      items: [{ invocation: 'campaign', help: 'a campaign folder to open at start; it does not change the saved campaigns folder' }],
    },
    {
      title: 'options',
      items: [
        HELP_ITEM,
        {
          invocation: '--campaigns CAMPAIGNS',
          help: 'a folder of campaigns: the browser can create and open campaigns in it. It is saved as the default ' +
            'for the next serve, in $XDG_CONFIG_HOME/solo-rpg-toolkit/harness.json (default: ' +
            '~/.config/solo-rpg-toolkit/harness.json)',
        },
        { invocation: '--port PORT', help: `port to serve on (default: the first free port from ${DEFAULT_PORT} up)` },
        { invocation: '--seed SEED', help: 'seed for the dice; each opened campaign draws its own dice seed from it' },
        { invocation: '--web-dist WEB_DIST', help: 'built web app folder (default: web/dist in this checkout)' },
        {
          invocation: '--referee {sdk,none,scripted}',
          help: 'sdk: Claude through the Agent SDK on your plan; none: no Referee; scripted: the turns of --script, for tests',
        },
        {
          invocation: '--script SCRIPT',
          help: 'JSON {"dice": [...], "referee": [[{"say": text} | {"call": {tool, input}} | {"pause": seconds} | ' +
            '{"fail": error}, ...], ...]}: fixed dice for every campaign, and one list of steps per Referee turn',
        },
        {
          invocation: '--rules RULES',
          help: 'the rules library: one folder of markdown for each plugin (default: ' +
            '$XDG_DATA_HOME/solo-rpg-toolkit/rules, or ~/.local/share/solo-rpg-toolkit/rules)',
        },
        { invocation: '--model MODEL', help: "set the campaign's Referee model (default: keep it)" },
        { invocation: '--effort EFFORT', help: "set the campaign's Referee effort (default: keep it)" },
      ],
    },
  ],
}

const DEMO_PARSER: ParserHelp = {
  prog: 'solo-harness demo',
  optionals: ['[-h]', '[--ruleset RULESET]'],
  positionals: ['campaign'],
  sections: [
    { title: 'positional arguments', items: [{ invocation: 'campaign' }] },
    {
      title: 'options',
      items: [HELP_ITEM, { invocation: '--ruleset RULESET', help: 'the ruleset by name (default: ose, with the FlexTale generator)' }],
    },
  ],
}

const PARSERS = { serve: SERVE_PARSER, demo: DEMO_PARSER }

const SERVE_OPTIONS = {
  port: { type: 'string' },
  seed: { type: 'string' },
  'web-dist': { type: 'string' },
  referee: { type: 'string', default: 'sdk' },
  rules: { type: 'string' },
  campaigns: { type: 'string' },
  script: { type: 'string' },
  model: { type: 'string' },
  effort: { type: 'string' },
  'test-importers': { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
} as const satisfies ParseArgsOptionsConfig

const DEMO_OPTIONS = {
  ruleset: { type: 'string', default: 'ose' },
  help: { type: 'boolean', short: 'h' },
} as const satisfies ParseArgsOptionsConfig

const NEGATIVE_NUMBER = /^-\p{Nd}+$|^-\p{Nd}*\.\p{Nd}+$/u

/**
 * A command line that argparse refuses, with the exit code 2. `command` is the subcommand whose usage argparse prints,
 * or null for the usage of `solo-harness`.
 */
export class UsageError extends Error {
  readonly command: 'serve' | 'demo' | null

  constructor(message: string, command: 'serve' | 'demo' | null) {
    super(message)
    this.name = 'UsageError'
    this.command = command
  }

  /** What argparse prints, with its usage wrapped to `width`. */
  text(width: number): string {
    const parser = this.command === null ? TOP_PARSER : PARSERS[this.command]
    return `${formatUsage(parser, width)}\n${parser.prog}: error: ${this.message}`
  }
}

/** A command line that asks for the help of `parser`, with the exit code 0. */
export class HelpRequest extends Error {
  readonly parser: ParserHelp

  constructor(parser: ParserHelp) {
    super('help')
    this.name = 'HelpRequest'
    this.parser = parser
  }

  /** What argparse prints, wrapped to `width`. */
  text(width: number): string {
    return formatHelp(this.parser, width)
  }
}

/** The help of `solo-harness -h`. */
export function topHelpRequest(): HelpRequest {
  return new HelpRequest(TOP_PARSER)
}

export interface ServeOptions {
  /** The campaign folder as the command line gives it, as `cli.py` prints it. */
  campaign?: string
  /** The folder of campaigns of `--campaigns`, as the command line gives it. */
  campaigns?: string
  /** The port of `--port`. With none, `main` takes the first free port from `DEFAULT_PORT` up. */
  port?: number
  webDist: string
  referee: 'sdk' | 'none' | 'scripted'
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
 * Throws `UsageError` where argparse exits with code 2, and `HelpRequest` for `-h`.
 */
export function serveOptions(argv: string[], repo: string): ServeOptions {
  const args = argparseArgv(argv, SERVE_OPTIONS, 'serve')
  let parsed
  try {
    parsed = parseArgs({ args, allowPositionals: true, options: SERVE_OPTIONS })
  } catch (error) {
    throw usageError(error, args, 'serve', SERVE_PARSER)
  }
  const { values, positionals } = parsed
  if (values.help) throw new HelpRequest(SERVE_PARSER)
  for (const flag of ['port', 'seed'] as const) {
    const text = values[flag]
    if (text !== undefined && pyInt(text) === null) throw new UsageError(`argument --${flag}: invalid int value: '${text}'`, 'serve')
  }
  if (!REFEREES.includes(values.referee)) {
    throw new UsageError(`argument --referee: invalid choice: '${values.referee}' (choose from ${REFEREES.join(', ')})`, 'serve')
  }
  const [campaign, ...extra] = positionals
  if (extra.length > 0) throw new UsageError(`unrecognized arguments: ${extra.join(' ')}`, null)
  return {
    ...(campaign ? { campaign } : {}),
    ...(values.campaigns ? { campaigns: values.campaigns } : {}),
    ...(values.port === undefined ? {} : { port: pyInt(values.port)! }),
    webDist: values['web-dist'] ?? join(repo, 'web', 'dist'),
    referee: values.referee as ServeOptions['referee'],
    ...(values.seed === undefined ? {} : { seed: pyIntText(values.seed)! }),
    ...(values.script === undefined ? {} : { script: values.script }),
    ...(values.rules ? { rules: values.rules } : {}),
    testImporters: values['test-importers'] === true,
    ...(values.model === undefined ? {} : { model: values.model }),
    ...(values.effort === undefined ? {} : { effort: values.effort }),
  }
}

/**
 * Throw `HarnessError` for a scripted Referee with no script. `main` checks this after it chooses the campaigns folder,
 * as `cli.py` does.
 */
export function checkReferee(options: ServeOptions): void {
  if (options.referee === 'scripted' && !options.script) throw new HarnessError('--referee scripted needs --script FILE')
}

export interface DemoOptions {
  /** The folder of the new campaign, as the command line gives it. */
  campaign: string
  ruleset: string
}

/** The options of `demo` from `argv`, the arguments after `demo`. Throws `UsageError` and `HelpRequest` as argparse exits. */
export function demoOptions(argv: string[]): DemoOptions {
  const args = argparseArgv(argv, DEMO_OPTIONS, 'demo')
  let parsed
  try {
    parsed = parseArgs({ args, allowPositionals: true, options: DEMO_OPTIONS })
  } catch (error) {
    throw usageError(error, args, 'demo', DEMO_PARSER)
  }
  const { values, positionals } = parsed
  if (values.help) throw new HelpRequest(DEMO_PARSER)
  const [campaign, ...extra] = positionals
  if (campaign === undefined) throw new UsageError('the following arguments are required: campaign', 'demo')
  if (extra.length > 0) throw new UsageError(`unrecognized arguments: ${extra.join(' ')}`, null)
  return { campaign, ruleset: values.ruleset }
}

/**
 * `argv` rewritten so that `parseArgs` reads it as argparse reads it. A long option given by a prefix that names only
 * that option gets its full name, the value of an option joins it with `=` so that a negative number is a value, and
 * each positional goes after `--` so that a negative number is a positional.
 * Throws `UsageError` for a prefix that names more than one option.
 */
function argparseArgv(argv: string[], options: ParseArgsOptionsConfig, command: 'serve' | 'demo'): string[] {
  const flags: string[] = []
  const positionals: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (arg === '--') {
      positionals.push(...argv.slice(i + 1))
      break
    }
    if (!isOption(arg)) {
      positionals.push(arg)
      continue
    }
    if (!arg.startsWith('--')) {
      // argparse reads `-hx` as `-h`, and refuses a value after `-h=`.
      if (arg.startsWith('-h=')) throw new UsageError(`argument -h/--help: ignored explicit argument '${arg.slice(3)}'`, command)
      flags.push(arg.startsWith('-h') ? '-h' : arg)
      continue
    }
    const at = arg.indexOf('=')
    const name = longOption(at < 0 ? arg : arg.slice(0, at), arg, options, command)
    const next = argv[i + 1]
    if (at >= 0) {
      flags.push(`${name}${arg.slice(at)}`)
    } else if (options[name.slice(2)]?.type === 'string' && next !== undefined && next !== '--' && !isOption(next)) {
      flags.push(`${name}=${next}`)
      i++
    } else {
      flags.push(name)
    }
  }
  return [...flags, '--', ...positionals]
}

/** True for an argument that argparse reads as an option: it starts with `-`, and it is not `-` or a negative number. */
function isOption(arg: string): boolean {
  return arg.startsWith('-') && arg !== '-' && !NEGATIVE_NUMBER.test(arg)
}

/** The long option that `prefix` names in `options`, or `prefix` itself when it names none. */
function longOption(prefix: string, arg: string, options: ParseArgsOptionsConfig, command: 'serve' | 'demo'): string {
  const names = Object.keys(options).map((name) => `--${name}`)
  if (names.includes(prefix)) return prefix
  const matches = names.filter((name) => name.startsWith(prefix))
  if (matches.length > 1) throw new UsageError(`ambiguous option: ${arg} could match ${matches.join(', ')}`, command)
  return matches[0] ?? prefix
}

/**
 * The error to throw for an error of `parseArgs`: an unknown option, or an option with no value. argparse reports an
 * unknown option only at the end, so a `-h` beside one still asks for the help `help`.
 */
function usageError(error: unknown, argv: string[], command: 'serve' | 'demo', help: ParserHelp): unknown {
  if (!(error instanceof TypeError) || !('code' in error)) return error
  if (error.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') {
    if (argv.includes('-h') || argv.includes('--help')) return new HelpRequest(help)
    const unknown = argv.find((arg) => arg.startsWith('-') && arg !== '--' && error.message.includes(`'${arg.split('=')[0]}'`))
    return new UsageError(`unrecognized arguments: ${unknown ?? error.message}`, null)
  }
  const flag = /'(?:-[a-z], )?(--[a-z-]+)/.exec(error.message)?.[1]
  const valued = argv.find((arg) => flag !== undefined && arg.startsWith(`${flag}=`))
  if (valued !== undefined && /does not take an argument/.test(error.message)) {
    const name = flag === '--help' ? '-h/--help' : flag
    return new UsageError(`argument ${name}: ignored explicit argument '${valued.slice(flag!.length + 1)}'`, command)
  }
  return new UsageError(flag ? `argument ${flag}: expected one argument` : error.message, command)
}
