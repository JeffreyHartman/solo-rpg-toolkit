/**
 * The `solo-ose-import` command, ported from `ose_import/cli.py`: writes the rules library copy of an OSE booklet or
 * tome from the player's PDF. `ose-import-cli.ts` passes in what reads the machine, so a test can drive `main`.
 */
import { execFile } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import { promisify } from 'node:util'
import { formatHelp, formatUsage, helpWidth, type ParserHelp } from '../argparse-help.ts'
import { isDir, isFile, pickPdfs } from '../books.ts'
import { RULES } from '../../../../plugins/ose/server/rule-index.ts'
import { byCodePoint, pyPath, pyStrip, type PyDict, type PyValue } from '../python.ts'
import { defaultRulesDir, section } from '../rulebook.ts'
import type { RuleSpecData } from '../rules.ts'
import { gitWorkTree } from '../worktree.ts'
import { LayoutError, parsePdftohtml } from './layout.ts'
import { render } from './markdown.ts'
import { FILE as OVERRIDES_FILE, loadOverrides, OverridesError, type Overrides } from './overrides.ts'
import { RefusedBookError, recognise, SPECS, UnrecognisedBookError, UnsupportedBookError, type BookSpec } from './spec.ts'

export const PLUGIN = 'ose'

/** Reads a PDF into pdftohtml XML. */
export type Extractor = (pdf: string) => string | Promise<string>

/** Raised when the PDF cannot be read, is not a supported booklet, or the output folder is not allowed. */
export class OseImportError extends Error {
  override name = 'OseImportError'
}

/** Raised when a PDF is not one of the supported booklets. */
export class UnrecognisedPdfError extends OseImportError {
  override name = 'UnrecognisedPdfError'
}

/** Raised when a PDF is an OSE book that is not imported: an unsupported tome, or another printing of a book. */
export class RefusedPdfError extends UnrecognisedPdfError {
  override name = 'RefusedPdfError'
}

/** Raised when a PDF is an OSE book that no release supports yet. A folder lists it as skipped. */
export class SkippedPdfError extends RefusedPdfError {
  override name = 'SkippedPdfError'
}

export interface Report {
  spec: BookSpec
  /** The written file, as `str(Path)` prints it. */
  path: string
  found: string[]
  missing: string[]
  unmatched: string[]
}

const run = promisify(execFile)
const MAX_OUTPUT = 1024 ** 3

/**
 * The stdout of `tool` with `args`, decoded as UTF-8 with bad bytes replaced, its stderr, and its exit code, as
 * `subprocess.run` returns them. A tool that is not on the PATH is an `OseImportError` that says to install poppler.
 */
export async function runTool(tool: string, args: readonly string[]): Promise<{ stdout: string; stderr: string; code: number }> {
  try {
    const done = await run(tool, args, { encoding: 'utf8', maxBuffer: MAX_OUTPUT })
    return { stdout: done.stdout, stderr: done.stderr, code: 0 }
  } catch (error) {
    const failed = error as NodeJS.ErrnoException & { stdout?: string; stderr?: string; code?: number | string; signal?: string }
    if (failed.code === 'ENOENT' || failed.code === 'EACCES') throw new OseImportError(`${tool} not found; install poppler-utils`, { cause: error })
    if (failed.stdout === undefined) throw error
    return { stdout: failed.stdout, stderr: failed.stderr ?? '', code: typeof failed.code === 'number' ? failed.code : -1 }
  }
}

/** The `pdftohtml -xml` output of the PDF, or of pages 1 to `last`. */
export async function pdftohtmlExtract(pdf: string, last?: number): Promise<string> {
  const pages = last ? ['-f', '1', '-l', String(last)] : []
  const done = await runTool('pdftohtml', ['-xml', '-i', '-q', '-enc', 'UTF-8', ...pages, '-stdout', pdf])
  if (done.code !== 0) throw new OseImportError(`pdftohtml failed: ${pyStrip(newlines(done.stderr))}`)
  return newlines(done.stdout)
}

/** The universal newlines of `text=True`: each `\r\n` and `\r` reads as `\n`. */
export function newlines(text: string): string {
  return text.replace(/\r\n?/g, '\n')
}

/**
 * Writes the markdown of the booklet at `pdf` to `<library>/ose/<file>`, with the tables corrected by
 * `<library>/ose/overrides.json`, and reports which rule index sections it holds. `rules` is the rule index.
 */
