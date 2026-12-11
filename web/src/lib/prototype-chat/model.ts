/**
 * PROTOTYPE (#108), never merge. Folds the flat chat entries into turns that the three chat designs draw.
 *
 * The engine sends an attack as an attack card, a damage card, a `damage` event and a `monster_down` event. `turns`
 * joins them into one `Strike`, joins a move with its turn count into one `Travel`, and drops the events that only the
 * Referee needs. The hit points of each fighter come from `session_started`, `combat_started` and `damage` events, so
 * a strike knows the hit points of its target before and after.
 */
import type { EngineEvent, EngineState, MechanicsCard, SessionCard, Tone } from '@solo-rpg/shared/protocol'
import type { ChatEntry } from '../socket.svelte'

type ErrorOffer = Extract<ChatEntry, { kind: 'error' }>['offer']

export type Side = 'party' | 'foes'
export type Icon = 'search' | 'listen' | 'door' | 'trap' | 'light' | 'dark' | 'wander' | 'edit' | 'roll' | 'foe' | 'rest' | 'note'

export interface Hp {
  value: number
  max: number | null
  before: number | null
}

export interface Strike {
  kind: 'strike'
  side: Side
  actor: string
  target: string
  card: MechanicsCard
  natural: number
  total: number
  need: number | null
  /** The modifiers of the attack throw, for example "STR +2", or an empty string. */
  mods: string
  hit: boolean
  /** A natural 20. The ruleset of the demo campaign gives it no extra damage. */
  crit: boolean
  /** A natural 1. */
  fumble: boolean
  /** What the Referee said the monster does, and why. */
  intent: { action: string; reason: string } | null
  damage: { card: MechanicsCard; amount: number; rolled: string } | null
  hp: Hp | null
  down: boolean
}

export interface Check {
  kind: 'check'
  card: MechanicsCard
  icon: Icon
  /** What was rolled for, such as "Search" or "Brannoc forces the east door". For a card with no roll, its whole text. */
  label: string
  /** "needs 4 or less", or an empty string for a card with no target number. */
  needs: string
  /** Lines of the events that the roll caused, such as "The east door does not open." */
  follow: string[]
  /** The dungeon turns that the action took. */
  turns: number[]
  /** A wandering monster check or an encounter roll that found nothing. */
  quiet: boolean
}

export interface Travel {
  kind: 'travel'
  /** The names of the areas, from the start to the end. */
  areas: string[]
  revealed: string[]
  turns: number[]
  text: string
}

export type ToolEntry = Extract<ChatEntry, { kind: 'tool' }>

export type Item =
  | { kind: 'narration'; text: string; aside: boolean }
  | Strike
  | { kind: 'deed'; side: Side; actor: string; text: string }
  | { kind: 'round'; round: number; initiative: { party: number; foes: number; first: Side; card: MechanicsCard } | null }
  | { kind: 'phase'; side: Side }
  | { kind: 'fight'; state: 'start' | 'join' | 'end'; text: string; foes: { label: string; hp: number }[] }
  | Check
  | Travel
  | { kind: 'ruling'; question: string; answer: string; by: 'player' | 'referee'; reason: string }
  | { kind: 'note'; text: string; icon: Icon; tone: Tone | null; turns: number[] }
  | { kind: 'session'; card: SessionCard }
  | { kind: 'tools'; tools: ToolEntry[] }
  | { kind: 'ooc'; text: string }
  | { kind: 'error'; text: string; offer: ErrorOffer }

export interface Turn {
  /** The player's line that starts the turn, or null for a direct action and for the session card. */
  player: string | null
  items: Item[]
}

export type CombatItem = Extract<Item, { kind: 'strike' | 'deed' | 'round' | 'phase' }>
export type Segment = { combat: CombatItem[] } | { item: Exclude<Item, CombatItem> }

const COMBAT_KINDS = new Set(['strike', 'deed', 'round', 'phase'])

/** Joins each run of combat items into one segment, so a design can draw a round as one block. */
export function segments(items: Item[]): Segment[] {
  const out: Segment[] = []
  for (const item of items) {
    const tail = out.at(-1)
    if (COMBAT_KINDS.has(item.kind)) {
      if (tail && 'combat' in tail) tail.combat.push(item as CombatItem)
      else out.push({ combat: [item as CombatItem] })
    } else {
      out.push({ item: item as Exclude<Item, CombatItem> })
    }
  }
  return out
}

