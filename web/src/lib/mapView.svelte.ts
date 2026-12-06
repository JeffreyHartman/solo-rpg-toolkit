/**
 * Which map the map view shows. The player may look at a known map other than the active map;
 * the view is local to the browser, so no command goes to the engine when it changes.
 */
import type { EngineState } from '@solo-rpg/shared/protocol'

/** The map being looked at, and the active map when the player chose it. */
export const lookAt = $state<{ id: string | null; from: string | null }>({ id: null, from: null })

/** The id of the other map in view, or null when the view is on the active map. */
export function viewedMapId(state: EngineState): string | null {
  const { id, from } = lookAt
  if (id === null || id === state.active_map || from !== state.active_map) return null
  return id in state.maps ? id : null
}

/** The id of the map that the map view draws: the viewed map, else the active map. */
export function shownMapId(state: EngineState): string | null {
  return viewedMapId(state) ?? state.active_map
}

/** Shows the known map `id`, or the active map when `id` is the active map. The party does not move. */
export function viewMap(state: EngineState, id: string): void {
  if (id === state.active_map) backToParty()
  else {
    lookAt.id = id
    lookAt.from = state.active_map
  }
}

export function backToParty(): void {
  lookAt.id = null
  lookAt.from = null
}