export async function importBook(
  pdf: string, library: string, extract: Extractor, specs: readonly BookSpec[] = SPECS, rules: PyDict<RuleSpecData> = RULES,
): Promise<Report> {
  let pages
  let spec
  try {
    pages = parsePdftohtml(await extract(pdf))
    spec = recognise(pages, specs)
  } catch (error) {
    const name = basename(pdf)
    if (error instanceof UnsupportedBookError) throw new SkippedPdfError(`${name}: ${error.message}`, { cause: error })
    if (error instanceof RefusedBookError) throw new RefusedPdfError(`${name}: ${error.message}`, { cause: error })
    if (error instanceof UnrecognisedBookError) throw new UnrecognisedPdfError(`${name}: ${error.message}`, { cause: error })
    if (error instanceof LayoutError) throw new OseImportError(`${name}: ${error.message}`, { cause: error })
    throw error
  }
  let text
  let unmatched
  try {
    const overrides = loadOverrides(pyPath(library, PLUGIN, OVERRIDES_FILE))
    ;[text, unmatched] = render(pages, spec, overrides.for(spec.file))
  } catch (error) {
    if (error instanceof OverridesError) throw new OseImportError(error.message, { cause: error })
    throw error
  }
  const path = pyPath(library, PLUGIN, spec.file)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text, 'utf8')
  const report: Report = { spec, path, found: [], missing: [], unmatched }
  for (const [key, rule] of Object.entries(rules)) {
    const place = placeIn(rule, spec.file)
    if (place === null) continue
    const held = section(text, place.heading, place.pages, place.parent) !== null
    ;(held ? report.found : report.missing).push(key)
  }
  return report
}

/**
 * Where the rule spec `rule` puts its text in `file`: its own file with its booklet pages, or one of its `also_in`
 * books with no pages. Null when it names no section of `file`.
 */
function placeIn(rule: RuleSpecData, file: string): { heading: string; pages: string | null; parent: string | null } | null {
  const heading = get(rule, 'heading')
  const parentValue = get(rule, 'parent')
  const parent = typeof parentValue === 'string' ? parentValue : null
  if (typeof heading !== 'string') return null
  if (get(rule, 'file') === file) {
    const pages = get(rule, 'pages')
    return { heading, pages: typeof pages === 'string' ? pages : null, parent }
  }
  const others = get(rule, 'also_in')
  for (const other of Array.isArray(others) ? others : []) {
    if (other === null || typeof other !== 'object' || Array.isArray(other) || other.file !== file) continue
    return { heading: typeof other.heading === 'string' ? other.heading : heading, pages: null, parent }
  }
  return null
}

function get(rule: RuleSpecData, key: string): PyValue {
  return Object.hasOwn(rule, key) ? rule[key] : null
}

/** A report line for each key of the overrides file that names no booklet file of `specs`, so its overrides never apply. */
export function strayOverrides(library: string, specs: readonly BookSpec[] = SPECS): string[] {
  let overrides: Overrides
  try {
    overrides = loadOverrides(pyPath(library, PLUGIN, OVERRIDES_FILE))
  } catch (error) {
    if (error instanceof OverridesError) return []
    throw error
  }
  const files = new Set(specs.map((spec) => spec.file))
  return Object.keys(overrides.data).sort(byCodePoint).filter((key) => !files.has(key)).map((key) => `overrides for ${key} match no booklet file`)
}

/** Throws `OseImportError` when `folder` is inside a git work tree, so book text never lands in a repository. */
export function checkOutsideGit(folder: string): void {
  const tree = gitWorkTree(folder)
  if (tree !== null) throw new OseImportError(`refusing to write inside a git work tree: ${tree}`)
}

/**
 * The lines that count every rule index section that has a file, each once: it resolves when any written file holds
 * it, so a booklet and a tome that both hold it count one section.
 */
function summary(reports: readonly Report[], rules: PyDict<RuleSpecData>): string[] {
  const files = new Set(reports.map((report) => report.spec.file))
  const resolved = new Set(reports.flatMap((report) => report.found))
  const keys = Object.entries(rules).filter(([, rule]) => typeof get(rule, 'file') === 'string' && get(rule, 'file')).map(([key]) => key)
  const missing = keys.filter((key) => !resolved.has(key))
  if (!missing.length) return [`All ${keys.length} rule index sections resolve, in ${files.size} files.`]
  return [`Found ${keys.length - missing.length} of ${keys.length} rule index sections in ${files.size} files; missing: ${missing.join(', ')}`]
}

