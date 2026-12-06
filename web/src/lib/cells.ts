import type { FieldSpec, Track } from '@solo-rpg/shared/protocol'

/** One cell of a list row as text, for example `3/5` for a track. Mirrors `cell_text` in src/solo_roll/harness/fields.py. */
export function cellText(sub: FieldSpec, v: unknown): string {
  if (sub.type === 'track' && v && typeof v === 'object') return `${(v as Track).value}/${(v as Track).max}`
  if (sub.type === 'boolean') return v ? 'yes' : 'no'
  return String(v ?? '')
}
