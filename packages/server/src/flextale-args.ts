/**
 * The command line of `solo-flextale-import`, read as Python 3.12's argparse reads the parser of `flextale_import.main`,
 * with its usage, help and error text.
 */
import { formatHelp, formatUsage, helpWidth, type ParserHelp } from './argparse-help.ts'
import { pyRepr } from './python.ts'

const PROG = 'solo-flextale-import'
const DESCRIPTION = 'Write the FlexTale QuickStart tables from your PDF as table JSON.'

/** The arguments of one run. `out` and `overrides` are undefined when the command line leaves them out. */
export interface FlextaleArgs {
  pdf: string
  out?: string
  overrides?: string
}

/** Where argparse exits: with code 0 and the help on standard output, or with code 2 and an error on standard error. */
export class ArgsExit extends Error {
  readonly code: 0 | 2
  readonly text: string

  constructor(code: 0 | 2, text: string) {
    super(text)
    this.name = 'ArgsExit'
    this.code = code
    this.text = text
  }
}

interface Action {
  dest: 'help' | 'overrides' | 'pdf' | 'out'
  optionStrings: string[]
  /** The pattern of `_get_nargs_pattern`, which a run of `A`, `O` and `-` letters must match from its start. */
  pattern: RegExp
  invocation: string
  help: string
}

const HELP: Action = {
  dest: 'help', optionStrings: ['-h', '--help'], pattern: /^([AO]{0})/, invocation: '-h, --help',
  help: 'show this help message and exit',
}
const OVERRIDES: Action = {
  dest: 'overrides', optionStrings: ['--overrides'], pattern: /^([A])/, invocation: '--overrides OVERRIDES',
  help: "JSON file of corrections for the book's range errors (default: <out>/overrides.json if present)",
}
const PDF: Action = {
  dest: 'pdf', optionStrings: [], pattern: /^(-*A-*)/, invocation: 'pdf',
  help: 'path to the FlexTale Solo Adventuring Toolkit PDF',
}
const OUT: Action = {
  dest: 'out', optionStrings: [], pattern: /^(-*A?-*)/, invocation: 'out',
  help: 'output data folder (default: $XDG_DATA_HOME/solo-rpg-toolkit/flextale)',
}
const PARSER: ParserHelp = {
  prog: PROG,
  optionals: ['[-h]', '[--overrides OVERRIDES]'],
  positionals: ['pdf', '[out]'],
  description: DESCRIPTION,
  sections: [
    { title: 'positional arguments', items: [PDF, OUT] },
    { title: 'options', items: [HELP, OVERRIDES] },
  ],
}
const OPTION_STRINGS = new Map<string, Action>([['-h', HELP], ['--help', HELP], ['--overrides', OVERRIDES]])
const NEGATIVE_NUMBER = /^-\p{Nd}+$|^-\p{Nd}*\.\p{Nd}+$/u

type OptionTuple = [Action | null, string, string | null, string | null]

class ArgumentError extends Error {}

function argumentError(action: Action | null, message: string): ArgumentError {
  return new ArgumentError(action === null ? message : `argument ${action.optionStrings.join('/') || action.dest}: ${message}`)
}

/**
 * The arguments of `argv`. `env` gives `COLUMNS`, and `columns` is the width of the terminal on standard output, if
 * any: argparse wraps its text to them.
 *
 * @throws ArgsExit where argparse prints the help or an error and exits.
 */
export function flextaleArgs(argv: readonly string[], env: Readonly<Record<string, string | undefined>>, columns?: number): FlextaleArgs {
  const width = helpWidth(env, columns)
  try {
    const values: Partial<Record<Action['dest'], string>> = {}
    const extras = parseKnownArgs([...argv], values, width)
    if (extras.length) throw new ArgumentError(`unrecognized arguments: ${extras.join(' ')}`)
    return {
      pdf: values.pdf!,
      ...(values.out === undefined ? {} : { out: values.out }),
      ...(values.overrides === undefined ? {} : { overrides: values.overrides }),
    }
  } catch (error) {
    if (!(error instanceof ArgumentError)) throw error
    throw new ArgsExit(2, `${formatUsage(PARSER, width)}\n${PROG}: error: ${error.message}`)
  }
}

function parseOptional(arg: string): OptionTuple[] | null {
  if (!arg || arg[0] !== '-') return null
  const known = OPTION_STRINGS.get(arg)
  if (known) return [[known, arg, null, null]]
  if (arg.length === 1) return null
  const [optionString, sep, explicitArg] = partition(arg, '=')
  const withValue = OPTION_STRINGS.get(optionString)
  if (sep && withValue) return [[withValue, optionString, sep, explicitArg]]
  const tuples = optionTuples(arg)
  if (tuples.length) return tuples
  if (NEGATIVE_NUMBER.test(arg)) return null
  if (arg.includes(' ')) return null
  return [[null, arg, null, null]]
}

function optionTuples(arg: string): OptionTuple[] {
  const result: OptionTuple[] = []
  const [prefix, sep, explicitArg] = partition(arg, '=')
  const explicit: [string | null, string | null] = sep ? [sep, explicitArg] : [null, null]
  if (arg[1] === '-') {
    for (const [option, action] of OPTION_STRINGS) if (option.startsWith(prefix)) result.push([action, option, ...explicit])
    return result
  }
  const shortPrefix = arg.slice(0, 2)
  for (const [option, action] of OPTION_STRINGS) {
    if (option === shortPrefix) result.push([action, option, '', arg.slice(2)])
    else if (option.startsWith(prefix)) result.push([action, option, ...explicit])
  }
  return result
}