const PARSER: ParserHelp = {
  prog: 'solo-ose-import',
  optionals: ['[-h]', '[--out OUT]'],
  positionals: ['path', '[path ...]'],
  description: 'Write the rules library text of your Old-School Essentials booklets and tomes from your PDFs.',
  sections: [
    {
      title: 'positional arguments',
      items: [{ invocation: 'path', help: 'a booklet or tome PDF, or a folder that is searched with its subfolders for them' }],
    },
    {
      title: 'options',
      items: [
        { invocation: '-h, --help', help: 'show this help message and exit' },
        { invocation: '--out OUT', help: 'rules library folder (default: $XDG_DATA_HOME/solo-rpg-toolkit/rules); the text goes to <out>/ose/' },
      ],
    },
  ],
}

/** A command line that argparse refuses, with its message. The exit code is 2. */
class UsageError extends Error {}

const OPTIONS = ['-h', '--help', '--out'] as const
type Option = (typeof OPTIONS)[number]
/** `sep` is true when `=` gave the explicit value, as in `-h=x`. */
type Optional = { option: Option | null; explicit: string | null; sep?: boolean }

const NEGATIVE_NUMBER = /^-\p{Nd}+$|^-\p{Nd}*\.\p{Nd}+$/u

/** argparse's `_parse_optional`: the option that `arg` names, an unknown option, or null for a positional. */
function parseOptional(arg: string): Optional | null {
  if (!arg.startsWith('-')) return null
  if ((OPTIONS as readonly string[]).includes(arg)) return { option: arg as Option, explicit: null }
  if (arg.length === 1) return null
  if (arg.includes('=')) {
    const at = arg.indexOf('=')
    const name = arg.slice(0, at)
    if ((OPTIONS as readonly string[]).includes(name)) return { option: name as Option, explicit: arg.slice(at + 1), sep: true }
  }
  const matches: Optional[] = []
  if (arg.startsWith('--')) {
    const at = arg.indexOf('=')
    const prefix = at < 0 ? arg : arg.slice(0, at)
    const explicit = at < 0 ? null : arg.slice(at + 1)
    for (const option of OPTIONS) if (option.startsWith(prefix)) matches.push({ option, explicit })
  } else {
    for (const option of OPTIONS) {
      if (option === arg.slice(0, 2)) matches.push({ option, explicit: arg.slice(2) })
      else if (option.startsWith(arg)) matches.push({ option, explicit: null })
    }
  }
  if (matches.length > 1) {
    throw new UsageError(`ambiguous option: ${arg} could match ${matches.map((m) => m.option).join(', ')}`)
  }
  if (matches.length === 1) return matches[0]!
  if (NEGATIVE_NUMBER.test(arg) || arg.includes(' ')) return null
  return { option: null, explicit: null }
}

/** The paths and the `--out` of `argv` as argparse reads them, or `help`. Throws `UsageError` where argparse exits with 2. */
function parseArgs(argv: readonly string[]): { paths: string[]; out: string | null } | 'help' {
  const optionals = new Map<number, Optional>()
  let pattern = ''
  for (const [i, arg] of argv.entries()) {
    if (pattern.includes('-')) {
      pattern += 'A'
    } else if (arg === '--') {
      pattern += '-'
    } else {
      const optional = parseOptional(arg)
      if (optional === null) {
        pattern += 'A'
      } else {
        optionals.set(i, optional)
        pattern += 'O'
      }
    }
  }
  let paths: string[] | null = null
  let out: string | null = null
  const extras: string[] = []
  const consumePositionals = (start: number): number => {
    if (paths !== null) return start
    const match = /^-*A[A-]*/.exec(pattern.slice(start))
    if (match === null) return start
    const values = argv.slice(start, start + match[0].length)
    const dashes = values.indexOf('--')
    if (dashes >= 0) values.splice(dashes, 1)
    paths = values
    return start + match[0].length
  }
  const consumeOptional = (start: number): number | 'help' => {
    const { option, explicit, sep } = optionals.get(start)!
    if (option === null) {
      extras.push(argv[start]!)
      return start + 1
    }
    if (option === '--out') {
      if (explicit !== null) {
        out = explicit
        return start + 1
      }
      if (pattern[start + 1] !== 'A') throw new UsageError('argument --out: expected one argument')
      out = argv[start + 1]!
      return start + 2
    }
    if (explicit !== null && (option === '--help' || explicit === '' || sep)) {
      throw new UsageError(`argument -h/--help: ignored explicit argument '${explicit}'`)
    }
    return 'help'
  }
  const indices = [...optionals.keys()]
  let start = 0
  while (indices.length && start <= Math.max(...indices)) {
    const next = Math.min(...indices.filter((i) => i >= start))
    if (start !== next) {
      const end = consumePositionals(start)
      if (end > start) {
        start = end
        continue
      }
    }
    if (!optionals.has(start)) {
      extras.push(...argv.slice(start, next))
      start = next
    }
    const after = consumeOptional(start)
    if (after === 'help') return 'help'
    start = after
  }
  const stop = consumePositionals(start)
  extras.push(...argv.slice(stop))
  if (paths === null) throw new UsageError('the following arguments are required: path')
  if (extras.length) throw new UsageError(`unrecognized arguments: ${extras.join(' ')}`)
  return { paths, out }
}

