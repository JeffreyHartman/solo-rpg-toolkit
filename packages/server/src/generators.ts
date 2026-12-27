/**
 * The generator side of `make_map`, ported from `generators.py`: run a registered `make` procedure and turn what it
 * returns into a map to store.
 *
 *     {type: "make_map", source: "generator", map, plugin, procedure, reason,
 *      params?: {name: value}, facts?: {key: value}, name?: str, stocker?: str | null}
 *
 * `name` replaces the name that the procedure gives the map. `makeMap` gives the map its stocker.
 */
import { IllegalActionError } from './errors.ts'
import { DEFAULT_GRID } from './mapstate.ts'
import { isDict } from './narrow.ts'
import { isWholeNumber, byCodePoint, pyCopy, pyDict, pyGet, pyRepr, pyStr, truthy, type PyDict, type PyValue } from './python.ts'
import type { CommandContext, MakeParam, MakeProcedure } from './registry.ts'

/**
 * Run the `make` procedure that `command` names. Return the map, its entrance area, and each problem of the entrance.
 * Throws `IllegalActionError` for an unknown procedure or a bad parameter.
 */
export function generatorMap(
  command: Record<string, unknown>, makers: Map<string, MakeProcedure>, ctx: CommandContext,
): [PyDict<PyValue>, unknown, string[]] {
  const maker = [...makers.values()].find((m) => m.plugin === command.plugin && m.name === command.procedure)
  if (maker === undefined) {
    const known = [...makers.values()].map((m) => `${m.plugin}/${m.name}`).join(', ') || 'none'
    throw new IllegalActionError(`no make procedure '${pyStr(command.plugin)}/${pyStr(command.procedure)}' (make procedures: ${known})`)
  }
  const params = checkParams(maker, (command.params ?? {}) as Record<string, PyValue>)
  const asked = commandFacts(command)
  const facts = pyDict<PyValue>(Object.entries(ctx.mapFacts).map(([key, fact]) => [key, pyCopy(fact.default)]))
  for (const [key, value] of Object.entries(asked)) facts[key] = value
  const made = maker.handler({ params, facts, settings: ctx.settings, dice: ctx.dice }) as { map: Record<string, PyValue>; entrance?: unknown }
  const mapData = pyDict<PyValue>(Object.entries(made.map))
  mapData.source = pyDict([['kind', 'generator'], ['plugin', maker.plugin], ['procedure', maker.name]])
  mapData.facts = pyDict([...Object.entries((pyGet(made.map, 'facts') ?? {}) as Record<string, PyValue>), ...Object.entries(asked)])
  mapData.grid = pyDict([...Object.entries(DEFAULT_GRID), ...Object.entries((pyGet(made.map, 'grid') ?? {}) as Record<string, PyValue>)])
  mapData.connections = (pyGet(made.map, 'connections') ?? [])
  mapData.links = ((pyGet(made.map, 'links') ?? []) as Record<string, PyValue>[]).map((link) => {
    const copy = pyDict<PyValue>(Object.entries(link))
    copy.target = pyGet(link, 'target') ?? null
    return copy
  })
  if (truthy(command.name as PyValue)) mapData.name = pyStr(command.name)
  const entrance = made.entrance ?? null
  const areas = (pyGet(mapData, 'areas') ?? {}) as Record<string, unknown>
  const problems = typeof entrance === 'string' && Object.hasOwn(areas, entrance)
    ? []
    : [`the entrance area ${pyRepr(entrance)} of ${maker.plugin}/${maker.name} is not an area of the map`]
  return [mapData, entrance, problems]
}

/** A copy of the map facts that a `make_map` command sets. */
export function commandFacts(command: Record<string, unknown>): PyDict<PyValue> {
  const facts = command.facts ?? {}
  if (!isDict(facts)) throw new IllegalActionError(`facts must be an object of map facts, such as {"ose.dungeon_level": 2}, got ${pyRepr(facts)}`)
  return pyDict(Object.entries(facts))
}

/** A make procedure and its parameters, as the Referee's `state` tool lists it. */
export interface MakeProcedureRow {
  plugin: string
  procedure: string
  label: string
  params: (MakeParam & { name: string; required: boolean })[]
}

export function makeProcedureRows(makers: Map<string, MakeProcedure>): MakeProcedureRow[] {
  return [...makers.values()].map((maker) => ({
    plugin: maker.plugin,
    procedure: maker.name,
    label: maker.label,
    params: Object.entries(maker.params).map(([name, spec]) => ({ name, ...spec, required: spec.default === undefined })),
  }))
}

function checkParams(maker: MakeProcedure, given: Record<string, PyValue>): PyDict<PyValue> {
  const where = `${maker.plugin}/${maker.name}`
  const unknown = Object.keys(given).filter((name) => !Object.hasOwn(maker.params, name)).sort(byCodePoint)
  if (unknown.length) throw new IllegalActionError(`${where} has no parameter ${unknown.map((name) => pyRepr(name)).join(', ')}`)
  const params = pyDict<PyValue>()
  for (const [name, spec] of Object.entries(maker.params)) {
    const value = Object.hasOwn(given, name) ? typed(name, spec.type, given[name]) : spec.default
    if (value === undefined) throw new IllegalActionError(`${where} needs the parameter '${name}'`)
    if (spec.choices !== undefined && !spec.choices.includes(value)) {
      throw new IllegalActionError(`${where}: ${name} must be one of ${spec.choices.map((c) => pyStr(c)).join(', ')}`)
    }
    params[name] = value
  }
  return params
}

function typed(name: string, kind: MakeParam['type'], value: PyValue): PyValue {
  if (kind === 'boolean') {
    if (typeof value !== 'boolean') throw new IllegalActionError(`${name} must be true or false, got ${pyRepr(value)}`)
    return value
  }
  if (kind === 'integer') {
    if (!isWholeNumber(value)) throw new IllegalActionError(`${name} must be a whole number, got ${pyRepr(value)}`)
    return value
  }
  return pyStr(value)
}