function partition(text: string, separator: string): [string, string, string] {
  const at = text.indexOf(separator)
  return at < 0 ? [text, '', ''] : [text.slice(0, at), separator, text.slice(at + separator.length)]
}

function matchArgument(action: Action, pattern: string): number {
  const match = action.pattern.exec(pattern)
  if (match === null) throw argumentError(action, 'expected one argument')
  return match[1]!.length
}

function matchPartial(actions: Action[], pattern: string): number[] {
  for (let i = actions.length; i > 0; i--) {
    const regex = new RegExp(`^${actions.slice(0, i).map((a) => a.pattern.source.slice(1)).join('')}`)
    const match = regex.exec(pattern)
    if (match === null) continue
    const result = match.slice(1).map((group) => group.length)
    const end = match[0].length
    if (end < pattern.length && pattern[end] === 'O') while (result.length && !result.at(-1)) result.pop()
    return result
  }
  return []
}

/** `_parse_known_args` of argparse for this parser: it fills `values` and returns the extra arguments. */
function parseKnownArgs(args: string[], values: Partial<Record<Action['dest'], string>>, width: number): string[] {
  const optionIndices = new Map<number, OptionTuple[]>()
  let pattern = ''
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--') {
      pattern += '-' + 'A'.repeat(args.length - i - 1)
      break
    }
    const tuples = parseOptional(args[i]!)
    if (tuples === null) {
      pattern += 'A'
    } else {
      optionIndices.set(i, tuples)
      pattern += 'O'
    }
  }

  const seen = new Set<Action>()
  const takeAction = (action: Action, strings: string[]) => {
    seen.add(action)
    if (action === HELP) throw new ArgsExit(0, formatHelp(PARSER, width))
    if (strings.length) values[action.dest] = strings[0]!
  }

  const extras: string[] = []
  const consumeOptional = (startIndex: number): number => {
    const tuples = optionIndices.get(startIndex)!
    if (tuples.length > 1) {
      const options = tuples.map(([, option]) => option).join(', ')
      throw argumentError(null, `ambiguous option: ${args[startIndex]!} could match ${options}`)
    }
    let [action, optionString, sep, explicitArg] = tuples[0]!
    const actionTuples: [Action, string[]][] = []
    let stop: number
    for (;;) {
      if (action === null) {
        extras.push(args[startIndex]!)
        return startIndex + 1
      }
      if (explicitArg !== null) {
        const argCount = matchArgument(action, 'A')
        if (argCount === 0 && optionString[1] !== '-' && explicitArg !== '') {
          if (sep || explicitArg[0] === '-') throw argumentError(action, `ignored explicit argument ${pyRepr(explicitArg)}`)
          actionTuples.push([action, []])
          optionString = `-${explicitArg[0]!}`
          const next = OPTION_STRINGS.get(optionString)
          if (next) {
            action = next
            explicitArg = explicitArg.slice(1)
            if (!explicitArg) {
              sep = explicitArg = null
            } else if (explicitArg[0] === '=') {
              sep = '='
              explicitArg = explicitArg.slice(1)
            } else {
              sep = ''
            }
          } else {
            extras.push(`-${explicitArg}`)
            stop = startIndex + 1
            break
          }
        } else if (argCount === 1) {
          stop = startIndex + 1
          actionTuples.push([action, [explicitArg]])
          break
        } else {
          throw argumentError(action, `ignored explicit argument ${pyRepr(explicitArg)}`)
        }
      } else {
        const start = startIndex + 1
        const argCount = matchArgument(action, pattern.slice(start))
        stop = start + argCount
        actionTuples.push([action, args.slice(start, stop)])
        break
      }
    }
    for (const [taken, strings] of actionTuples) takeAction(taken, strings)
    return stop
  }

  let positionals = [PDF, OUT]
  const consumePositionals = (startIndex: number): number => {
    const counts = matchPartial(positionals, pattern.slice(startIndex))
    for (const [k, count] of counts.entries()) {
      const strings = args.slice(startIndex, startIndex + count)
      if (pattern.slice(startIndex, startIndex + count).includes('-')) strings.splice(strings.indexOf('--'), 1)
      startIndex += count
      takeAction(positionals[k]!, strings)
    }
    positionals = positionals.slice(counts.length)
    return startIndex
  }

  let startIndex = 0
  const maxOptionIndex = optionIndices.size ? Math.max(...optionIndices.keys()) : -1
  while (startIndex <= maxOptionIndex) {
    const nextOptionIndex = Math.min(...[...optionIndices.keys()].filter((index) => index >= startIndex))
    if (startIndex !== nextOptionIndex) {
      const positionalsEnd = consumePositionals(startIndex)
      if (positionalsEnd > startIndex) {
        startIndex = positionalsEnd
        continue
      }
      startIndex = positionalsEnd
    }
    if (!optionIndices.has(startIndex)) {
      extras.push(...args.slice(startIndex, nextOptionIndex))
      startIndex = nextOptionIndex
    }
    startIndex = consumeOptional(startIndex)
  }
  const stopIndex = consumePositionals(startIndex)
  extras.push(...args.slice(stopIndex))
  if (!seen.has(PDF)) throw argumentError(null, 'the following arguments are required: pdf')
  return extras
}
