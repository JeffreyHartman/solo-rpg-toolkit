/**
 * The usage and help text of Python 3.12's argparse `HelpFormatter`, wrapped to a width as argparse wraps them.
 */
import { pyInt } from './python.ts'

/** One argument of the help: its invocation, such as `--port PORT`, its help, if any, and the choices of a subparsers group. */
export interface HelpItem {
  invocation: string
  help?: string
  subitems?: HelpItem[]
}

export interface HelpSection {
  title: string
  items: HelpItem[]
}

/**
 * What argparse knows of a parser to print its usage and help. `optionals` and `positionals` are the usage parts as
 * argparse 3.12 splits them, such as `[--port PORT]` or `{serve,demo}` and `...`.
 */
export interface ParserHelp {
  prog: string
  optionals: string[]
  positionals: string[]
  description?: string
  sections: HelpSection[]
}

/**
 * `shutil.get_terminal_size().columns - 2`, the width of argparse's `HelpFormatter`. `columns` is the width of the
 * terminal on standard output, if any.
 */
export function helpWidth(env: Readonly<Record<string, string | undefined>>, columns?: number): number {
  const fromEnv = env.COLUMNS === undefined ? null : pyInt(env.COLUMNS)
  if (fromEnv !== null && fromEnv > 0) return fromEnv - 2
  return (columns || 80) - 2
}

/** The usage line of `format_usage`, wrapped to `width` as argparse wraps it. */
export function formatUsage(parser: ParserHelp, width: number): string {
  const { prog, optionals, positionals } = parser
  const prefix = 'usage: '
  const usage = [prog, ...optionals, ...positionals].join(' ')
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
  if (prefix.length + prog.length <= 0.75 * width) {
    const indent = ' '.repeat(prefix.length + prog.length + 1)
    wrapped = [...lines([prog, ...optionals], indent, prefix), ...lines(positionals, indent)]
  } else {
    const indent = ' '.repeat(prefix.length)
    wrapped = lines([...optionals, ...positionals], indent)
    if (wrapped.length > 1) wrapped = [...lines(optionals, indent), ...lines(positionals, indent)]
    wrapped = [prog, ...wrapped]
  }
  return `${prefix}${wrapped.join('\n')}`
}

/** The text of `--help`, wrapped to `width` as argparse's `HelpFormatter` wraps it. */
export function formatHelp(parser: ParserHelp, width: number): string {
  const maxHelpPosition = Math.min(24, Math.max(width - 20, 4))
  const indented = parser.sections.flatMap((section) => section.items.flatMap((item) => [
    [item, 2] as const, ...(item.subitems ?? []).map((sub) => [sub, 4] as const),
  ]))
  const longest = Math.max(...indented.map(([item, indent]) => item.invocation.length + indent))
  const helpPosition = Math.min(longest + 2, maxHelpPosition)
  const helpWidth = Math.max(width - helpPosition, 11)
  const format = (item: HelpItem, indent: number) => {
    const head = ' '.repeat(indent) + item.invocation
    if (item.help === undefined) return head
    const actionWidth = helpPosition - indent - 2
    const helpLines = wrap(item.help, helpWidth)
    const header = item.invocation.length <= actionWidth
      ? `${' '.repeat(indent)}${item.invocation.padEnd(actionWidth)}  ${helpLines[0]!}`
      : `${head}\n${' '.repeat(helpPosition)}${helpLines[0]!}`
    return [header, ...helpLines.slice(1).map((line) => ' '.repeat(helpPosition) + line)].join('\n')
  }
  return [
    formatUsage(parser, width),
    ...(parser.description === undefined ? [] : [wrap(parser.description, Math.max(width, 11)).join('\n')]),
    ...parser.sections.map((section) => [`${section.title}:`, ...section.items.flatMap((item) => [
      format(item, 2), ...(item.subitems ?? []).map((sub) => format(sub, 4)),
    ])].join('\n')),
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
