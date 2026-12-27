/**
 * The engine events (ADR 0014 as amended by ADR 0019): each event type with its kind, one line of documentation and
 * the TypeScript type of its fields. A plugin declares its own events with `Registry.addEvent`, under its prefix.
 *
 * Every trigger on a broadcast event runs. Exactly one responder answers a one-responder event, and with none the
 * engine emits a wake that names the event. A command that emits an undeclared event fails.
 */
import type { CheckOutcome, CheckRequest, CheckStep, CombatRow, JudgmentCall, Proposal, ProposalAnswer } from '@solo-rpg/shared/protocol'
import type { WayKey } from './doors.ts'
import type { Token } from './state.ts'

/** Every trigger on the event runs, in the order engine, ruleset, then modules in campaign plugin order. */
export const BROADCAST = 'broadcast'
/** Exactly one responder answers the event. With none, the Referee answers. */
export const ONE_RESPONDER = 'one-responder'
export type EventKind = typeof BROADCAST | typeof ONE_RESPONDER

/** The door or link of a door event, on the map `map`. */
type DoorPlace = { map: string | null; connection?: string; link?: string }

/** Who an edit of the Referee changed: a member id, a combat row id or `party`, and which side that is. */
type Edited = { who: string; side: 'member' | 'monster' | 'party' }

type ItemChange = Edited & { item: string; name: string; quantity: number }

export { CHECK_OUTCOMES, CHECK_STEPS, type CheckOutcome, type CheckRequest, type CheckStep } from '@solo-rpg/shared/protocol'

/** The card outcome of each check outcome, for a card that rolls or resolves a check. */
export const CHECK_OUTCOME_CARDS: { id: CheckOutcome; label: string; tone: string }[] = [
  { id: 'success', label: 'Success', tone: 'good' },
  { id: 'failure', label: 'Failure', tone: 'bad' },
]

/** A check step in words, for example "very hard". */
export function stepLabel(step: CheckStep): string {
  return step.replace('_', ' ')
}

/** The fields of each engine event, by event type. */
export interface EngineEventFields {
  moved: { map: string | null; from: string; to: string; connection?: string; link?: string; from_map?: string | null; route?: true; fled?: true; link_time?: true }
  route: { map: string | null; areas: string[]; to: string; stopped?: { area: string; reason: string } }
  area_revealed: { area: string }
  area_known: { map: string; area: string; hidden?: true }
  map_made: { map: string; name: string; source: string; entrance: string | null; reason: string; hidden: true }
  map_changed: { change: string; map: string; reason: string }
  token: {
    change: string
    map: string
    token: Token
    reason: string
    /** The engine removed the token because its whole group is out of the fight. */
    out?: true
    hidden?: true
  }
  token_label: { token: string; label: string }
  door_opened: DoorPlace
  door_closed: DoorPlace
  door_locked: DoorPlace
  door_unlocked: DoorPlace
  door_held: DoorPlace
  secret_door_found: DoorPlace
  trap_found: DoorPlace
  trap_sprung: DoorPlace
  field_edited: { who: string | null; field: string; old: unknown; new: unknown }
  member_renamed: { member: string; old: string; new: string }
  character_created: { member: string }
  hp_changed: Edited & {
    change: number
    hp: number
    /** The change went over the maximum, so the hit points stopped at it. */
    over_max?: true
  }
  condition_set: Edited & { condition: string }
  condition_cleared: Edited & { condition: string }
  coins_changed: Edited & { coin: string; change: number }
  item_added: ItemChange
  item_removed: ItemChange
  item_given: { from: string; to: string; item: string; name: string; quantity: number }
  coins_given: { from: string; to: string; coin: string; amount: number }
  gear_taken: { body: string; to: string; items: { item: string; name: string; quantity: number }[]; coins: Record<string, number> }
  gear_found: { coins: Record<string, number>; items: Record<string, unknown>[] }
  light_requested: {
    who: string
    source: string
    /** The light is corrected, so the answer uses up nothing. */
    correction?: true
  }
  check_requested: CheckRequest
  check_resolved: { request: CheckRequest; outcome: CheckOutcome }
  light_lit: { source: string; bearer: string; amount: number; unit: string; id?: string }
  /** `left` is the count of light sources that still burn. */
  light_out: { id: string; source: string; bearer: string; left: number }
  light_passed: { from: string; to: string }
  time_passed: {
    from: number
    to: number
    seconds: number
    /** The count of boundaries of each time unit that the pass crossed, by unit key. */
    crossed: Record<string, number>
    /** The party rested through the pass. */
    rested?: true
    /** The pass is the link time of a link that the party took. The party is on no map through it, so no stocking trigger runs. */
    link_time?: true
  }
  time_set: { from: number; to: number }
  mechanics: { procedure: string; outcome: string; dice: string; rolls: number[]; total: number | null }
  proposal: { proposal: Proposal }
  proposal_answered: { id: string; answer: ProposalAnswer }
  judgment_request: {
    category: string
    question: string
    suggestion: string | null
    reason: string
    options: string[]
    data: Record<string, unknown>
    /** The procedure that goes on from the answer, when a trigger or a responder asks. */
    resume?: { procedure: string; inputs: Record<string, unknown> }
  }
  judgment_call: { judgment: JudgmentCall }
  judgment_decided: { category: string; question: string; answer: string; reason: string }
  judgment_answered: { id: string; category: string; answer: string }
  judgment_lapsed: { id: string; reason: string }
  combat_started: { rows: CombatRow[] }
  combat_joined: { rows: CombatRow[] }
  combat_ended: {
    /** `fled` when the party fled, `monsters_fled` when each foe did. */
    result: 'victory' | 'defeat' | 'fled' | 'monsters_fled'
    /** The way out of the area that a party that fled takes. */
    way?: WayKey
  }
  round_started: { round: number }
  round_ended: { round: number }
  member_died: { member: string }
  party_fallen: Record<never, never>
  member_left: { member: string; token: Token | null }
  monster_down: { monster: string }
  monster_fled: { monster: string }
  monster_turn: { monster: string }
  monster_decision: { monster: string; kind: 'attack' | 'flee' | 'other'; action: string; target: string | null }
  encounter: {
    /** What brought the encounter: the first entry into an area, a backtrack, a rest, or a wandering check. */
    cause: 'area' | 'backtrack' | 'rest' | 'wandering'
    /** The text that names the monsters, for example "3 goblins". */
    monsters: string
    /** The area of the encounter. With none, it is the party's area. */
    area?: string
    /** The index of the outcome of the generator's encounter roll that holds these monsters. */
    outcome?: number
  }
  encounter_ended: {
    /** The map and the area where the encounter began, which the monsters can have left since. */
    map: string
    area: string
    /** The id of the monster token. */
    token: string
    cause: EngineEventFields['encounter']['cause']
    /** The `outcome` of the `encounter` event, when it had one. */
    outcome?: number
    /** `won` when the monsters are out of a fight, `parted` when their token was removed. */
    result: 'won' | 'parted'
    hidden?: true
  }
  wake: { reason: string }
  session_started: { session: number }
  session_ending: { session: number }
  session_ended: { session: number }
  ooc_note: {
    /** True when the note answers an out-of-character message of the player. */
    answer?: true
  }
}

