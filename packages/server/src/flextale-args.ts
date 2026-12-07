/**
 * The command line of `solo-flextale-import`, read as Python 3.12's argparse reads the parser of `flextale_import.main`,
 * with its usage, help and error text.
 */
import { pyInt, pyRepr } from './python.ts'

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
    throw new ArgsExit(2, `${formatUsage(width)}\n${PROG}: error: ${error.message}`)
  }
}

/** `shutil.get_terminal_size().columns - 2`, the width of argparse's `HelpFormatter`. */
function helpWidth(env: Readonly<Record<string, string | undefined>>, columns?: number): number {
  const fromEnv = env.COLUMNS === undefined ? null : pyInt(env.COLUMNS)
  if (fromEnv !== null && fromEnv > 0) return fromEnv - 2
  return (columns || 80) - 2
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
    if (action === HELP) throw new ArgsExit(0, formatHelp(width))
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

/** The usage line of `format_usage`, wrapped to `width` as argparse wraps it. */
function formatUsage(width: number): string {
  const prefix = 'usage: '
  const optParts = ['[-h]', '[--overrides OVERRIDES]']
  const posParts = ['pdf', '[out]']
  const usage = [PROG, ...optParts, ...posParts].join(' ')
  if (prefix.length + usage.length <= width) return `${prefix}${usage}`
  const lines = (parts: string[], indent: string, first?: string): string[] => {
    const out: string[] = []
    let line: string[] = []
    let lineLength = (first ?? indent).length - 1
    for (const part of parts) {
      if (lineLength + 1 + part.length > width && line.length) {
        out.push(indent + line.join(' '))
        line = []
        lineLength = indent.length - 1
      }
      line.push(part)
      lineLength += part.length + 1
    }
    if (line.length) out.push(indent + line.join(' '))
    if (first !== undefined) out[0] = out[0]!.slice(indent.length)
    return out
  }
  let wrapped: string[]
  if (prefix.length + PROG.length <= 0.75 * width) {
    const indent = ' '.repeat(prefix.length + PROG.length + 1)
    wrapped = [...lines([PROG, ...optParts], indent, prefix), ...lines(posParts, indent)]
  } else {
    const indent = ' '.repeat(prefix.length)
    wrapped = lines([...optParts, ...posParts], indent)
    if (wrapped.length > 1) wrapped = [...lines(optParts, indent), ...lines(posParts, indent)]
    wrapped = [PROG, ...wrapped]
  }
  return `${prefix}${wrapped.join('\n')}`
}

/** The text of `--help`, wrapped to `width` as argparse's `HelpFormatter` wraps it. */
function formatHelp(width: number): string {
  const maxHelpPosition = Math.min(24, Math.max(width - 20, 4))
  const longest = Math.max(...[PDF, OUT, HELP, OVERRIDES].map((a) => a.invocation.length)) + 2
  const helpPosition = Math.min(longest + 2, maxHelpPosition)
  const helpWidth = Math.max(width - helpPosition, 11)
  const actionWidth = helpPosition - 2 - 2
  const item = (action: Action) => {
    const helpLines = wrap(action.help, helpWidth)
    const header = action.invocation.length <= actionWidth
      ? `  ${action.invocation.padEnd(actionWidth)}  ${helpLines[0]!}`
      : `  ${action.invocation}\n${' '.repeat(helpPosition)}${helpLines[0]!}`
    return [header, ...helpLines.slice(1).map((line) => ' '.repeat(helpPosition) + line)].join('\n')
  }
  return [
    formatUsage(width),
    wrap(DESCRIPTION, Math.max(width, 11)).join('\n'),
    ['positional arguments:', item(PDF), item(OUT)].join('\n'),
    ['options:', item(HELP), item(OVERRIDES)].join('\n'),
  ].join('\n\n')
}

const WS = '[\\t\\n\\x0b\\x0c\\r ]'
const NWS = '[^\\t\\n\\x0b\\x0c\\r ]'
const WP = `[\\w!"'&.,?]`
const LT = '[A-Za-z_]'
const WORDSEP = new RegExp(
  `(${WS}+|(?<=${WP})-{2,}(?=\\w)|${NWS}+?(?:-(?:(?<=${LT}{2}-)|(?<=${LT}-${LT}-))(?=${LT}-?${LT})|(?=${WS}|$)|(?<=${WP})(?=-{2,}\\w)))`,
)

/** `textwrap.wrap(text, width)` of Python 3.12 for ASCII text with single spaces, which breaks after hyphens. */
function wrap(text: string, width: number): string[] {
  const chunks = text.split(WORDSEP).filter((chunk) => chunk).reverse()
  const lines: string[] = []
  while (chunks.length) {
    const line: string[] = []
    let length = 0
    if (lines.length && chunks.at(-1)!.trim() === '') chunks.pop()
    while (chunks.length && length + chunks.at(-1)!.length <= width) {
      length += chunks.at(-1)!.length
      line.push(chunks.pop()!)
    }
    if (chunks.length && chunks.at(-1)!.length > width) {
      const spaceLeft = width < 1 ? 1 : width - length
      const chunk = chunks.at(-1)!
      let end = spaceLeft
      if (chunk.length > spaceLeft) {
        const hyphen = chunk.lastIndexOf('-', spaceLeft - 1)
        if (hyphen > 0 && [...chunk.slice(0, hyphen)].some((c) => c !== '-')) end = hyphen + 1
      }
      line.push(chunk.slice(0, end))
      chunks[chunks.length - 1] = chunk.slice(end)
    }
    if (line.length && line.at(-1)!.trim() === '') line.pop()
    if (line.length) lines.push(line.join(''))
  }
  return lines
}