/** The events that say what a roll caused, by the procedure of the card they follow. */
const FOLLOWS: Record<string, string[]> = {
  search: ['trap_found', 'secret_found', 'found'],
  force_door: ['door_held', 'door_opened'],
  edit: ['hp_changed', 'item_added', 'item_removed', 'condition_set', 'condition_cleared', 'coins_changed', 'light_lit'],
  wandering_check: ['wandering_encounter'],
  encounter: ['combat_encounter'],
}

const ICONS: Record<string, Icon> = {
  search: 'search', listen: 'listen', force_door: 'door', wandering_check: 'wander', encounter: 'wander',
  'encounter-detail': 'wander', edit: 'edit', rest: 'rest',
}

/** Events that show nothing: the card or the event beside them says the same, or only the Referee needs them. */
const DROPPED = new Set([
  'proposal', 'monster_turn', 'monsters_done', 'round_ended', 'token_label', 'light_requested', 'judgment_call',
  'session_ended',
])

const NOTE_ICONS: Record<string, Icon> = {
  door_locked: 'door', door_held: 'door', door_opened: 'door', trap_sprung: 'trap', trap_found: 'trap',
  light_out: 'light', light_lit: 'light', darkness: 'dark', token: 'foe', wandering_encounter: 'foe',
  combat_encounter: 'foe',
}
const NOTE_TONES: Record<string, Tone> = { trap_sprung: 'bad', light_out: 'mixed', darkness: 'bad', door_locked: 'mixed' }

const NEEDS: Record<string, string> = { '<=': ' or less', '>=': ' or more', '<': ' or under', '>': ' or over', '=': ' exactly' }

const num = (value: unknown): number | null => (typeof value === 'number' ? value : null)
const str = (value: unknown): string => (typeof value === 'string' ? value : '')

/** The text of an event without the reason that the engine appends for the Referee. */
function plain(text: string): string {
  return text.replace(/\s*Reason: .*$/s, '')
}

