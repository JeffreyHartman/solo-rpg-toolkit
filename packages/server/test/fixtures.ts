/** Shared test helpers: temp folders and the test data that Python computed. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import type { TestContext } from 'node:test'
import type { ServerMessage } from '@solo-rpg/shared/protocol'
import { WebSocket } from 'ws'
import { CampaignPaths, STATE_VERSION, writeJson } from '../src/campaign.ts'
import type { CommandRules } from '../src/commands/command.ts'
import { openCampaign, type Engine } from '../src/engine.ts'
import { addMap, placeParty, type MapData } from '../src/mapstate.ts'
import { createApp, type ServedReferee } from '../src/server.ts'
import type { GameMap, Member, State } from '../src/state.ts'
import type { Registry } from '../src/registry.ts'
import { loads, pyCopy, pyDict } from '../src/python.ts'
import { ScriptedDice } from '../src/rng.ts'

function data(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`./data/${name}`, import.meta.url), 'utf8'))
}

/** The output of `test/data/python_values.py`. */
export const PYTHON_VALUES = data('python-values.json') as Record<string, unknown>

/** A new temp folder that is removed when the test `t` ends. */
export function tempFolder(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'solo-harness-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

/** Write one table payload under the `tables` folder of `root`. */
export function writeTable(root: string, name: string, payload: unknown): void {
  const path = join(root, 'tables', `${name}.json`)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(payload))
}

/** Two maps in the save format: `hand_made`, the map of `HAND_MADE_MAP` in `tests/harness_fixtures.py`, and `level_2`. */
export const MAPS = data('maps.json') as Record<'hand_made' | 'level_2', GameMap>

/** The output of `test/data/python_geometry.py`. */
export const PYTHON_GEOMETRY = data('python-geometry.json') as Record<string, unknown>

export const HAND_MADE_MAP = MAPS.hand_made

export interface CampaignOptions {
  plugins?: string[]
  mapData?: MapData
  start?: string
  party?: Member[]
  extraMaps?: Record<string, MapData>
  /** Keys saved over the state after it is made, as the Python tests do with `write_json`. */
  changes?: Partial<State>
}

/**
 * A campaign folder in `root` with `mapData` as map `level-1`, the party token in `start`, and `changes` saved into its
 * state. It stands in for `create_campaign` of `campaign.py` and writes no vault.
 */
export function makeCampaign(root: string, options: CampaignOptions = {}): string {
  const { plugins = ['bare'], mapData = HAND_MADE_MAP, start = 'gate', party = [{ name: 'Brannoc' }], extraMaps = {}, changes = {} } = options
  const paths = new CampaignPaths(root)
  writeJson(paths.settings, { plugins, name: basename(root) })
  const state: State = { version: STATE_VERSION, session: 1, party: { members: pyCopy(party) }, maps: pyDict(), active_map: null }
  addMap(state, 'level-1', mapData)
  for (const [id, extra] of Object.entries(extraMaps)) addMap(state, id, extra)
  placeParty(state, 'level-1', start)
  writeJson(paths.state, { ...state, ...changes })
  return root
}

/** Open a test campaign with no implicit random values. Tests that roll give their own explicit `ScriptedDice`. */
export function openTestCampaign(root: string, rules: Partial<CommandRules> = {}, registry?: Registry): Engine {
  return openCampaign(root, rules, new ScriptedDice([]), registry)
}

/** An engine for `makeCampaign` in a temp folder of the test `t`, with `rules` in place of a ruleset. */
export function bareEngine(t: TestContext, options: CampaignOptions = {}, rules: Partial<CommandRules> = {}): Engine {
  return openTestCampaign(makeCampaign(join(tempFolder(t), 'bare'), options), rules)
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

const RECEIVE_TIMEOUT = 2000

/**
 * Serve `engine` (null for no campaign), with `referee` if given, on a free port of 127.0.0.1 until the test `t` ends. `connect` opens a
 * WebSocket client to it, which the server's `stop` closes.
 */
export async function serveApp(t: TestContext, engine: Engine | null, webDist: string | null = null, referee: ServedReferee | null = null) {
  const app = createApp(engine, webDist, referee)
  const port = await app.listen(0, '127.0.0.1')
  t.after(app.stop)
  const url = `http://127.0.0.1:${port}/`
  const connect = async (): Promise<Client> => {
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
  return { url, connect, server: app.server }
}
