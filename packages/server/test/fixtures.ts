/** Shared test helpers: temp folders and the test data that Python computed. */
import assert from 'node:assert/strict'
import type { BookShelf } from '../src/books.ts'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { ServerMessage } from '@solo-rpg/shared/protocol'
import { WebSocket } from 'ws'
import { CampaignPaths, createCampaign, loadState, writeJson } from '../src/campaign.ts'
import { Engine, openCampaign } from '../src/engine.ts'
import { buildRegistry } from '../src/registry.ts'
import { builtinPlugins } from '../src/plugins/index.ts'
import { startData, type MythicData } from '../../../plugins/mythic/server/chaos.ts'
import { OsePlugin } from '../../../plugins/ose/server/index.ts'
import { CONFIRM, PLAYER, REFEREE, type Actor, type CommandHandler, type Plugin, type PluginFactory, Registry } from '../src/registry.ts'
import { ScriptedDice, type DiceSource } from '../src/rng.ts'
import type { Referee, TurnKind } from '../src/referee/base.ts'
import type { RefereeEvent, ToolResultEvent } from '../src/referee/events.ts'
import { Call, ScriptedReferee, type Step } from '../src/referee/scripted.ts'
import type { RuleSpecData } from '../src/rules.ts'
import { gearFound } from '../src/gear.ts'
import { judgmentRequest } from '../src/judgment.ts'
import type { MapData } from '../src/mapstate.ts'
import type { Library } from '../src/library.ts'
import { createApp, type ServedReferee } from '../src/server.ts'
import { WAKE, type Event, type GameMap, type Member, type State } from '../src/state.ts'
import { loads, pyCopy, pyDict, type PyDict, type PyValue } from '../src/python.ts'

function data(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`./data/${name}`, import.meta.url), 'utf8'))
}

/** The output of `test/data/python_values.py`. */
export const PYTHON_VALUES = data('python-values.json') as Record<string, unknown>

/** The values that the Python harness computed, in `test/data/rulebook-values.json`. */
export const RULEBOOK_VALUES = data('rulebook-values.json') as Record<string, unknown>

/** The only item of `items`. Python's `[card] = events` fails on zero or two items, and this does too. */
export function one<T>(items: readonly T[]): T {
  assert.equal(items.length, 1, `expected exactly one item, got ${JSON.stringify(items)}`)
  return items[0] as T
}

/** A check for `assert.throws`: an error of `kind` whose message holds each text and matches each pattern of `parts`. */
export function refused(kind: new (...args: never[]) => Error, ...parts: (string | RegExp)[]): (error: unknown) => boolean {
  return (error) => error instanceof kind &&
    parts.every((part) => (typeof part === 'string' ? error.message.includes(part) : part.test(error.message)))
}

export const types = (events: readonly { type: string }[]) => events.map((e) => e.type)

export const wakes = (events: Event[]): Event[] => events.filter((e) => e.type === WAKE)

/** A new temp folder that is removed when the test `t` ends. */
export function tempFolder(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'solo-harness-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

/** Write a file at `path` that the hidden `FakeImporter` reads as the PDF of `book`, or as a PDF of no known book. */
export function fakePdf(path: string, book?: string): string {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, book ? `%FAKE ${book}\n` : '%PDF-1.7\nnot a fake book\n')
  return path
}

/** Write one table payload under the `tables` folder of `root`. */
export function writeTable(root: string, name: string, payload: unknown): void {
  const path = join(root, 'tables', `${name}.json`)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(payload))
}

/** Copy every committed OSE table into the data folder `root`, for a test that writes its own data there. */
export function copyOseTables(root: string): void {
  cpSync(OSE_DATA_DIR, root, { recursive: true })
}

/** Two maps in the save format: `hand_made`, the map of `HAND_MADE_MAP` in `tests/harness_fixtures.py`, and `level_2`. */
export const MAPS = data('maps.json') as Record<'hand_made' | 'level_2', GameMap>

