/**
 * The flags of `solo-harness serve`, read as `cli.py` reads them with argparse. The flags of the parts that are not
 * ported yet are refused with the ticket that ports them.
 */
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { HarnessError } from './errors.ts'
import { pyInt, pyIntText } from './python.ts'

export const DEFAULT_PORT = 8765
export const BIND_HOST = '0.0.0.0'

const REFEREES = ['sdk', 'none', 'scripted']

const SERVE_USAGE = `usage: solo-harness serve [-h] [--campaigns CAMPAIGNS] [--port PORT]
                          [--seed SEED] [--web-dist WEB_DIST]
                          [--referee {sdk,none,scripted}] [--script SCRIPT]
                          [--rules RULES] [--model MODEL] [--effort EFFORT]
                          [campaign]`

const TOP_USAGE = 'usage: solo-harness [-h] {serve,demo} ...'

/** A command line that argparse refuses: `text` is what it prints, and the exit code is 2. */
export class UsageError extends Error {
  readonly text: string

  constructor(message: string, serve: boolean) {
    super(message)
    this.name = 'UsageError'
    this.text = serve ? `${SERVE_USAGE}\nsolo-harness serve: error: ${message}` : `${TOP_USAGE}\nsolo-harness: error: ${message}`
  }
}

export interface ServeOptions {
  /** The campaign folder as the command line gives it, as `cli.py` prints it. */
  campaign?: string
  /** The folder of campaigns of `--campaigns`, as the command line gives it. */
  campaigns?: string
  port: number
  webDist: string
  referee: 'sdk' | 'none' | 'scripted'
  seed?: string
  /** The script file of `--script`, which `--referee scripted` needs. */
  script?: string
  /** The rules library of `--rules`. With none, `main` takes the default library. */
  rules?: string
  /** `--test-importers`: the Books screen shows the hidden importers, such as the fake one of the browser tests. */
  testImporters: boolean
}

const NOT_PORTED: Record<string, string> = {
  model: '#162',
  effort: '#162',
}

/**
 * The options of `serve` from `argv`, the arguments after `serve`. `repo` is the checkout whose `web/dist` is the
 * default web build.
 * Throws `UsageError` where argparse exits with code 2, and `HarnessError` for a part that is not ported.
 */
export function serveOptions(argv: string[], repo: string): ServeOptions {
  let parsed
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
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
      },
    })
  } catch (error) {
    throw usageError(error, argv)
  }
  const { values, positionals } = parsed
  for (const flag of ['port', 'seed'] as const) {
    const text = values[flag]
    if (text !== undefined && pyInt(text) === null) throw new UsageError(`argument --${flag}: invalid int value: '${text}'`, true)
  }
  if (!REFEREES.includes(values.referee)) {
    throw new UsageError(`argument --referee: invalid choice: '${values.referee}' (choose from ${REFEREES.join(', ')})`, true)
  }
  const [campaign, ...extra] = positionals
  if (extra.length > 0) throw new UsageError(`unrecognized arguments: ${extra.join(' ')}`, false)
  for (const [flag, ticket] of Object.entries(NOT_PORTED)) {
    if (values[flag as keyof typeof values] !== undefined) throw new HarnessError(`--${flag} is not ported yet (${ticket})`)
  }
  return {
    ...(campaign ? { campaign } : {}),
    ...(values.campaigns ? { campaigns: values.campaigns } : {}),
    port: values.port === undefined ? DEFAULT_PORT : pyInt(values.port)!,
    webDist: values['web-dist'] ?? join(repo, 'web', 'dist'),
    referee: values.referee as ServeOptions['referee'],
    ...(values.seed === undefined ? {} : { seed: pyIntText(values.seed)! }),
    ...(values.script === undefined ? {} : { script: values.script }),
    ...(values.rules ? { rules: values.rules } : {}),
    testImporters: values['test-importers'] === true,
  }
}

/**
 * Throw `HarnessError` for a Referee that `options` cannot run: the Agent SDK Referee, which is not ported, and a
 * scripted Referee with no script. `main` checks this after it chooses the campaigns folder, as `cli.py` does.
 */
export function checkReferee(options: ServeOptions): asserts options is ServeOptions & { referee: 'none' | 'scripted' } {
  if (options.referee === 'sdk') throw new HarnessError('--referee sdk is not ported yet: use --referee none or scripted (#162)')
  if (options.referee === 'scripted' && !options.script) throw new HarnessError('--referee scripted needs --script FILE')
}

/** The `UsageError` for an error of `parseArgs`: an unknown option, or an option with no value. */
function usageError(error: unknown, argv: string[]): unknown {
  if (!(error instanceof TypeError) || !('code' in error)) return error
  if (error.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') {
    const unknown = argv.find((arg) => arg.startsWith('-') && error.message.includes(`'${arg.split('=')[0]}'`))
    return new UsageError(`unrecognized arguments: ${unknown ?? error.message}`, false)
  }
  const flag = /'(--[a-z-]+)/.exec(error.message)?.[1]
  const valued = argv.find((arg) => flag !== undefined && arg.startsWith(`${flag}=`))
  if (valued !== undefined && /does not take an argument/.test(error.message)) {
    return new UsageError(`argument ${flag}: ignored explicit argument '${valued.slice(flag!.length + 1)}'`, true)
  }
  return new UsageError(flag ? `argument ${flag}: expected one argument` : error.message, true)
}