export interface MainDeps {
  /** Reads a PDF into pdftohtml XML. The default runs `pdftohtml`. */
  extract?: Extractor
  /** The environment, which can name the data folder of the rules library (`XDG_DATA_HOME`). */
  env: Readonly<Record<string, string | undefined>>
  /** The home folder, which holds the rules library when the environment names no data folder. */
  home: string
  stdout: (line: string) => void
  stderr: (line: string) => void
  /** The width of the terminal on standard output, if any. argparse wraps its usage and help to it when `COLUMNS` is not set. */
  columns?: number
  /** The booklets that the command recognises. The default is every shipped booklet. */
  specs?: readonly BookSpec[]
  /** The rule index whose sections the report counts. The default is the OSE rule index. */
  rules?: PyDict<RuleSpecData>
}

/** Run `solo-ose-import` with `argv`, and return the exit code. */
export async function main(argv: readonly string[], deps: MainDeps): Promise<number> {
  const width = helpWidth(deps.env, deps.columns)
  let args
  try {
    args = parseArgs(argv)
  } catch (error) {
    if (!(error instanceof UsageError)) throw error
    deps.stderr(formatUsage(PARSER, width))
    deps.stderr(`solo-ose-import: error: ${error.message}`)
    return 2
  }
  if (args === 'help') {
    deps.stdout(formatHelp(PARSER, width))
    return 0
  }
  const extract = deps.extract ?? ((pdf: string) => pdftohtmlExtract(pdf))
  const specs = deps.specs ?? SPECS
  const rules = deps.rules ?? RULES
  const library = args.out !== null ? pyPath(args.out) : defaultRulesDir(deps.env, deps.home)
  try {
    checkOutsideGit(library)
  } catch (error) {
    if (!(error instanceof OseImportError)) throw error
    deps.stderr(`error: ${error.message}`)
    return 2
  }
  let failed = false
  const reports: Report[] = []
  const skipped: string[] = []
  const refused: string[] = []
  const unrecognised: string[] = []
  for (const path of args.paths.map((p) => pyPath(p))) {
    const searched = isDir(path)
    const pdfs = searched ? await pickPdfs([path]) : [path]
    if (searched && !pdfs.length) {
      deps.stderr(`error: no PDF found in ${path}`)
      failed = true
    }
    for (const pdf of pdfs) {
      let report
      try {
        if (!isFile(pdf)) throw new OseImportError(`PDF not found: ${pdf}`)
        report = await importBook(pdf, library, extract, specs, rules)
      } catch (error) {
        if (error instanceof UnrecognisedPdfError) {
          if (!searched) {
            deps.stderr(`error: ${error.message}`)
            failed = true
          } else if (error instanceof SkippedPdfError) {
            skipped.push(error.message)
          } else if (error instanceof RefusedPdfError) {
            refused.push(error.message)
          } else {
            unrecognised.push(pdf)
          }
          continue
        }
        if (!(error instanceof OseImportError)) throw error
        deps.stderr(`error: ${error.message}`)
        failed = true
        continue
      }
      reports.push(report)
      const total = report.found.length + report.missing.length
      deps.stdout(`${report.spec.file}: Found ${report.found.length} of ${total} rule index sections, written to ${report.path}`)
      if (report.missing.length) deps.stderr(`missing: ${report.missing.join(', ')}`)
      if (report.unmatched.length) deps.stderr(`${report.spec.file}: overrides that matched no table: ${report.unmatched.join('; ')}`)
    }
  }
  if (reports.length) for (const line of strayOverrides(library, specs)) deps.stderr(line)
  for (const line of skipped) deps.stdout(`skipped: ${line}`)
  for (const line of refused) deps.stdout(`refused: ${line}`)
  if (unrecognised.length) {
    deps.stdout('not recognised:')
    for (const pdf of unrecognised) deps.stdout(`  ${pdf}`)
  }
  if (reports.length > 1) deps.stdout(summary(reports, rules).join('\n'))
  return failed ? 2 : 0
}