/** What the functions of `src/geometry.ts` give for the maps of `maps.json` and for the `lay_out` cases. */
export const GEOMETRY = data('geometry.json') as Record<string, unknown>

export const HAND_MADE_MAP = MAPS.hand_made

/** `HAND_MADE_MAP` with a feature of `kind` in the hall. */
export function mapWith(kind: string): GameMap {
  const map = pyCopy(HAND_MADE_MAP)
  map.areas.hall!.features = [{ label: 'The Fox', at: [5, 5], kind }]
  return map
}

/** `map` as a settlement named Fenwick, which no stocker fills. */
export function settlement(map: MapData = HAND_MADE_MAP): MapData {
  return { ...map, name: 'Fenwick', settlement: true, stocker: null }
}

/** The stat block of an invented monster in the form of an imported monster file. */
export function statBlock({
  ac = '6 [13]', hd = '1 (4hp)', attacks = '1 × nip (1d6)', thac0 = '19 [0]', xp = 'none', appearing = '2d4 (4d6)',
} = {}): string {
  return [
    'Pests of the fens.', `**AC** ${ac}, **HD** ${hd}, **Att** ${attacks},`,
    `**THAC0** ${thac0}, **MV** 90’ (30’), **ML** 7, **XP** ${xp}, **NA** ${appearing}, **TT** None`, '- **Smell:** Of old eggs.',
  ].join('\n\n')
}

/** Write the OSE monster file of the rules library `rules`, with the text of each of `monsters` under its heading. */
export function writeMonsters(rules: string, monsters: Record<string, string>): void {
  mkdirSync(join(rules, 'ose'), { recursive: true })
  const sections = Object.entries(monsters).map(([heading, text]) => `## ${heading}\n\n${text}\n`)
  writeFileSync(join(rules, 'ose', 'monsters.md'), ['# Monsters\n', ...sections].join('\n'))
}

/** Write the book of the hidden fake ruleset into the rules library `rules`, and return `rules`. */
export function writeFakeBook(rules: string): string {
  mkdirSync(join(rules, 'fake'), { recursive: true })
  writeFileSync(join(rules, 'fake', 'fake.md'), '# Fake Rules\n\n## Pushing On\n\nA synthetic rule: roll a d6.\n\n## Resting\n\nAnother rule.\n')
  return rules
}

/** A party member before `createCampaign` gives it an id. */
export interface NewMember {
  name: string
  hp?: Member['hp']
  conditions?: string[]
  [key: string]: unknown
}

export interface CampaignOptions {
  plugins?: string[]
  mapData?: MapData
  start?: string
  /** The party. `createCampaign` gives the members the ids `c1`, `c2`, ... in order. */
  party?: NewMember[]
  extraMaps?: Record<string, MapData>
  /** Keys saved over the state after it is made, as the Python tests do with `write_json`. */
  changes?: Partial<State>
  /** The dice of the engine. The default has no rolls. */
  dice?: DiceSource
  /** The campaign settings, `section -> key -> value`, as `settings` of `create_campaign`. */
  settings?: PyDict<PyDict<PyValue>>
}

/** A synthetic rule index entry for the cards of a plugin that a test defines, as `TEST_RULES` of `harness_fixtures.py`. */
export const TEST_RULES: PyDict<RuleSpecData> = pyDict([
  ['test.rule', pyDict([['book', 'Test Book'], ['section', 'Test rule'], ['pages', '1'], ['file', 'test.md'], ['heading', 'Test rule']])],
])

/** The rule of `TEST_RULES` under the prefix of the test plugin `plugin`, `<plugin>.rule`, for a plugin to register. */
export function testRules(plugin: string): PyDict<RuleSpecData> {
  return pyDict([[`${plugin}.rule`, TEST_RULES['test.rule']!]])
}

/** A plugin `name` of `kind` whose `register` runs `register` with the plugin itself. */
export function testPlugin(
  name: string, kind: Plugin['kind'], register: (registry: Registry, plugin: Plugin) => void = () => {},
): Plugin {
  const plugin: Plugin = { name, kind, register: (registry) => register(registry, plugin) }
  return plugin
}