export function turns(chat: ChatEntry[], state: EngineState | null, cardsOnly = false): Turn[] {
  const out: Turn[] = []
  let closed = true
  const hp = new Map<string, { value: number; max: number | null }>()
  const labels = new Map<string, string>()
  const questions = new Map<string, { question: string; reason: string }>()
  let intent: { actor: string; action: string; reason: string } | null = null
  // The engine starts the next round before the Referee narrates the last one. The round and phase headers wait here
  // for the first action of the round, so they stand over it and not over the narration.
  let headers: CombatItem[] = []
  const act = (item: CombatItem): void => {
    items().push(...headers, item)
    headers = []
  }

  for (const member of state?.party.members ?? []) {
    const points = member.hp as { value: number; max: number } | undefined
    if (points) hp.set(member.name, { value: points.max, max: points.max })
  }

  const items = (): Item[] => {
    if (closed || !out.length) {
      out.push({ player: null, items: [] })
      closed = false
    }
    return out.at(-1)!.items
  }
  const last = (): Item | undefined => (closed ? undefined : out.at(-1)?.items.at(-1))
  const lastStrike = (): Strike | undefined => {
    const item = last()
    return item?.kind === 'strike' ? item : undefined
  }
  const label = (who: string): string => labels.get(who) ?? who
  /** The action that the next `turn` event counts for: the last roll or move of this turn, with only notes after it. */
  const clocked = (): Check | Travel | undefined => {
    if (closed) return undefined
    for (const item of out.at(-1)?.items.toReversed() ?? []) {
      if (item.kind === 'check' && !item.quiet) return item
      if (item.kind === 'travel') return item
      if (item.kind !== 'note' && item.kind !== 'check') return undefined
    }
    return undefined
  }

  function setHp(who: string, value: number): Hp {
    const known = hp.get(who)
    const before = known?.value ?? null
    hp.set(who, { value, max: known?.max ?? null })
    return { value, max: known?.max ?? null, before }
  }

  function addCard(card: MechanicsCard): void {
    if (card.procedure === 'attack' || card.procedure === 'monster_attack') {
      const side: Side = card.procedure === 'attack' ? 'party' : 'foes'
      const actor = card.attacker ?? ''
      const natural = card.rolls[0] ?? 0
      const mods = /^d20 \d+,\s*(.*?)\s*=/.exec(card.detail ?? '')?.[1] ?? ''
      act({
        kind: 'strike', side, actor, target: card.defender ?? '', card, natural, total: card.total ?? natural,
        need: card.target?.value ?? card.ranges?.find((r) => r.outcome === 'hit')?.min ?? null, mods,
        hit: card.outcome === 'hit', crit: natural === 20, fumble: natural === 1,
        intent: intent?.actor === actor ? { action: intent.action, reason: intent.reason } : null,
        damage: null, hp: null, down: false,
      })
      intent = null
      return
    }
    if (card.procedure === 'damage') {
      const strike = lastStrike()
      if (strike && !strike.damage) {
        const bonus = (card.total ?? 0) - card.rolls.reduce((a, b) => a + b, 0)
        const rolled = `${card.dice} [${card.rolls.join(', ')}]${bonus ? ` ${bonus > 0 ? '+' : '−'} ${Math.abs(bonus)}` : ''}`
        strike.damage = { card, amount: card.total ?? 0, rolled }
        return
      }
    }
    if (card.procedure === 'initiative') {
      const round = headers.findLast((h) => h.kind === 'round')
      if (round?.kind === 'round' && !round.initiative) {
        round.initiative = {
          party: card.rolls[0] ?? 0, foes: card.rolls[1] ?? 0, first: card.outcome === 'monsters' ? 'foes' : 'party', card,
        }
        return
      }
    }
    const quiet = (card.procedure === 'wandering_check' || card.procedure === 'encounter') && card.outcome === 'none'
    const rolled = card.text.indexOf(': rolled')
    const label = rolled > 0 ? card.text.slice(0, rolled) : plain(card.text).replace(/\.$/, '')
    const value = card.target?.value
    const needs = value === undefined ? '' : `needs ${value}${NEEDS[card.target?.compare ?? ''] ?? ''}`
    items().push({ kind: 'check', card, icon: ICONS[card.procedure] ?? 'roll', label, needs, follow: [], turns: [], quiet })
  }

  function addEvent(event: EngineEvent, text: string): void {
    const type = event.type
    if (DROPPED.has(type)) {
      if (type === 'judgment_call') {
        const call = event.judgment as { id: string; question: string; reason: string }
        questions.set(call.id, { question: call.question, reason: call.reason })
      }
      return
    }
    if (type === 'proposal_answered' && event.answer === 'confirm') return
    if (type === 'encounter' && /: none\.$/.test(text)) return
    if (type === 'token' && event.change === 'removed') return
    if (type === 'combat_started' || type === 'combat_joined') {
      const rows = (event.rows ?? []) as { id: string; name: string; hp?: { value: number; max: number } }[]
      const foes = rows.map((row) => {
        const name = `${row.name} ${row.id}`
        labels.set(row.id, name)
        if (row.hp) hp.set(name, { value: row.hp.value, max: row.hp.max })
        return { label: name, hp: row.hp?.max ?? 0 }
      })
      items().push({ kind: 'fight', state: type === 'combat_started' ? 'start' : 'join', text: plain(text), foes })
      return
    }
    if (type === 'combat_ended') {
      headers = []
      items().push({ kind: 'fight', state: 'end', text, foes: [] })
      return
    }
    if (type === 'phase_changed') {
      headers = headers.filter((h) => h.kind !== 'phase')
      headers.push({ kind: 'phase', side: event.phase === 'monsters' ? 'foes' : 'party' })
      return
    }
    if (type === 'special_action') {
      act({ kind: 'deed', side: 'party', actor: str(event.member), text: str(event.description) })
      return
    }
    if (type === 'monster_decision') {
      const actor = label(str(event.monster))
      const edit = last()
      const reason = edit?.kind === 'check' && edit.card.procedure === 'edit' ? edit.card.reason ?? '' : ''
      if (reason) out.at(-1)!.items.pop()
      if (event.kind === 'attack') intent = { actor, action: str(event.action), reason }
      else act({ kind: 'deed', side: 'foes', actor, text: str(event.action) })
      return
    }
    if (type === 'monster_fled' || type === 'monster_acted') {
      const done = last()
      if (done?.kind === 'deed' && done.side === 'foes') return
    }
    if (type === 'damage') {
      const who = label(str(event.target))
      const points = setHp(who, num(event.hp) ?? 0)
      const strike = lastStrike()
      if (strike && !strike.hp) strike.hp = points
      return
    }
    if (type === 'hp_changed') setHp(label(str(event.who)), num(event.hp) ?? 0)
    if (type === 'monster_down' || type === 'member_down') {
      const strike = lastStrike()
      if (strike) {
        strike.down = true
        return
      }
    }
    if (type === 'judgment_answered' || type === 'judgment_decided') {
      const asked = questions.get(str(event.id))
      items().push({
        kind: 'ruling', question: asked?.question ?? str(event.question), answer: str(event.answer),
        by: type === 'judgment_answered' ? 'player' : 'referee', reason: asked?.reason ?? str(event.reason),
      })
      return
    }
    if (type === 'turn') {
      const turn = num(event.turn) ?? 0
      const note = text.replace(/^Turn \d+\.\s*/, '')
      const done = clocked()
      if (done) done.turns.push(turn)
      else items().push({ kind: 'note', text: note || `Turn ${turn}.`, icon: 'rest', tone: null, turns: [turn] })
      const tail = last()
      const said = tail?.kind === 'note' && tail.text === note
      if (note && done && !said) items().push({ kind: 'note', text: note, icon: 'rest', tone: event.rest_due ? 'mixed' : null, turns: [] })
      return
    }
    if (type === 'area_revealed') {
      items().push({ kind: 'travel', areas: [], revealed: [text.replace(/^New area: /, '').replace(/\.$/, '')], turns: [], text })
      return
    }
    if (type === 'moved' || type === 'route') {
      const map = state?.maps[str(event.map)]
      const name = (id: unknown): string => map?.areas[str(id)]?.name ?? str(id)
      const areas = type === 'route' ? (event.areas as string[]).map(name) : [name(event.from), name(event.to)]
      const open = last()
      if (open?.kind === 'travel' && !open.areas.length) {
        open.areas = areas
        open.text = text
      } else {
        items().push({ kind: 'travel', areas, revealed: [], turns: [], text })
      }
      return
    }
    const done = last()
    if (done?.kind === 'check' && FOLLOWS[done.card.procedure]?.includes(type)) {
      done.follow.push(plain(text))
      return
    }
    items().push({ kind: 'note', text: plain(text), icon: NOTE_ICONS[type] ?? 'note', tone: NOTE_TONES[type] ?? null, turns: [] })
  }

  for (const entry of chat) {
    if (entry.kind === 'player') {
      if (!cardsOnly) {
        out.push({ player: entry.text, items: [] })
        closed = false
      }
    } else if (entry.kind === 'narration' || entry.kind === 'status') {
      if (cardsOnly) continue
      items().push({ kind: 'narration', text: entry.text, aside: entry.kind === 'status' })
      if (entry.kind === 'narration') {
        // A narration ends its turn, so the next events start a turn with no player line.
        closed = true
        // The narration that streams in stays part of the turn it ends.
        if (entry === chat.at(-1)) closed = false
      }
    } else if (entry.kind === 'mechanics') {
      addCard(entry.card)
    } else if (entry.kind === 'round') {
      headers = [{ kind: 'round', round: entry.round, initiative: null }]
    } else if (entry.kind === 'event') {
      if (entry.event) addEvent(entry.event, entry.text)
      else items().push({ kind: 'note', text: entry.text, icon: 'note', tone: null, turns: [] })
    } else if (entry.kind === 'session') {
      for (const member of entry.card.members) if (member.hp) hp.set(member.name, { ...member.hp })
      closed = true
      items().push({ kind: 'session', card: entry.card })
      closed = true
    } else if (entry.kind === 'tool') {
      const tail = last()
      if (tail?.kind === 'tools') tail.tools.push(entry)
      else items().push({ kind: 'tools', tools: [entry] })
    } else if (entry.kind === 'error') {
      items().push({ kind: 'error', text: entry.text, offer: entry.offer })
    } else {
      items().push({ kind: 'ooc', text: entry.text })
    }
  }
  // The headers of a round that waits for its first action show at the end, so the chat says whose move it is.
  if (headers.length) items().push(...headers)
  return out.filter((turn) => turn.player !== null || turn.items.length)
}

/** The share of the hit points that are left, from 0 to 1, or null when the maximum is unknown. */
export function hpShare(hp: Hp): number | null {
  return hp.max ? Math.max(0, Math.min(1, hp.value / hp.max)) : null
}

/** "22 vs 14", or the total alone when the card has no target. */
export function throwText(strike: Strike): string {
  return strike.need === null ? `${strike.total}` : `${strike.total} vs ${strike.need}`
}

/** The word for the result of a strike: "Natural 20", "Hit", "Natural 1" or "Miss". */
export function resultWord(strike: Strike): string {
  if (strike.crit) return 'Natural 20'
  if (strike.fumble) return 'Natural 1'
  return strike.hit ? 'Hit' : 'Miss'
}
