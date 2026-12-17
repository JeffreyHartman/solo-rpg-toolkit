/**
 * The FlexTale `make` procedure, ported from `plugins/flextale/layout.py`: a whole dungeon level rolled on the map
 * generator table, before play.
 *
 * Each roll gives one piece: a hall, a chamber or a dead end, and the ways out of it relative to the way in (straight,
 * left, right). Pieces fill squares of `CELL` map units on a grid. The level grows breadth first from the entrance,
 * which the party enters from the south. A way out into a filled square, and every way out once the level has its
 * area count, becomes a wall. The way into a chamber has a closed door. A piece with an obstacle rolls the obstacle
 * table, and a locked door there locks the way in, with a hidden trap when the result names one.
 */
import { FlextaleDataError, IllegalActionError } from '../../../packages/server/src/errors.ts'
import { PY_SPACE_CLASS, pyDict, pyGet, type PyDict, type PyValue } from '../../../packages/server/src/python.ts'
import type { MakeRequest } from '../../../packages/server/src/registry.ts'
import { CONTEXT_FACT, lowerText, roll, settingContext } from './tabledata.ts'

/** The side of the square that one piece fills, in map units. */
export const CELL = 60
/** Half the width of a hall and of a doorway. */
const HALF_WIDTH = 5
/** The space between the edge of a square and the walls of a chamber in it. */
const MARGIN = 10
export const DEFAULT_COUNT = 12
const MAX_REROLLS = 10
const STEP: Record<string, [number, number]> = { n: [0, -1], e: [1, 0], s: [0, 1], w: [-1, 0] }
export const TURN: Record<string, number> = { straight: 0, left: -1, right: 1 }
export const SIDES = 'nesw'
const SIDE_NAME: Record<string, string> = { n: 'north', e: 'east', s: 'south', w: 'west' }

export const MAKE_PARAMS: PyDict<PyDict<PyValue>> = pyDict([
  ['count', pyDict<PyValue>([['type', 'integer'], ['label', 'Areas'], ['default', DEFAULT_COUNT]])],
  ['down', pyDict<PyValue>([['type', 'boolean'], ['label', 'Stairs down in the farthest area'], ['default', false]])],
])

/** Python's `\b` around a word: the neighbours are not Unicode word characters. */
const TURN_WORDS = Object.keys(TURN).map((turn) => [turn, new RegExp(`(?<![\\p{L}\\p{N}_])${turn}(?![\\p{L}\\p{N}_])`, 'u')] as const)

/** `^[^:]*:\s*reroll` with `re.IGNORECASE`: a result that asks for a reroll. */
export const REROLL = new RegExp(`^[^:]*:${PY_SPACE_CLASS}*reroll`, 'iu')

type Cell = [number, number]

interface Piece {
  cell: Cell
  kind: string
  room: boolean
  sides: Set<string>
  depth: number
}

/** The FlexTale area kind that a map generator result names: `dead-end`, `chamber`, or `hall`. */
export function pieceKind(result: string): string {
  const low = result.toLowerCase()
  if (low.includes('dead end')) return 'dead-end'
  return low.includes('chamber') ? 'chamber' : 'hall'
}

export function makeDungeon(dataDir: string, request: MakeRequest): Record<string, unknown> {
  const count = request.params.count as number
  if (count < 1) throw new IllegalActionError(`the FlexTale dungeon needs a count of 1 or more areas, got ${count}`)
  const letter = contextOf(request)
  const pieces = new Map<string, Piece>()
  const filled = new Map<string, string>()
  const connections: PyDict<PyValue>[] = []
  const ways: [string, string][] = []
  let next = 0

  const place = (cell: Cell, heading: string, depth: number): [string, Piece, boolean] => {
    const result = rollPiece(dataDir, letter, request)
    const areaId = `area-${pieces.size + 1}`
    const low = result.toLowerCase()
    const piece: Piece = { cell, kind: pieceKind(result), room: low.includes('chamber'), sides: new Set([back(heading)]), depth }
    pieces.set(areaId, piece)
    filled.set(cell.join(','), areaId)
    for (const way of turns(result)) ways.push([areaId, turn(heading, way)])
    return [areaId, piece, low.includes('obstacle')]
  }

  place([0, 0], 'n', 0)
  while (next < ways.length && pieces.size < count) {
    const [fromId, side] = ways[next++]!
    const [dx, dy] = STEP[side]!
    const from = pieces.get(fromId)!
    const cell: Cell = [from.cell[0] + dx, from.cell[1] + dy]
    if (filled.has(cell.join(','))) continue
    const [newId, piece, obstacle] = place(cell, side, from.depth + 1)
    from.sides.add(side)
    let door = obstacle ? lockedDoor(dataDir, letter, request) : null
    if (door === null && piece.room) door = pyDict<PyValue>([['state', 'closed']])
    const connection = pyDict<PyValue>([
      ['id', `${fromId}-${newId}`], ['a', fromId], ['b', newId], ['label', `${SIDE_NAME[side]} ${door ? 'door' : 'passage'}`],
    ])
    if (door) connection.door = door
    connections.push(connection)
  }
  return { map: dungeonMap(pieces, connections, request.params.down === true), entrance: 'area-1' }
}

