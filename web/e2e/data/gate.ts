/** The dice that make Tess, a Fighter: 3d6 for each of the six scores, d8 hit points, 3d6 gold. */
export const TESS_DICE = [...Array(18).fill(4), 6, 3, 4, 4]

/** The Referee's opening turn: it makes a map of a road and a gate, and puts Tess at the gate. */
export const TESS_AT_THE_GATE = [
  {
    call: {
      tool: 'mcp__engine__make_map',
      input: {
        source: 'referee', map: 'approach', name: 'The Gate', reason: 'Where the campaign starts.', size: [100, 30],
        areas: [
          { id: 'road', name: 'Road', shape: [{ rect: [0, 0, 40, 30] }] },
          { id: 'gate', name: 'Gate', shape: [{ rect: [60, 0, 40, 30] }] },
        ],
        connections: [{ id: 'lane', a: 'road', b: 'gate', label: 'lane' }],
      },
    },
  },
  { call: { tool: 'mcp__engine__place_party', input: { map: 'approach', area: 'gate', reason: 'Tess arrives.' } } },
  { say: 'Tess waits at the gate.' },
]