/** A module whose command `finder.find` returns a `gear_found` event with the `coins` and the `items` of the command. */
export const finder = (): Plugin => testPlugin('finder', 'module', (registry) => {
  registry.addCommand('finder.find', (_state, command) => [
    gearFound(command.coins as Record<string, PyValue>, command.items as Record<string, PyValue>[]),
  ], [PLAYER])
})

/** The time units of a test ruleset, for `Registry.setTimeUnits`. */
export const TIME_UNITS = pyDict([
  ['round', { label: 'round', seconds: 10 }],
  ['turn', { label: 'dungeon turn', seconds: 600 }],
  ['day', { label: 'day', seconds: 86400 }],
])

/** A registry whose one plugin is the ruleset `owl`, whose registration runs `register`. */
export function owl(register: (registry: Registry, plugin: Plugin) => void): Registry {
  return buildRegistry(['owl'], { owl: () => testPlugin('owl', 'ruleset', register) })
}

/** Open the campaign folder `root` with the shipped plugins and `factories` over them, and the rules library `rulesDir`. */
export function reopen(
  root: string, dice: DiceSource = new ScriptedDice([]), factories: Record<string, PluginFactory> = {}, rulesDir: string | null = null,
  refereeRuns = true,
): Engine {
  return openCampaign(root, dice, { ...BUILTIN_PLUGINS, ...factories }, rulesDir, refereeRuns)
}

/** The light and the items of an OSE campaign whose first member has lit the torch of the starting gear. */
export const TORCH_LIT: Partial<State> = {
  light: [{ id: 'l1', source: 'torch', bearer: 'c1', remaining: { value: 3600, max: 3600 } }], items: [],
}

/**
 * A campaign folder in `root` made by `createCampaign`, with `mapData` as map `level-1`, the party token in `start`,
 * and `changes` saved into its state, as `make_campaign` of `harness_fixtures.py` and `write_json` in the Python tests.
 * An OSE campaign with a party is in play, so its torch is lit. With an empty party it is a new campaign.
 */
export function makeCampaign(root: string, options: CampaignOptions = {}): string {
  const { plugins = [], mapData = HAND_MADE_MAP, start = 'gate', party = [{ name: 'Brannoc' }], extraMaps = {}, settings = null } = options
  const changes = { ...(plugins.includes('ose') && party.length ? TORCH_LIT : {}), ...options.changes }
  createCampaign(root, plugins, {
    mapData, start, party: pyCopy(party) as never, extraMaps: pyDict(Object.entries(extraMaps)), settings,
  })
  if (Object.keys(changes).length) {
    const paths = new CampaignPaths(root)
    const state = loadState(paths)
    for (const [key, value] of Object.entries(changes)) state[key] = value
    writeJson(paths.state, state)
  }
  return root
}

/** The folder of a new `makeCampaign` campaign in a temp folder of the test `t`. */
export const newCampaign = (t: TestContext, options: CampaignOptions = {}): string => makeCampaign(join(tempFolder(t), 'campaign'), options)

/**
 * An engine on the campaign folder `root` with `registry` in place of the plugins that its `campaign.json` names, and
 * scripted dice with no rolls.
 */
export function openTestCampaign(root: string, registry: Registry = new Registry(), dice: DiceSource = new ScriptedDice([])): Engine {
  const paths = new CampaignPaths(root)
  return new Engine(paths, loadState(paths), registry, dice)
}

/** The shipped plugins with an OSE ruleset that runs no wandering checks, so a move takes no dice (`NO_WANDERING_PLUGINS`). */
/** The OSE data folder of the checkout, `OSE_DATA_DIR` of the Python harness. */
export const OSE_DATA_DIR = fileURLToPath(new URL('../../../templates/ose/data', import.meta.url))

