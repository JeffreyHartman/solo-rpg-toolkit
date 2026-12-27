/**
 * The Referee command `token`, ported from `tokens.py`: place, move, or remove a monster or NPC token (ADR 0006).
 *
 *     {type: "token", change: "place", kind: "monster" | "npc", ref, label?, area, map?, reason}
 *     {type: "token", change: "move", id, area, reason}
 *     {type: "token", change: "remove", id, reason}
 *
 * A monster token needs a `label`. `map` defaults to the active map. The event of a change that the party cannot see
 * is hidden, so the player gets no card and the Referee log keeps it. A move into or out of the visible area gives a
 * hidden event with both areas and a card that names only the visible one.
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
  if (change === 'place') return [place(state, command, reason)]
  const [mapId, found] = placedToken(state, command.id)
  if (change === 'remove') {
    removeToken(state, found.id)
    const where = areaName(state, mapId, found.area)
    return [tokenEvent(state, mapId, [found.area], 'removed', found, `${who(found)} leaves ${where}. Reason: ${reason}`, reason)]
  }
  const to = command.area
  checkArea(state, mapId, to)
  const before = found.area
  moveToken(state, found.id, to as string)
  const said = `${who(found)} moves from ${areaName(state, mapId, before)} to ${areaName(state, mapId, to as string)}. Reason: ${reason}`
  const moved = tokenEvent(state, mapId, [before, to as string], 'moved', found, said, reason, { from: before })
  const seen = visibleArea(state, mapId)
  if ((before === seen) === (to === seen)) return [moved]
  return [{ ...moved, hidden: true }, edgeCard(state, mapId, found, reason)]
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
  return tokenEvent(state, mapId, [found.area], 'removed', found, `The token of ${who(found)} leaves ${where}: ${why}.`, why, { out: true })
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
    const what = kind === 'monster' ? 'a bestiary key' : "the name of the NPC's vault record"
    throw new IllegalActionError(`a ${pyStr(kind)} token needs a ref: ${what}`)
  }
  const label = text(command, 'label')
  if (kind === 'monster' && !label) {
    throw new IllegalActionError("a monster token needs a label that says the size of the group, for example '3 goblins'")
  }
  const mapId = pyOr(command.map, activeMapId(state))
  if (findMap(state, mapId) === undefined) {
    throw new IllegalActionError(`no map ${pyRepr(mapId)} (maps: ${Object.keys(maps(state)).join(', ') || 'none'})`)
  }
  checkArea(state, mapId as string, command.area)
  const fresh: Pick<Token, 'kind' | 'ref' | 'area' | 'label'> = { kind: kind as Token['kind'], ref, area: command.area as string }
  if (label) fresh.label = label
  const placed = addToken(state, mapId as string, fresh)
  const verb = isPlural(placed) ? 'appear' : 'appears'
  const said = `${who(placed)} ${verb} in ${areaName(state, mapId as string, placed.area)}. Reason: ${reason}`
  return tokenEvent(state, mapId as string, [placed.area], 'placed', placed, said, reason)
}

function placedToken(state: State, tokenId: unknown): [string, Token] {
  const found = findToken(state, pyStr(pyOr(tokenId, '')))
  if (found === null) throw new IllegalActionError(`no token ${pyRepr(tokenId)}`)
  if (found[1].kind === 'party') throw new IllegalActionError('the party token moves only with move or place_party')
  return [found[0], { ...found[1] }]
}

function checkArea(state: State, mapId: string, areaId: unknown): void {
  const areas = maps(state)[mapId]!.areas
  if (typeof areaId !== 'string' || !Object.hasOwn(areas, areaId)) {
    throw new IllegalActionError(`map '${mapId}' has no area ${pyRepr(areaId)} (areas: ${Object.keys(areas).join(', ')})`)
  }
}

function tokenEvent(
  state: State, mapId: string, areaIds: string[], change: string, theToken: Token, said: string, reason: string,
  extra: Record<string, unknown> = {},
): Event {
  const current = findToken(state, theToken.id)
  const event: Event = {
    type: 'token', change, map: mapId, token: current ? { ...current[1] } : theToken, reason, text: said, ...extra,
  }
  if (!areaIds.includes(visibleArea(state, mapId) as string)) event.hidden = true
  return event
}

/**
 * The card of a token move into or out of the visible area, which says only what the party sees there. A token that
 * leaves keeps its position before the move, and one that arrives names no area it came from.
 */
function edgeCard(state: State, mapId: string, before: Token, reason: string): Event {
  const seen = visibleArea(state, mapId)!
  const plural = isPlural(before)
  let shown: Token
  let verb: string
  if (before.area === seen) {
    shown = before
    verb = plural ? 'leave' : 'leaves'
  } else {
    shown = { ...findToken(state, before.id)![1] }
    verb = plural ? 'arrive in' : 'arrives in'
  }
  return {
    type: 'token', change: 'moved', map: mapId, token: shown, reason,
    text: `${who(before)} ${verb} ${areaName(state, mapId, seen)}. Reason: ${reason}`,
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
