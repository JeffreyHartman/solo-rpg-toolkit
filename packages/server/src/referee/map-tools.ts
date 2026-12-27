/**
 * The Referee tools `make_map`, `place_party`, `token` and `set_map`, ported from `referee/tools.py`. `ENGINE_TOOLS`
 * lists them.
 */
import type { Engine } from '../engine.ts'
import { CHANGES as SET_MAP_CHANGES } from '../commands/mapedits.ts'
import { findMap, maps } from '../mapstate.ts'
import { isHidden } from '../playerview.ts'
import { checkHashable, pyDict, pyGet, pyStr, truthy, type PyValue } from '../python.ts'
import { REFEREE, type State } from '../state.ts'
import type { EngineTool, ToolOutcome } from './tools.ts'

const SHAPE = {
  type: 'array',
  description: 'Parts in map units: {"rect": [x, y, w, h]} or {"poly": [[x, y], ...]}. Leave it out to let the engine lay the area out.',
  items: { type: 'object' },
}
const REASON = { type: 'string', description: 'Why, in one line. The raw log keeps it, or the Referee log when the player sees no card.' }

/** Source referee also needs name, size, areas and connections; the engine names what is missing. */
const MAKE_MAP_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    source: {
      type: 'string', enum: ['referee', 'generator'],
      description: 'referee: you give the areas and connections. generator: a make procedure of a plugin rolls the whole map.',
    },
    map: { type: 'string', description: 'A new map id, unique in the campaign.' },
    name: { type: 'string', description: 'The map name. With source generator it replaces the name the generator gives.' },
    plugin: { type: 'string', description: 'Source generator: the plugin. The state tool lists the make procedures.' },
    procedure: { type: 'string', description: 'Source generator: the make procedure of the plugin.' },
    params: { type: 'object', description: 'Source generator: the parameters of the make procedure.' },
    reason: REASON,
    size: { type: 'array', items: { type: 'number' }, description: '[width, height]: the map bounds in map units.' },
    grid: {
      type: 'object',
      description: '{type: square | none, size: map units per grid space, distance, units}. Default: square, 10 units, 10 ft.',
    },
    ground: { type: 'string', description: 'The terrain outside every area, for example rock, grass or sea.' },
    facts: { type: 'object', description: 'Map facts that procedures read, for example ose.dungeon_level. The state tool lists them.' },
    stocker: {
      type: ['string', 'null'],
      description: 'The plugin that makes every encounter roll on the map, from the stockers that the state tool lists, or null ' +
        'for none. Default: the generator plugin for source generator when it is a stocker, else the ruleset when it is one, else none.',
    },
    settlement: {
      type: 'boolean',
      description: 'Source referee: true for a town, a village or another place where the party is safe. A settlement has no ' +
        "stocker, and the ruleset's dungeon rules do not apply there.",
    },
    areas: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          fog: { type: 'string', enum: ['hidden', 'known', 'explored'], description: 'Starting fog. Default hidden.' },
          shape: SHAPE,
          terrain: { type: 'string', description: 'An open tag, for example cavern, water, chasm, road, deck.' },
          features: {
            type: 'array',
            description: 'Labeled points inside the area: {label, at: [x, y], kind?}, kind an icon name such as tree, well, shop, inn or temple.',
            items: { type: 'object' },
          },
          description: { type: 'string' },
        },
        required: ['id', 'name'],
      },
    },
    connections: {
      type: 'array',
      description: 'Ways between two areas of this map: {id, a, b, label?, door?}. Give a label only to a way ' +
        'with a name of its own, a noun such as "rope bridge"; the engine names the others by side, such as "west door". ' +
        'A door is {state, secret?, trap?}: state is open, closed or locked; secret is hidden or found, and the player does not see a hidden one; trap is {state: hidden, found or ' +
        'spent, text, resets?}. No door is an open gap.',
      items: { type: 'object' },
    },
    links: {
      type: 'array',
      description: 'One-way ways from an area of this map to an area of another map, such as a staircase: ' +
        '{id, area, label, target?: {map, area}, at?: [x, y], door?, time?: {amount, unit}}. The label is a noun, such as "cellar hatch", ' +
        'which a button shows as "Take the cellar hatch". Leave out the target for a map not made yet; ' +
        'taking that link wakes you. A return link is a second link on the other map. ' +
        'Give a time to a way that is a journey, such as a road: an amount of a time unit of the ruleset, as in pass_time. Taking the link then passes it, and the state shows it in seconds. ' +
        'A link with no time is instant.',
      items: { type: 'object' },
    },
  },
  required: ['source', 'map', 'reason'],
}