/** The `data` folder of the checkout, which holds the Mythic fate chart. */
export const MYTHIC_DATA_DIR = fileURLToPath(new URL('../../../data', import.meta.url))

/** The Mythic bundled rule text of the checkout (ADR 0020). */
export const MYTHIC_TEXT_DIR = fileURLToPath(new URL('../../../plugins/mythic/rules', import.meta.url))

/** A rules library that does not exist. */
export const NO_RULES = '/nonexistent/rules'

/** The shipped plugins, with a FlexTale data folder and a rules library that do not exist, as `BUILTIN_PLUGINS` of `harness_fixtures.py`. */
export const BUILTIN_PLUGINS = builtinPlugins('/nonexistent/flextale-data', OSE_DATA_DIR, MYTHIC_DATA_DIR, MYTHIC_TEXT_DIR, NO_RULES)

export const NO_WANDERING_PLUGINS: Record<string, PluginFactory> = { ...BUILTIN_PLUGINS, ose: () => new OsePlugin(OSE_DATA_DIR, NO_RULES, null) }

/** The events of one turn of `referee`. */
export async function runTurn(referee: Referee, text = 'I look around.', kind?: TurnKind): Promise<RefereeEvent[]> {
  const events: RefereeEvent[] = []
  for await (const event of referee.turn(text, null, kind)) events.push(event)
  return events
}

export const toolResults = (events: RefereeEvent[]) => events.filter((e): e is ToolResultEvent => e.type === 'tool_result')

/** The tool results of one turn of a scripted Referee that takes `steps` on `engine`. */
export async function refereeTurn(engine: Engine, ...steps: Step[]): Promise<ToolResultEvent[]> {
  return toolResults(await runTurn(new ScriptedReferee(engine, engine.paths, [steps])))
}

/** The result of the engine tool `tool`, called once by a scripted Referee. */
export async function refereeCalls(engine: Engine, tool: string, input: Record<string, unknown> = {}): Promise<ToolResultEvent> {
  return one(await refereeTurn(engine, Call(`mcp__engine__${tool}`, input)))
}

/** Add `quantity` of the item `name` to `who`, a member id or `party`, on the sheet, and return the id of the item. */
export function carry(engine: Engine, who: string, name: string, quantity = 1): string {
  engine.act({ type: 'set_field', who, field: 'items', op: 'add', value: { name, quantity } })
  return engine.state().items!.at(-1)!.id
}

export interface MythicOptions {
  /** The chaos factor saved into `state.mythic`. */
  chaos?: number
  /** More plugin data saved into `state.mythic`, over the start data. */
  mythic?: Partial<MythicData>
  plugins?: string[]
  /** The setting `mythic.interpretation`. */
  interpretation?: string
  /** False to open the campaign as the server does with no Referee. */
  refereeRuns?: boolean
}

/** A campaign of the fake ruleset and Mythic, or `plugins`, with the dice `rolls`. */
export function mythicEngine(t: TestContext, rolls: number[] = [], options: MythicOptions = {}): Engine {
  const { chaos, mythic = {}, plugins = ['fake', 'mythic'], interpretation, refereeRuns = true } = options
  const saved = { ...(chaos === undefined ? {} : { chaos_factor: chaos }), ...mythic }
  const changes = Object.keys(saved).length ? { mythic: { ...startData(), ...saved } } : {}
  const engine = reopen(newCampaign(t, { plugins, changes }), new ScriptedDice(rolls), {}, null, refereeRuns)
  if (interpretation !== undefined) engine.changeSetting('mythic', 'interpretation', interpretation)
  return engine
}

/**
 * A registry with the OSE ruleset with no wandering checks, and `TEST_RULES`, so a test can add procedures that cite
 * `test.rule`.
 */
export function oseRegistry(): Registry {
  const registry = new Registry()
  registry.addPlugin(NO_WANDERING_PLUGINS.ose!())
  registry.addRules(TEST_RULES)
  return registry
}

