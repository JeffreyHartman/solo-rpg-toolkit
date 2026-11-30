// Reads of the maps in the player view: the active map, the party token, and area boxes in map units.
import type { Area, EngineState, GameMap, Token } from './protocol'

export function activeMap(state: EngineState): GameMap | null {
  return state.active_map ? (state.maps[state.active_map] ?? null) : null
}

export function partyToken(map: GameMap | null): Token | null {
  return map?.tokens.find((t) => t.kind === 'party') ?? null
}

export function partyArea(state: EngineState): Area | null {
  const map = activeMap(state)
  const token = partyToken(map)
  return token ? (map?.areas[token.area] ?? null) : null
}

// The box around every part of the area shape, in map units, or null for an area with no shape.
export function areaBounds(area: Area): { x: number; y: number; w: number; h: number } | null {
  const points = (area.shape ?? []).flatMap((part) =>
    'rect' in part
      ? [[part.rect[0], part.rect[1]], [part.rect[0] + part.rect[2], part.rect[1] + part.rect[3]]]
      : part.poly,
  )
  if (points.length === 0) return null
  const xs = points.map((p) => p[0])
  const ys = points.map((p) => p[1])
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }
}
