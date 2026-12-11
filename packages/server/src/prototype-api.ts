/**
 * PROTOTYPE, never merge (#169). The thin plugin API under test: the API log, the write rule check (A9), and the
 * path diff that names a forbidden write.
 *
 * The provisional answers A1 to A12 are on #148, and the gaps G1 to G17 are in the research note of #168.
 */
import { PluginError } from './errors.ts'
import type { State } from './state.ts'

export type Tier = 'stable' | 'open' | 'gap'

export interface LogEntry {
  plugin: string
  call: string
  tier: Tier
  /** The answer or gap that the call tests, for example "A11" or "G1". */
  tests: string
  detail: string
  outcome: 'ok' | 'refused' | 'warned'
  phase: 'load' | 'play'
  at?: number
}

const MAX_PLAY_ENTRIES = 150

/** The API log of one registry: every registration at load, and the runtime calls of play. */
export class ApiLog {
  entries: LogEntry[] = []

  add(entry: LogEntry): void {
    this.entries.push({ ...entry, at: Date.now() })
    const play = this.entries.filter((e) => e.phase === 'play')
    if (play.length > MAX_PLAY_ENTRIES) this.entries.splice(this.entries.indexOf(play[0]!), 1)
  }
}

/** Who owns what under A9: the ruleset owns every part except the plugin data of a different plugin. */
export interface Owner {
  plugin: string
  ruleset: boolean
  /** Every plugin of the campaign, so that a ruleset check can leave out the plugin data of the others. */
  plugins: readonly string[]
  /** A legacy plugin from before the rule: a forbidden write logs a warning and does not fail the command. */
  lenient: boolean
}

/** The parts of `state` that `owner` must not change, as one JSON text. */
function foreign(state: State, owner: Owner): unknown {
  const view = JSON.parse(JSON.stringify(state)) as Record<string, unknown>
  const combatPlugins = (view.combat as { plugins?: Record<string, unknown> } | null | undefined)?.plugins
  if (owner.ruleset) {
    const others: Record<string, unknown> = {}
    for (const other of owner.plugins) {
      if (other === owner.plugin) continue
      others[other] = view[other]
      if (combatPlugins && Object.hasOwn(combatPlugins, other)) others[`combat.plugins.${other}`] = combatPlugins[other]
    }
    return others
  }
  delete view[owner.plugin]
  if (combatPlugins) delete combatPlugins[owner.plugin]
  return view
}

/** The first path where `a` and `b` differ, for example `party.gear[0].quantity`, or null. */
export function firstDiff(a: unknown, b: unknown, path = 'state'): string | null {
  if (a === b) return null
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) {
    return path
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return `${path} (length ${a.length} to ${b.length})`
    for (let i = 0; i < a.length; i++) {
      const d = firstDiff(a[i], b[i], `${path}[${i}]`)
      if (d) return d
    }
    return null
  }
  const ka = a as Record<string, unknown>
  const kb = b as Record<string, unknown>
  for (const key of new Set([...Object.keys(ka), ...Object.keys(kb)])) {
    const d = firstDiff(ka[key], kb[key], `${path}.${key}`)
    if (d) return d
  }
  return null
}

/** One running plugin handler under the write rule check. `ctx.run` moves its baseline past an engine command. */
class Guard {
  private baseline: unknown
  readonly owner: Owner
  readonly handler: string
  readonly by: string
  private readonly log: ApiLog

  constructor(owner: Owner, handler: string, by: string, log: ApiLog, state: State) {
    this.owner = owner
    this.handler = handler
    this.by = by
    this.log = log
    this.baseline = foreign(state, owner)
  }

  check(state: State): void {
    const path = firstDiff(this.baseline, foreign(state, this.owner))
    if (path === null) return
    const who = this.by === this.owner.plugin ? `'${this.by}'` : `'${this.by}' (with the rights of '${this.owner.plugin}')`
    const message = `plugin ${who} changed ${path} in ${this.handler}, which it does not own`
    this.log.add({
      plugin: this.by, call: this.handler, tier: 'stable', tests: 'A9', detail: message,
      outcome: this.owner.lenient ? 'warned' : 'refused', phase: 'play',
    })
    if (!this.owner.lenient) throw new PluginError(message)
    this.baseline = foreign(state, this.owner)
  }

  rebase(state: State): void {
    this.baseline = foreign(state, this.owner)
  }
}

const guards: Guard[] = []

/** Run `fn` on `state` under the write rule check of `owner`. `by` names the plugin whose code runs. */
export function guarded<T>(owner: Owner, handler: string, by: string, log: ApiLog, state: State, fn: () => T): T {
  const guard = new Guard(owner, handler, by, log, state)
  guards.push(guard)
  try {
    const result = fn()
    guard.check(state)
    return result
  } finally {
    guards.pop()
  }
}

/** Check the innermost running handler before an engine command that it runs with `ctx.run`. */
export function beforeEngineCommand(state: State): void {
  guards.at(-1)?.check(state)
}

/** Take the engine command's writes into the baseline of the innermost running handler. */
export function afterEngineCommand(state: State): void {
  guards.at(-1)?.rebase(state)
}

/** The plugin whose handler runs now, or null. */
export function runningPlugin(): string | null {
  return guards.at(-1)?.by ?? null
}