const PLACE_PARTY_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    map: { type: 'string' },
    area: { type: 'string', description: 'An area that a connection reaches.' },
    reason: { type: 'string', description: 'Why, in one line. The player sees it on the card.' },
  },
  required: ['map', 'area', 'reason'],
}

const TOKEN_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    change: { type: 'string', enum: ['place', 'move', 'remove'] },
    reason: REASON,
    kind: { type: 'string', enum: ['monster', 'npc'], description: 'place only.' },
    ref: { type: 'string', description: 'place only. A monster: its bestiary key. An NPC: the name of its vault record.' },
    label: {
      type: 'string',
      description: "place only. Required for a monster: one token stands for one group, for example '3 goblins'.",
    },
    map: {
      type: 'string',
      description: 'place: default the active map. move: another map to go to, for example when monsters follow the ' +
        "party through a link; default the token's own map.",
    },
    area: { type: 'string', description: 'place and move: the area the token stands in.' },
    id: { type: 'string', description: 'move and remove: the token id.' },
  },
  required: ['change', 'reason'],
}

const SET_MAP_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    change: { type: 'string', enum: [...SET_MAP_CHANGES] },
    reason: { type: 'string', description: 'Why, in one line. The player sees it when the change shows a card.' },
    map: { type: 'string', description: 'The map to change. Default: the active map.' },
    area: {
      description: 'fog: the area id; leave it out to set the fog of the map. add_area: the new area ' +
        '{id, name, fog?, shape?, terrain?, features?, description?}, as in make_map.',
    },
    fog: {
      type: 'string', enum: ['hidden', 'known', 'explored'],
      description: 'fog only. A map is hidden or known. An explored area cannot become hidden.',
    },
    key: { type: 'string', description: 'fact only: the map fact key. The state tool lists the facts plugins read.' },
    value: { description: 'fact only: the new value.' },
    record: { type: ['string', 'null'], description: 'record only: the name of the vault record of the map, or null.' },
    connections: {
      type: 'array', items: { type: 'object' },
      description: 'add_area only: connections {id, a, b, label?, door?} that join the new area to areas of the map.',
    },
    link: {
      description: 'add_link: the new link {id, area, label, target?: {map, area}, at?, door?, time?: {amount, unit}}, with a noun as its label. ' +
        'link_target, link_time, remove_link and door: the link id.',
    },
    target: { type: ['object', 'null'], description: 'link_target only: {map, area}, or null for a link that leads to no map yet.' },
    time: { type: ['object', 'null'], description: 'link_time only: {amount, unit}, how long the link takes, or null for an instant link.' },
    connection: { type: 'string', description: 'door only: the connection id. Give connection or link.' },
    door: {
      type: ['object', 'null'],
      description: 'door only: the fields to set, {state?, secret?, trap?, lock_known?}, each null to clear it, ' +
        'or null for no door. A door needs a state.',
    },
    stocker: { type: ['string', 'null'], description: 'stocker only: a registered stocker plugin, or null for none.' },
    settlement: {
      type: 'boolean',
      description: 'settlement only: true for a map where the party is safe, which clears its stocker. False leaves it with no ' +
        'stocker, so set one after it for a map with encounters.',
    },
  },
  required: ['change', 'reason'],
}

/** The name of `areaId` on `mapId` of the player state `shown`, or "an area" when the player cannot see it. */
export function mapAreaNameIn(shown: State, mapId: unknown, areaId: unknown): string {
  checkHashable(areaId)
  const areas = findMap(shown, mapId)?.areas ?? {}
  const found = pyGet<{ name: string }>(areas, pyStr(areaId))
  return typeof areaId === 'string' && truthy(found) ? found!.name : 'an area'
}

/** The name of `areaId` on `mapId` when the player can see it, since the chat shows tool labels. */
function mapAreaName(engine: Engine, mapId: unknown, areaId: unknown): string {
  return mapAreaNameIn(engine.playerState() as unknown as State, mapId, areaId)
}

/** The keys of `schema` that `args` holds, in schema order, as Python's `{key: args[key] for key in ... if key in args}`. */
function picked(args: Record<string, unknown>, schema: Record<string, unknown>): [string, unknown][] {
  return Object.keys(schema.properties as object).filter((key) => Object.hasOwn(args, key)).map((key) => [key, args[key]])
}