/**
 * An engine on an OSE `makeCampaign` campaign in a temp folder of `t`, opened with `NO_WANDERING_PLUGINS` and the scripted dice
 * `rolls`, as `open_engine` of `harness_fixtures.py`. The registry is built by `buildRegistry`, so `checkRolls` and `checkCitations` run.
 */
export function oseEngine(t: TestContext, rolls: number[] = [], options: CampaignOptions = {}): Engine {
  const root = newCampaign(t, { plugins: ['ose'], ...options })
  return openOse(root, options.dice ?? new ScriptedDice(rolls))
}

/** Opens the campaign folder `root` with `NO_WANDERING_PLUGINS`, as `open_engine` of `harness_fixtures.py`. */
export function openOse(root: string, dice: DiceSource = new ScriptedDice([])): Engine {
  return openCampaign(root, dice, NO_WANDERING_PLUGINS)
}

/**
 * An engine for `makeCampaign` in a temp folder of the test `t`. With `register`, the campaign's one plugin is the
 * ruleset `bare`, whose registration runs `register`; without it, the campaign has no plugin.
 */
export function bareEngine(t: TestContext, options: CampaignOptions = {}, register?: (registry: Registry, plugin: Plugin) => void): Engine {
  const factories: Record<string, PluginFactory> = register === undefined ? {} : { bare: () => testPlugin('bare', 'ruleset', register) }
  const plugins = options.plugins ?? (register === undefined ? [] : ['bare'])
  return reopen(newCampaign(t, { ...options, plugins }), options.dice, factories)
}

/** A handler that returns one event `lair.<name>`, as `_done` of `tests/test_harness_control.py`. */
function done(name: string): CommandHandler {
  return () => [{ type: `lair.${name}`, text: `${name[0]!.toUpperCase()}${name.slice(1)}.` }]
}

/** `_peek` of `tests/test_harness_control.py`: it raises a judgment call, and goes on from the answer. */
const peek: CommandHandler = (_state, command) => {
  if (!('judgment' in command)) {
    return [judgmentRequest('lair.questions', 'Is the lair empty?', { suggestion: 'yes', reason: 'r', options: ['yes', 'no'] })]
  }
  return [{ type: 'lair.peeked', text: `Peeked: ${(command.judgment as { answer: string }).answer}.` }]
}

/** The ruleset `lair` of `tests/test_harness_control.py`, with one procedure for each set of starters. */
export function lairPlugin(): Plugin {
  return testPlugin('lair', 'ruleset', (registry) => {
    for (const name of ['roar', 'hide', 'wait', 'collapse', 'sneak', 'peeked'] as const) {
      registry.addEvent(`lair.${name}`, 'broadcast', `The lair test event ${name}.`)
    }
    const starters: [string, readonly Actor[]][] = [['roar', [REFEREE]], ['hide', [PLAYER]], ['wait', [PLAYER, REFEREE]]]
    for (const [name, who] of starters) {
      registry.addProcedure(`lair.${name}`, done(name), 'auto', { label: `${name[0]!.toUpperCase()}${name.slice(1)}`, starters: who })
    }
    registry.addCommand('lair.collapse', done('collapse'), [REFEREE], {
      description: 'Collapse the lair.', inputs: { type: 'object', properties: {} },
    })
    registry.addProcedure('lair.sneak', done('sneak'), CONFIRM, { label: 'Sneak' })
    registry.addJudgmentCategory('lair.questions', 'Lair questions')
    registry.addProcedure('lair.peek', peek, 'auto', { label: 'Peek', judgmentCategories: ['lair.questions'] })
  })
}

/** An engine on the `lair` ruleset in a temp folder of the test `t`. */
export function lairEngine(t: TestContext): Engine {
  return reopen(newCampaign(t, { plugins: ['lair'] }), new ScriptedDice([]), { lair: lairPlugin })
}

