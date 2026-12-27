/**
 * The Referee's path guard, ported from `referee/guard.py`: which tool calls may run, and on which paths. Both
 * adapters call `PathGuard.check` before every tool call.
 */
import { existsSync, statSync } from 'node:fs'
import { isAbsolute, sep } from 'node:path'
import type { CampaignPaths } from '../campaign.ts'
import { pyReadText, pyReplace, pyResolve, truthy, type PyValue, pyPath } from '../python.ts'
import { BLOCK_BEGIN, BLOCK_END, findBlock } from '../vault.ts'
import type { TurnKind } from './base.ts'

export const FILE_TOOLS = ['Read', 'Write', 'Edit', 'Glob', 'Grep'] as const
export const ENGINE_TOOL_PREFIX = 'mcp__engine__'

const WRITE_TOOLS = new Set(['Write', 'Edit'])
const GLOB_CHARS = '*?[{'
const MAX_ALTERNATIVES = 256
const OUTSIDE = 'The Referee can reach only the campaign vault and the referee folder.'
const PLAYER_VIEW = 'A write-up and a recap hold only what the player saw, so this turn can reach only the campaign vault.'
const ENGINE_FILE = 'The engine writes this file. Change mechanical state through the engine tools.'
const CONVERSATIONS = 'The harness keeps the saved Referee conversations there. They are not records.'
const SEARCH_CONVERSATIONS =
  'This search would reach the saved Referee conversations. Limit it to notes: a Glob pattern or a Grep glob that ends in .md, such as **/*.md.'
const ENGINE_BLOCK =
  'The engine writes the mechanical block between the engine markers. Leave it as it is, and change mechanical state through the engine tools.'

type ToolInput = Record<string, unknown>

/** A tool call names a path with a NUL character, which `Path.resolve` of the Python guard refused with `ValueError`. */
export class NulPathError extends Error {
  constructor() {
    super('embedded null character in path')
  }
}

export class PathGuard {
  private readonly paths: CampaignPaths
  private readonly roots: string[]
  private readonly referee: string
  private readonly conversations: string

  constructor(paths: CampaignPaths) {
    this.paths = paths
    this.referee = pyResolve(paths.referee)
    this.roots = [pyResolve(paths.vault), this.referee]
    this.conversations = pyResolve(paths.conversations)
  }

  /** The reason to deny this call in a turn of `kind`, or null to allow it. Only a turn of play reaches the referee folder. */
  check(tool: string, toolInput: ToolInput, kind: TurnKind = 'play'): string | null {
    if (tool.startsWith(ENGINE_TOOL_PREFIX)) return null
    if (!(FILE_TOOLS as readonly string[]).includes(tool)) return `The Referee has no ${tool} tool.`
    if (tool === 'Read' || tool === 'Write' || tool === 'Edit') {
      const raw = toolInput.file_path
      if (typeof raw !== 'string' || !raw) return `${tool} needs a file_path.`
      if (raw.includes('\0')) throw new NulPathError()
      const resolved = this.resolve(raw)
      if (resolved === null) return OUTSIDE
      if (kind !== 'play' && within(this.referee, resolved)) return PLAYER_VIEW
      if (within(this.conversations, resolved)) return CONVERSATIONS
      if (WRITE_TOOLS.has(tool) && this.paths.isEngineWritten(resolved)) return ENGINE_FILE
      if (WRITE_TOOLS.has(tool) && changesBlock(tool, resolved, toolInput)) return ENGINE_BLOCK
      return null
    }
    const searched: unknown[] = [toolInput.path]
    const pattern = toolInput[tool === 'Glob' ? 'pattern' : 'glob']
    let alternatives: string[] = []
    if (typeof pattern === 'string') {
      const expanded = expandBraces(pattern)
      if (expanded === null) return OUTSIDE
      alternatives = expanded
      for (const alternative of alternatives) {
        if (pathParts(alternative).includes('..')) return OUTSIDE
        searched.push(staticPrefix(alternative))
      }
    }
    const notesOnly = alternatives.length > 0 && alternatives.every((a) => a.endsWith('.md'))
    for (const raw of searched) {
      if (raw === undefined || raw === null) continue
      if (typeof raw === 'string' && raw.includes('\0')) throw new NulPathError()
      const resolved = typeof raw === 'string' ? this.resolve(raw) : null
      if (resolved === null) return OUTSIDE
      if (kind !== 'play' && within(this.referee, resolved)) return PLAYER_VIEW
      if (within(this.conversations, resolved)) return CONVERSATIONS
      if (within(resolved, this.conversations) && !notesOnly) return SEARCH_CONVERSATIONS
    }
    return null
  }