function makeMap(engine: Engine, args: Record<string, unknown>): ToolOutcome {
  const command = pyDict(Object.entries(args) as [string, PyValue][])
  command.type = 'make_map'
  const events = engine.act(command, REFEREE)
  const made = events[0]!
  const mapId = made.map as string
  const stored = maps(engine.state())[mapId]!
  const laidOut = pyDict((made.laid_out as string[]).map((id) => [id, stored.areas[id]!.shape as unknown as PyValue]))
  const output: Record<string, unknown> = { map: mapId, laid_out: laidOut }
  if (made.entrance !== null && made.entrance !== undefined) {
    output.entrance = made.entrance
    output.links = stored.links
  }
  return { output, events }
}

function placeParty(engine: Engine, args: Record<string, unknown>): ToolOutcome {
  const command: Record<string, unknown> = { type: 'place_party' }
  for (const key of Object.keys(PLACE_PARTY_SCHEMA.properties as object)) command[key] = pyGet(args, key, null)
  const events = engine.act(command, REFEREE)
  return { output: { map: command.map, area: command.area, events }, events }
}

function token(engine: Engine, args: Record<string, unknown>): ToolOutcome {
  const command = pyDict([['type', 'token'], ...picked(args, TOKEN_SCHEMA)] as [string, PyValue][])
  const events = engine.act(command, REFEREE)
  const shown = events.some((e) => !isHidden(e))
  return { output: { token: events[0]!.token, shown }, events }
}

function tokenLabel(_engine: Engine, args: Record<string, unknown>): string {
  const verbs: Record<string, string> = { place: 'Placing', move: 'Moving', remove: 'Removing' }
  const change = pyStr(pyGet(args, 'change', null))
  return `${Object.hasOwn(verbs, change) ? verbs[change]! : 'Changing'} a token`
}

function setMap(engine: Engine, args: Record<string, unknown>): ToolOutcome {
  const command = pyDict([['type', 'set_map'], ...picked(args, SET_MAP_SCHEMA)] as [string, PyValue][])
  const events = engine.act(command, REFEREE)
  return { output: { events, shown: !isHidden(events[0]!) }, events }
}

export const MAP_TOOLS: EngineTool[] = [
  {
    name: 'make_map',
    description:
      'Make a new map: by hand (source referee) for a dungeon, a cave, a town, a ship, a wilderness, or with ' +
      'a make procedure of a generator plugin (source generator), which rolls a whole map. The map starts ' +
      'hidden and the active map does not change; use place_party to put the party on it. The engine checks ' +
      'only ids, connections and bounds, and lays out each area with no shape next to its connections. The ' +
      'result gives the shapes it laid out, and for a generator map its entrance area and its links. The ' +
      'player sees no card.',
    inputSchema: MAKE_MAP_SCHEMA,
    label: () => 'Making a map',
    run: makeMap,
  },
  {
    name: 'place_party',
    description:
      'Put the party in an area of a map with no link: the map becomes the active map and known, and the area ' +
      'becomes explored. The player sees a card with the reason. Refused during combat.',
    inputSchema: PLACE_PARTY_SCHEMA,
    label: (engine, args) => `Placing the party in ${mapAreaName(engine, pyGet(args, 'map', null), pyGet(args, 'area', null))}`,
    run: placeParty,
  },
  {
    name: 'token',
    description:
      'Place, move, or remove a monster or NPC token that you add to the world yourself; an encounter ' +
      'procedure places its own monster tokens. A move, also to another map, keeps the id, label and ' +
      'encounter of the token, and a removal ends the encounter. A monster token stands for one group and needs a label. ' +
      "The player sees a card only when the token is in the party's area or leaves it, and sees the token " +
      'only while the party stands in its area.',
    inputSchema: TOKEN_SCHEMA,
    label: tokenLabel,
    run: token,
  },
  {
    name: 'set_map',
    description:
      'Change one map or one of its areas as the world changes: fog, a map fact, the vault record of the map, ' +
      'a new area, a new link, the target or the time of a link, a removed link, a door, the stocker, ' +
      'or whether it is a settlement. The engine checks the structure as make_map does, and refuses hidden fog for an explored area or for the map the party ' +
      "is on. The player sees a card only for fog that becomes known and for a door change in the party's area; " +
      'the Referee log keeps the rest.',
    inputSchema: SET_MAP_SCHEMA,
    label: () => 'Changing the map',
    run: setMap,
  },
]