/** A WebSocket connection to a test server. `receive` waits for the next message, up to `RECEIVE_TIMEOUT` ms. */
export interface Client {
  /** The next message, read with `loads`, so its dicts keep the key order of the text. */
  receive: () => Promise<ServerMessage>
  send: (message: unknown) => void
  /** Send `text` as it is, not as JSON. */
  sendText: (text: string) => void
  /** Resolves to the close code when the server closes the socket. */
  closed: Promise<number>
}

const RECEIVE_TIMEOUT = 10_000

/**
 * Serve `engine` (null for no campaign), with `referee`, `library` and the Books screen `books` if given, on a free port of 127.0.0.1 until the test `t` ends. `connect` opens a
 * WebSocket client to it, which the server's `stop` closes.
 */
export async function serveApp(
  t: TestContext, engine: Engine | null, webDist: string | null = null, referee: ServedReferee | null = null, library: Library | null = null,
  books: BookShelf | null = null, home = '/',
) {
  const app = createApp(engine, webDist, referee, library, books, home)
  const port = await app.listen(0, '127.0.0.1')
  t.after(app.stop)
  const url = `http://127.0.0.1:${port}/`
  const connect = () => connectTo(port)
  return { url, connect, server: app.server }
}

/** A WebSocket client to the harness server on `port` of 127.0.0.1. */
export async function connectTo(port: number): Promise<Client> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`)
  const queue: ServerMessage[] = []
  const waiting: ((message: ServerMessage) => void)[] = []
  ws.on('message', (data: Buffer) => {
    const message = loads(data.toString()) as unknown as ServerMessage
    const waiter = waiting.shift()
    if (waiter) waiter(message)
    else queue.push(message)
  })
  const closed = new Promise<number>((resolve) => ws.once('close', resolve))
  await new Promise((resolve, reject) => ws.once('open', resolve).once('error', reject))
  const receive = () => {
    const next = queue.shift()
    if (next) return Promise.resolve(next)
    return new Promise<ServerMessage>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('no message from the server')), RECEIVE_TIMEOUT)
      waiting.push((message) => {
        clearTimeout(timer)
        resolve(message)
      })
    })
  }
  return { receive, send: (message) => ws.send(JSON.stringify(message)), sendText: (text) => ws.send(text), closed }
}

/** A message from the server, whose keys a test can read without a check of its type. */
export type Message = ServerMessage & Record<string, unknown>
export type RefereeMessage = { type: 'referee'; event: Record<string, unknown> & { type: string } }

export const turnEnds = (message: Message) => message.type === 'turn' && message.running === false

/** The next messages of `client`, up to and with the first one of the type `last`, or the first one that `last` accepts. */
export async function receiveUntil(client: Client, last: ServerMessage['type'] | ((message: Message) => boolean)): Promise<Message[]> {
  const isLast = typeof last === 'string' ? (message: Message) => message.type === last : last
  const messages: Message[] = []
  do messages.push((await client.receive()) as Message)
  while (!isLast(messages.at(-1)!))
  return messages
}

/** The messages up to the end of the Referee turn, the `turn` message that ends it included. */
export const receiveTurn = (client: Client) => receiveUntil(client, turnEnds)

/** The Referee events that `messages` carry. */
export const refereeEvents = (messages: Message[]) =>
  messages.filter((m): m is Message & RefereeMessage => m.type === 'referee').map((m) => m.event)

/** An OSE fight in the engine's combat frame against one goblin `m1`, before its first initiative roll, as `goblin_fight` of `harness_fixtures.py`. */
export function goblinFight(map: string | null) {
  return {
    map, round: 0, phase_label: 'party acts',
    rows: [{ id: 'm1', name: 'goblin', token: null, out: false, hp: { value: 4, max: 4 }, status: 'alive' }],
    plugins: {
      ose: {
        phase: 'party', next: 'monsters', acted: [], waiting: [], outcomes: [],
        stats: { m1: { ac: 6, thac0: 19, attacks: [{ count: 1, name: null, damage: '1d6' }], generic: false, xp: null } },
      },
    },
  }
}