  /** Resolve `raw` against the vault, or null if it leaves the allowed roots. Resolving follows symlinks. */
  private resolve(raw: string): string | null {
    const parts = pathParts(raw)
    if (raw.startsWith('~') || parts.includes('..')) return null
    const resolved = pyResolve(isAbsolute(raw) ? raw : pyPath(this.paths.vault, raw))
    return this.roots.some((root) => within(root, resolved)) ? resolved : null
  }
}

function changesBlock(tool: string, resolved: string, toolInput: ToolInput): boolean {
  const current = existsSync(resolved) && statSync(resolved).isFile() ? pyReadText(resolved) : ''
  const span = findBlock(current)
  let result: string
  if (tool === 'Write') {
    const content = toolInput.content
    if (typeof content !== 'string') return true
    result = content
  } else {
    const old = toolInput.old_string
    const replacement = toolInput.new_string
    if (typeof old !== 'string' || typeof replacement !== 'string' || !old) return true
    if (span !== null && overlaps(current, old, span)) return true
    result = pyReplace(current, old, replacement, truthy(toolInput.replace_all as PyValue) ? -1 : 1)
  }
  if (span === null) return result.includes(BLOCK_BEGIN) || result.includes(BLOCK_END)
  const begins = result.split(BLOCK_BEGIN).length - 1
  const ends = result.split(BLOCK_END).length - 1
  if (begins !== 1 || ends !== 1) return true
  const newSpan = findBlock(result)
  return newSpan === null || result.slice(newSpan[0], newSpan[1]) !== current.slice(span[0], span[1])
}

function overlaps(text: string, old: string, span: [number, number]): boolean {
  let start = text.indexOf(old)
  while (start >= 0) {
    if (start < span[1] && start + old.length > span[0]) return true
    start = text.indexOf(old, start + 1)
  }
  return false
}

/** The leading parts of a glob pattern that hold no glob characters. */
function staticPrefix(pattern: string): string {
  const parts: string[] = []
  for (const part of pathParts(pattern)) {
    if ([...part].some((c) => GLOB_CHARS.includes(c))) break
    parts.push(part)
  }
  if (parts.length === 0) return '.'
  return parts[0] === '/' ? `/${parts.slice(1).join('/')}` : parts.join('/')
}

/** The parts of a path as `PurePath.parts` gives them: the root `/` kept, `..` kept, `.` and empty parts dropped. */
function pathParts(raw: string): string[] {
  const parts: string[] = []
  raw.split('/').forEach((part, i) => {
    if (part === '' && i === 0) {
      if (raw.startsWith('/')) parts.push('/')
    } else if (part !== '' && part !== '.') {
      parts.push(part)
    }
  })
  return parts
}

/**
 * Every pattern that `{a,b}` groups in `pattern` stand for, nested groups included. Null for unbalanced braces or more
 * than `MAX_ALTERNATIVES` patterns, which the guard denies.
 */
function expandBraces(pattern: string): string[] | null {
  const openAt = pattern.indexOf('{')
  if (openAt < 0) return pattern.includes('}') ? null : [pattern]
  let depth = 0
  const choices: string[] = []
  let start = openAt + 1
  let closedAt = -1
  for (let i = openAt; i < pattern.length; i++) {
    const char = pattern[i]!
    if (char === '{') depth++
    else if (char === '}') {
      depth--
      if (depth === 0) {
        choices.push(pattern.slice(start, i))
        closedAt = i
        break
      }
    } else if (char === ',' && depth === 1) {
      choices.push(pattern.slice(start, i))
      start = i + 1
    }
  }
  if (closedAt < 0) return null
  if (pattern.slice(0, openAt).includes('}')) return null
  const head = pattern.slice(0, openAt)
  const tail = pattern.slice(closedAt + 1)
  const expanded: string[] = []
  for (const choice of choices) {
    const more = expandBraces(head + choice + tail)
    if (more === null) return null
    expanded.push(...more)
    if (expanded.length > MAX_ALTERNATIVES) return null
  }
  return expanded
}

function within(folder: string, path: string): boolean {
  return path === folder || path.startsWith(folder + sep)
}