export type EngineEventName = keyof EngineEventFields

/** What a trigger or a responder of the engine event `K` gets. */
export type EngineEvent<K extends EngineEventName> = EngineEventFields[K] & { type: K; text?: string }

/** The kind and the documentation of each engine event. */
export const ENGINE_EVENTS = {
  moved: { kind: BROADCAST, doc: 'The party token took one step to another area, or took a link.' },
  route: { kind: BROADCAST, doc: 'A drop walked the party along a route of steps; the card names the areas.' },
  area_revealed: { kind: BROADCAST, doc: 'The party entered an area for the first time.' },
  area_known: { kind: BROADCAST, doc: 'An area of a map became known, so the player can see it.' },
  map_made: { kind: BROADCAST, doc: 'The Referee made a hidden map.' },
  map_changed: { kind: BROADCAST, doc: 'The Referee changed a map with set_map.' },
  token: { kind: BROADCAST, doc: 'A monster or NPC token was placed, moved or removed.' },
  token_label: { kind: BROADCAST, doc: 'The ruleset gave a group token a new label, which the engine applies.' },
  door_opened: { kind: BROADCAST, doc: 'The party opened a door.' },
  door_closed: { kind: BROADCAST, doc: 'The party closed a door.' },
  door_locked: { kind: BROADCAST, doc: 'The party found that a door is locked.' },
  door_unlocked: { kind: BROADCAST, doc: 'A locked-door procedure unlocked a door.' },
  door_held: { kind: BROADCAST, doc: 'A closed door did not open.' },
  secret_door_found: { kind: BROADCAST, doc: 'A search found a secret door.' },
  trap_found: { kind: BROADCAST, doc: 'A search found a trap on a door.' },
  trap_sprung: { kind: BROADCAST, doc: 'A trap on a door went off.' },
  field_edited: { kind: BROADCAST, doc: 'The player changed a free field of a sheet.' },
  member_renamed: { kind: BROADCAST, doc: 'A party member got a new name.' },
  character_created: { kind: BROADCAST, doc: 'The creation procedure added a member to the party.' },
  hp_changed: { kind: BROADCAST, doc: 'The Referee changed the hit points of a member or a foe.' },
  condition_set: { kind: BROADCAST, doc: 'The Referee gave a member or a foe a condition.' },
  condition_cleared: { kind: BROADCAST, doc: 'The Referee took a condition off a member or a foe.' },
  coins_changed: { kind: BROADCAST, doc: 'The Referee changed the coins of the party or a member.' },
  item_added: { kind: BROADCAST, doc: 'The Referee added an item to the party or a member.' },
  item_removed: { kind: BROADCAST, doc: 'The Referee took an item, or part of it, away.' },
  item_given: { kind: BROADCAST, doc: 'The player gave an item, or part of it, to another carrier.' },
  coins_given: { kind: BROADCAST, doc: 'The player gave an amount of one coin to another carrier.' },
  gear_taken: { kind: BROADCAST, doc: 'A living member took all the items and coins of a body.' },
  gear_found: { kind: BROADCAST, doc: 'A procedure found coins and items, which the engine gives to the party.' },
  light_requested: { kind: ONE_RESPONDER, doc: 'A member lights a light source; the answer is a light_lit event with its burn time.' },
  check_requested: { kind: ONE_RESPONDER, doc: 'A module asks the ruleset for a check; the answer rolls it and ends with check_resolved.' },
  check_resolved: { kind: BROADCAST, doc: 'The ruleset rolled a requested check, with the request and the outcome.' },
  light_lit: { kind: BROADCAST, doc: 'A light source starts to burn, and the engine adds it to the light list.' },
  light_out: { kind: BROADCAST, doc: 'A light source burned out, or the player put it out.' },
  light_passed: { kind: BROADCAST, doc: 'The light of a member who died went to a living member.' },
  time_passed: { kind: BROADCAST, doc: 'Engine time moved forward because the fiction moved on (ADR 0013). A pass with `link_time` is the link time of a link that the party took.' },
  time_set: { kind: BROADCAST, doc: 'Engine time was put at a new value to fix a mistake; no trigger acts on it.' },
  mechanics: { kind: BROADCAST, doc: 'The mechanics card of a roll or an edit.' },
  proposal: { kind: BROADCAST, doc: 'The Referee proposed a procedure, which waits for the player.' },
  proposal_answered: { kind: BROADCAST, doc: 'The player confirmed, changed or rejected a proposal.' },
  judgment_request: {
    kind: BROADCAST, doc: 'A procedure, trigger or responder asks for a judgment call, which the engine turns into judgment_call or judgment_decided.',
  },
  judgment_call: { kind: BROADCAST, doc: 'A judgment call waits for the player.' },
  judgment_decided: { kind: BROADCAST, doc: 'The Referee decided a judgment call that the campaign settings give it.' },
  judgment_answered: { kind: BROADCAST, doc: 'The player answered a judgment call.' },
  judgment_lapsed: { kind: BROADCAST, doc: 'An answered judgment call did not resume its procedure, because the procedure now acts for the dead.' },
  combat_started: { kind: BROADCAST, doc: 'A fight started with its first rows.' },
  combat_joined: { kind: BROADCAST, doc: 'More foes joined the fight.' },
  combat_ended: { kind: BROADCAST, doc: 'The fight ended in victory or defeat, or one side fled from it.' },
  round_started: { kind: BROADCAST, doc: 'A round of the fight started.' },
  round_ended: { kind: BROADCAST, doc: 'A round of the fight ended.' },
  member_died: { kind: BROADCAST, doc: 'The ruleset ruled that a party member died; the engine gives the member the dead condition.' },
  party_fallen: { kind: BROADCAST, doc: 'Every member of the party is dead.' },
  member_left: { kind: BROADCAST, doc: 'A dead member left the party, and left a body token where it died.' },
  monster_down: { kind: BROADCAST, doc: 'A foe of the fight fell to 0 hit points and is out.' },
  monster_fled: { kind: BROADCAST, doc: 'A foe of the fight fled and is out.' },
  monster_turn: { kind: ONE_RESPONDER, doc: 'A foe of the fight acts; the answer is a monster_decision event.' },
  monster_decision: { kind: ONE_RESPONDER, doc: 'A foe of the fight chose its action; the answer resolves it.' },
  encounter: { kind: ONE_RESPONDER, doc: 'An encounter roll found monsters; the answer places them and can start a fight.' },
  encounter_ended: { kind: BROADCAST, doc: 'The monsters of an encounter are beaten or gone.' },
  wake: { kind: BROADCAST, doc: 'The Referee must answer, so a Referee turn starts (ADR 0005).' },
  session_started: { kind: BROADCAST, doc: 'A session started; the chat shows its card.' },
  session_ending: { kind: BROADCAST, doc: 'A session is about to end: it comes before the write-up, and again when the session closes. The log holds only what the triggers answer.' },
  session_ended: { kind: BROADCAST, doc: 'The player ended a session.' },
  ooc_note: { kind: BROADCAST, doc: 'The Referee wrote an out-of-character note.' },
} as const satisfies { readonly [K in EngineEventName]: { kind: EventKind; doc: string } }

/** The engine events that every trigger on them runs for. */
export type BroadcastEventName = {
  [K in EngineEventName]: (typeof ENGINE_EVENTS)[K]['kind'] extends typeof BROADCAST ? K : never
}[EngineEventName]

/** The engine events that exactly one responder answers. */
export type OneResponderEventName = Exclude<EngineEventName, BroadcastEventName>

/** The name of an event that a plugin declares, `<plugin>.<name>`. */
export type PluginEventName = `${string}.${string}`
