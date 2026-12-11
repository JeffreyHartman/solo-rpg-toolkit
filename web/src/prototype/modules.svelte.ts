/**
 * PROTOTYPE (#131), never merge. The state and the helpers that the variants of the module panel share: the variant
 * on show, the quick rolls that the player pinned, and the commands that run a procedure or edit a module field.
 */
import type { FieldSpec, MechanicsCard, ModulePanel, ModuleProcedure, ProcedureKind, QuickRoll } from '@solo-rpg/shared/protocol'
import { act, game } from '../lib/socket.svelte'

export const VARIANTS = [
  { key: 'plugin', name: 'Grouped by plugin', panel: 'modules' },
  { key: 'kind', name: 'Grouped by kind', panel: 'modules' },
  { key: 'search', name: 'Search list', panel: 'modules' },
  { key: 'svelte', name: 'Drawn by the module', panel: null },
] as const
export type VariantKey = (typeof VARIANTS)[number]['key']
export type Grouping = Exclude<VariantKey, 'svelte'>

const fromUrl = new URLSearchParams(location.search).get('variant')
/** True when the address named a variant as the page opened. */
export const variantInUrl = VARIANTS.some((v) => v.key === fromUrl)

export const proto = $state({
  variant: (VARIANTS.some((v) => v.key === fromUrl) ? fromUrl : 'plugin') as VariantKey,
  /** The grouping of the data panel. It stays when the variant on show is the panel that the module draws. */
  grouping: (fromUrl === 'kind' || fromUrl === 'search' ? fromUrl : 'plugin') as Grouping,
  /** The quick rolls that the player pinned from a form, by procedure name. They last until the page reloads. */
  pinned: {} as Record<string, QuickRoll[]>,
})

export function setVariant(key: VariantKey): void {
  proto.variant = key
  if (key !== 'svelte') proto.grouping = key
  const url = new URL(location.href)
  url.searchParams.set('variant', key)
  history.replaceState(null, '', url)
}

export const KIND_LABELS: Record<ProcedureKind, string> = {
  ask: 'Ask', inspire: 'Inspire', event: 'Events', scene: 'Scenes', draw: 'Draw', other: 'Other',
}

export function run(procedure: string, inputs: Record<string, string | number> = {}): void {
  act({ type: 'procedure', name: procedure, inputs })
}

/** The inputs of a procedure with each default, and `given` over them. */
export function filled(procedure: ModuleProcedure, given: Record<string, string | number> = {}): Record<string, string | number> {
  const out: Record<string, string | number> = {}
  for (const input of procedure.inputs) out[input.name] = given[input.name] ?? input.default ?? input.choices?.[0] ?? ''
  return out
}

export function quickRolls(procedure: ModuleProcedure): QuickRoll[] {
  return [...procedure.quick, ...(proto.pinned[procedure.name] ?? [])]
}

export function pin(procedure: ModuleProcedure, inputs: Record<string, string | number>): void {
  const label = procedure.inputs
    .map((i) => String(inputs[i.name] ?? ''))
    .filter((v) => v && v.length < 28)
    .join(', ') || procedure.label
  if (quickRolls(procedure).some((q) => q.label === label)) return
  proto.pinned[procedure.name] = [...(proto.pinned[procedure.name] ?? []), { label, inputs: { ...inputs } }]
}

/** The campaign field specs of one module by type: its tracks, its lists, and the rest. */
export function fieldsOf(plugin: string): { tracks: FieldSpec[]; lists: FieldSpec[]; facts: FieldSpec[] } {
  const own = game.fields.campaign.filter((f) => f.plugin === plugin)
  return {
    tracks: own.filter((f) => f.type === 'track'),
    lists: own.filter((f) => f.type === 'list'),
    facts: own.filter((f) => f.type !== 'track' && f.type !== 'list'),
  }
}

export function dataOf(plugin: string): Record<string, unknown> {
  return (game.state?.[plugin] as Record<string, unknown> | undefined) ?? {}
}

export function setModuleField(plugin: string, field: string, change: Record<string, unknown>): void {
  act({ type: 'set_module_field', plugin, field, ...change })
}

/** The latest mechanics card in the chat whose procedure belongs to `plugin`, or to any module with no plugin. */
export function lastCard(plugin?: string): MechanicsCard | undefined {
  const names = game.modules.filter((m) => !plugin || m.plugin === plugin).map((m) => `${m.plugin}.`)
  for (const entry of game.chat.toReversed()) {
    if (entry.kind === 'mechanics' && names.some((n) => entry.card.procedure.startsWith(n))) return entry.card
  }
  return undefined
}

export function moduleOf(procedure: ModuleProcedure): ModulePanel | undefined {
  return game.modules.find((m) => m.plugin === procedure.plugin)
}
