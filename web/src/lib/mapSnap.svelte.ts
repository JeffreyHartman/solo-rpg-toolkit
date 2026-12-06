import type { GameMap } from '@solo-rpg/shared/protocol'

/** Whether a drop of the party token snaps to the grid, by map id. The table preferences save it. */
export const mapSnap = $state<Record<string, boolean>>({})

/** The snap of map `id`: the player's choice, or the `snap` of the map grid when the player made none. */
export function snapsOn(id: string, map: GameMap): boolean {
  return mapSnap[id] ?? map.grid.snap
}
