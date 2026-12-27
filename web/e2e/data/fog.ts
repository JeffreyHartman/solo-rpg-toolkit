/** The demo map with the hall explored, the well and the cells known, and the crypt hidden; the party is in the gatehouse. */
export const fogLooks = (state: Record<string, any>) => {
  const areas = state.maps[state.active_map].areas
  areas.hall.fog = 'explored'
  areas.well.fog = 'known'
  areas.cells.fog = 'known'
}
