/**
 * The Referee command `token`, ported from `tokens.py`: place, move, or remove a monster or NPC token (ADR 0006).
 *
 *     {type: "token", change: "place", kind: "monster" | "npc", ref, label?, area, map?, reason}
 *     {type: "token", change: "move", id, area, map?, reason}
 *     {type: "token", change: "remove", id, reason}
 *
 * A monster token needs a `label`. `map` defaults to the active map for a new token, and to the token's own map for a
 * move. A move, also to another map, keeps the id and the label of the token. The event of a change that the party cannot see is hidden, so the player gets no card and the Referee log keeps
 * it. A move into or out of the visible area gives a hidden event with both areas and a card that names only the visible
 * one.
 */
import type { CommandFamily } from './command.ts'
import { IllegalActionError } from '../errors.ts'
import { activeMapId, addToken, findMap, findToken, maps, moveToken, removeToken, visibleArea } from '../mapstate.ts'
import { pyOr, pyRepr, pyStr, pyStrip } from '../python.ts'
import type { Event, State, Token } from '../state.ts'

export const CHANGES = ['place', 'move', 'remove'] as const
const PLACED_KINDS = ['monster', 'npc'] as const

/** Python's `str(command.get(key) or "").strip()`. */
function text(command: Record<string, unknown>, key: string): string {
  return pyStrip(pyStr(pyOr(command[key], '')))
}

export function token(state: State, command: Record<string, unknown>): Event[] {
  const change = command.change
  if (!(CHANGES as readonly unknown[]).includes(change)) {
    throw new IllegalActionError(`token change must be one of ${CHANGES.join(', ')}, got ${pyRepr(change)}`)
  }
  const reason = text(command, 'reason')
  if (!reason) throw new IllegalActionError(`token ${pyStr(change)} needs a reason`)
  if (change === 'place') {
    const placed = place(state, command, reason)
    return [{ ...placed, text: `${placed.text} Reason: ${reason}` }]
  }
  const [mapId, found] = placedToken(state, command.id)
  if (change === 'remove') {
    removeToken(state, found.id)
    const where = areaName(state, mapId, found.area)
    return [tokenEvent(state, mapId, found.area, 'removed', found, `${who(found)} ${isPlural(found) ? 'leave' : 'leaves'} ${where}. Reason: ${reason}`, reason)]
  }
  const [toMap, to] = placeOf(state, command, mapId)
  moveToken(state, found.id, toMap, to)
  const elsewhere = toMap !== mapId
  const said = `${who(found)} ${isPlural(found) ? 'move' : 'moves'} from ${areaName(state, mapId, found.area)} to ${areaName(state, toMap, to)}` +
    `${elsewhere ? `, on ${maps(state)[toMap]!.name}` : ''}. Reason: ${reason}`
  const moved = tokenEvent(state, toMap, to, 'moved', found, said, reason, { from: found.area, ...(elsewhere ? { from_map: mapId } : {}) })
  const leaves = visibleArea(state, mapId) === found.area
  const arrives = visibleArea(state, toMap) === to
  if (leaves === arrives) return [moved]
  const card = leaves ? edgeCard(state, mapId, found, true, reason) : edgeCard(state, toMap, findToken(state, found.id)![1], false, reason)
  return [{ ...moved, hidden: true }, card]
}

/** Place a monster token for one group in `areaId` of the active map, for an encounter procedure. */
export function placeGroup(state: State, areaId: string, ref: string, label: string, why: string): Event {
  return place(state, { kind: 'monster', ref, label, area: areaId }, why)
}

/** Remove the monster or NPC token `tokenId`, for a fight whose group is all out, and return its event. */
export function removeGroup(state: State, tokenId: string, why: string): Event {
  const [mapId, found] = placedToken(state, tokenId)
  removeToken(state, tokenId)
  const where = areaName(state, mapId, found.area)
  return tokenEvent(state, mapId, found.area, 'removed', found, `The token of ${who(found)} leaves ${where}: ${why}.`, why, { out: true })
}

