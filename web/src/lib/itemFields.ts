import type { FieldSpec } from '@solo-rpg/shared/protocol'
import { game } from './socket.svelte'

/** `field` of an item kind as the campaign options show it: its label, and `turn`, which gives the shown value of a stored one and the stored value of a shown one. */
export function shownField(field: FieldSpec): { label: string; turn: (value: unknown) => unknown } {
  const { mirrored } = field
  const option = mirrored && game.settings?.options?.find((o) => o.section === mirrored.section && o.key === mirrored.key)
  if (!mirrored || option?.value !== 'on') return { label: field.label, turn: (value) => value }
  return { label: mirrored.label, turn: (value) => mirrored.sum - Number(value) }
}