function dungeonMap(pieces: Map<string, Piece>, connections: PyDict<PyValue>[], down: boolean): PyDict<PyValue> {
  const all = [...pieces.values()]
  const xs = all.map((p) => p.cell[0])
  const ys = all.map((p) => p.cell[1])
  const left = Math.min(...xs)
  const top = Math.min(...ys)
  const areas = pyDict<PyValue>()
  let number = 1
  for (const [areaId, piece] of pieces) {
    const x = (piece.cell[0] - left) * CELL
    const y = (piece.cell[1] - top) * CELL
    const shape = piece.room ? room(x, y, piece.sides) : [hall(x, y, piece.sides)]
    areas[areaId] = pyDict<PyValue>([['name', `Area ${number++}`], ['fog', 'hidden'], ['shape', shape]])
  }
  const links: PyValue[] = []
  if (down) {
    const deepest = Math.max(...all.map((p) => p.depth))
    const far = [...pieces].find(([, p]) => p.depth === deepest)![0]
    links.push(pyDict<PyValue>([['id', 'stairs-down'], ['area', far], ['label', 'stairs down'], ['target', null]]))
  }
  const kinds = pyDict<PyValue>([...pieces].map(([k, p]) => [k, p.kind]))
  return pyDict<PyValue>([
    ['name', 'Dungeon'],
    ['size', [(Math.max(...xs) - left + 1) * CELL, (Math.max(...ys) - top + 1) * CELL]],
    ['ground', 'rock'],
    ['areas', areas],
    ['connections', connections],
    ['links', links],
    ['plugins', pyDict<PyValue>([['flextale', pyDict<PyValue>([['kinds', kinds]])]])],
  ])
}

/** A hall: a square of one hall width in the middle, with an arm out to the edge on each side in `sides`. */
function hall(x: number, y: number, sides: Set<string>): PyDict<PyValue> {
  const cx = x + CELL / 2
  const cy = y + CELL / 2
  const h = HALF_WIDTH
  const points: [number, number][] = [[cx - h, cy - h]]
  if (sides.has('n')) points.push([cx - h, y], [cx + h, y])
  points.push([cx + h, cy - h])
  if (sides.has('e')) points.push([x + CELL, cy - h], [x + CELL, cy + h])
  points.push([cx + h, cy + h])
  if (sides.has('s')) points.push([cx + h, y + CELL], [cx - h, y + CELL])
  points.push([cx - h, cy + h])
  if (sides.has('w')) points.push([x, cy + h], [x, cy - h])
  return pyDict<PyValue>([['poly', points]])
}

/** A chamber: a square inside the cell, with a doorway out to the edge on each side in `sides`. */
function room(x: number, y: number, sides: Set<string>): PyDict<PyValue>[] {
  const inner = CELL - 2 * MARGIN
  const h = HALF_WIDTH
  const mid = CELL / 2
  const doorways: Record<string, number[]> = {
    n: [x + mid - h, y, 2 * h, MARGIN], s: [x + mid - h, y + CELL - MARGIN, 2 * h, MARGIN],
    w: [x, y + mid - h, MARGIN, 2 * h], e: [x + CELL - MARGIN, y + mid - h, MARGIN, 2 * h],
  }
  const parts = [pyDict<PyValue>([['rect', [x + MARGIN, y + MARGIN, inner, inner]]])]
  for (const side of SIDES) if (sides.has(side)) parts.push(pyDict<PyValue>([['rect', doorways[side]!]]))
  return parts
}

/** The ways out of a piece relative to its way in, in the order the level grows them. */
function turns(result: string): string[] {
  const low = result.toLowerCase()
  if (low.includes('dead end')) return []
  if (low.includes('4-way')) return ['straight', 'left', 'right']
  const named = TURN_WORDS.filter(([, pattern]) => pattern.test(low)).map(([word]) => word)
  return named.length ? named : ['straight']
}

function turn(heading: string, way: string): string {
  return SIDES[(SIDES.indexOf(heading) + TURN[way]! + 4) % 4]!
}

function back(heading: string): string {
  return SIDES[(SIDES.indexOf(heading) + 2) % 4]!
}

function rollPiece(dataDir: string, letter: string, request: MakeRequest): string {
  for (let i = 0; i < MAX_REROLLS; i++) {
    const result = roll(dataDir, `map-generator-${letter}`, request.dice).result
    if (!result.toLowerCase().startsWith('roll again')) return result
  }
  throw new FlextaleDataError(`table map-generator-${letter} kept asking to roll again`)
}

/** The door that an obstacle puts on the way in: locked, and trapped when the result names a trap. Null for no door. */
function lockedDoor(dataDir: string, letter: string, request: MakeRequest): PyDict<PyValue> | null {
  for (let i = 0; i < MAX_REROLLS; i++) {
    const result = roll(dataDir, `obstacle-${letter}`, request.dice).result
    if (REROLL.test(result)) continue
    const low = result.split(':')[0]!.toLowerCase()
    if (!low.includes('door') || !low.includes('lock')) return null
    const door = pyDict<PyValue>([['state', 'locked']])
    if (low.includes('trap')) door.trap = pyDict<PyValue>([['state', 'hidden'], ['text', result], ['resets', false]])
    return door
  }
  throw new FlextaleDataError(`table obstacle-${letter} kept asking for a reroll`)
}

function contextOf(request: MakeRequest): string {
  let value: unknown = pyGet(request.facts, CONTEXT_FACT)
  if (value === null || value === undefined) value = settingContext(request.settings)
  return lowerText(value)
}