function place(state: State, command: Record<string, unknown>, reason: string): Event {
  const kind = command.kind
  if (!(PLACED_KINDS as readonly unknown[]).includes(kind)) {
    throw new IllegalActionError(
      `token kind must be monster or npc, got ${pyRepr(kind)}; the party token moves only with move or place_party`,
    )
  }
  const ref = text(command, 'ref')
  if (!ref) {
    throw new IllegalActionError(
      kind === 'monster' ? 'a monster token needs a ref: a bestiary key' : "an NPC token needs a ref: the name of the NPC's vault record",
    )
  }
  const label = text(command, 'label')
  if (kind === 'monster' && !label) {
    throw new IllegalActionError("a monster token needs a label that says the size of the group, for example '3 goblins'")
  }
  const [mapId, area] = placeOf(state, command, activeMapId(state))
  const fresh: Pick<Token, 'kind' | 'ref' | 'area' | 'label'> = { kind: kind as Token['kind'], ref, area }
  if (label) fresh.label = label
  const placed = addToken(state, mapId, fresh)
  const verb = isPlural(placed) ? 'appear' : 'appears'
  const said = `${who(placed)} ${verb} in ${areaName(state, mapId, placed.area)}.`
  return tokenEvent(state, mapId, placed.area, 'placed', placed, said, reason)
}

function placedToken(state: State, tokenId: unknown): [string, Token] {
  const found = findToken(state, pyStr(pyOr(tokenId, '')))
  if (found === null) throw new IllegalActionError(`no token ${pyRepr(tokenId)}`)
  if (found[1].kind === 'party') throw new IllegalActionError('the party token moves only with move or place_party')
  return [found[0], { ...found[1] }]
}

/** The map and the area that `command` names. The map is `fallback` when it names none. */
function placeOf(state: State, command: Record<string, unknown>, fallback: string | null): [string, string] {
  const mapId = pyOr(command.map, fallback)
  const map = findMap(state, mapId)
  if (map === undefined) {
    throw new IllegalActionError(`no map ${pyRepr(mapId)} (maps: ${Object.keys(maps(state)).join(', ') || 'none'})`)
  }
  const { areas } = map
  const areaId = command.area
  if (typeof areaId !== 'string' || !Object.hasOwn(areas, areaId)) {
    throw new IllegalActionError(`map '${mapId as string}' has no area ${pyRepr(areaId)} (areas: ${Object.keys(areas).join(', ')})`)
  }
  return [mapId as string, areaId]
}

function tokenEvent(
  state: State, mapId: string, areaId: string, change: string, theToken: Token, said: string, reason: string,
  extra: Record<string, unknown> = {},
): Event {
  const current = findToken(state, theToken.id)
  const event: Event = {
    type: 'token', change, map: mapId, token: current ? { ...current[1] } : theToken, reason, text: said, ...extra,
  }
  if (visibleArea(state, mapId) !== areaId) event.hidden = true
  return event
}

/**
 * The card of a token move out of the visible area, when `leaves` is true, or into it. It says only what the party sees
 * there, so `shown` is the token in that area: as it was before it left, or as it is after it arrived.
 */
function edgeCard(state: State, mapId: string, shown: Token, leaves: boolean, reason: string): Event {
  const plural = isPlural(shown)
  const verb = leaves ? (plural ? 'leave' : 'leaves') : (plural ? 'arrive in' : 'arrives in')
  return {
    type: 'token', change: 'moved', map: mapId, token: { ...shown }, reason,
    text: `${who(shown)} ${verb} ${areaName(state, mapId, shown.area)}. Reason: ${reason}`,
  }
}

/** True when the label of a monster token names more than one: by its count, as in "3 goblins", or else by its last "s". */
function isPlural(theToken: Token): boolean {
  if (theToken.kind !== 'monster') return false
  const count = Number.parseInt(theToken.label!, 10)
  return Number.isNaN(count) ? theToken.label!.endsWith('s') : count > 1
}

function who(theToken: Token): string {
  return theToken.label || theToken.ref
}

function areaName(state: State, mapId: string, areaId: string): string {
  return maps(state)[mapId]!.areas[areaId]!.name
}

export const tokenCommands: CommandFamily = {
  token: ({ state, command }) => token(state, command),
}
