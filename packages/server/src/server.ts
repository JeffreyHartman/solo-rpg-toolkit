/**
 * The harness server, ported from `server.py`: one WebSocket at `/ws` for the open campaign, plus the built web app.
 * The doc comment of `packages/shared/src/protocol.ts` lists every message in both directions.
 *
 * The Referee turns of `say`, `ask` and a waking `act` run here. No campaign library or Books screen is ported yet, so
 * the server answers as `server.py` does with none of them. The session flow with a Referee (`compact`, `new_session`,
 * `end_session`, the recap and the opening turn) is refused until #158 and #162.
 */
import type { ContextReading, Page, PluginsByKind, RefereeEvent as PlayerRefereeEvent, ServerMessage } from '@solo-rpg/shared/protocol'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream'
import { WebSocketServer, type RawData, type WebSocket } from 'ws'
import { z } from 'zod'
import type { Digest } from './digest.ts'
import type { Engine } from './engine.ts'
import { HarnessError, PageNotFoundError } from './errors.ts'
import { playerHistory } from './history.ts'
import { hasMap } from './mapstate.ts'
import { playerEvents, playerState } from './playerview.ts'
import { TablePreferences } from './preferences.ts'
import { loads, pyGet, pyOr, pyRepr, pyStr, truthy, type PyValue } from './python.ts'
import { playerParts, type Referee } from './referee/base.ts'
import type { RefereeEvent } from './referee/events.ts'
import { ENGINE_TOOL_PREFIX } from './referee/guard.ts'
import {
  CLOSE_WITHOUT_WRITEUP, OPENING_TURN, RESUME_SESSION, START_SESSION, START_WITHOUT_RECAP, campaignScreen, isOpen, unstarted,
} from './sessions.ts'
import { PLAYER, hasWake, type Event } from './state.ts'

const NO_BUILD_PAGE = `<!doctype html><meta charset="utf-8"><title>Harness</title>
<p>The web app is not built. Run <code>npm install && npm run build</code> in
<code>web/</code>, or run <code>npm run dev</code> there and open the Vite URL.</p>`

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.json': 'application/json', '.ico': 'image/x-icon',
}

const BOOK_MESSAGES = ['books', 'browse', 'choose_books', 'check_books', 'import_books']

const ENGINE_MESSAGES = [
  'act', 'say', 'ask', 'answer', 'answer_judgment', 'set_setting', 'set_preferences', 'compact', 'new_session',
  'end_session', CLOSE_WITHOUT_WRITEUP, RESUME_SESSION, START_SESSION, START_WITHOUT_RECAP, OPENING_TURN, 'open_page',
]

const SESSION_MESSAGES: Record<string, string> = { compact: '#162', new_session: '#158', end_session: '#158', [CLOSE_WITHOUT_WRITEUP]: '#158' }

/**
 * What the read-only markdown panel can show, by `open_page` source. A source takes a name or a key, never a path, and
 * throws `PageNotFoundError` for one it does not know. No source reads the Referee folder or the raw log. A `record`
 * key is a wiki link target, `Folder/Name` or a bare name, and `records.recordPage` checks it.
 */
const PAGE_SOURCES: Record<string, (engine: Engine, message: Message) => Page> = {
  rule: (engine, message) => engine.rulePage(pyStr(pyOr(message.key, ''))),
  record: (engine, message) => engine.recordPage(pyStr(pyOr(message.key, ''))),
  search: (engine, message) => engine.recordSearch(pyStr(pyOr(message.key, ''))),
}

const NO_CAMPAIGN = 'No campaign is open.'
const NO_REFEREE = 'No Referee is running for this campaign.'

const ASK_INPUT =
  'The player clicked Ask the Referee, with no message. Narrate what the party perceives now, or answer what waits for you.'

const ENGINE_REFUSED = 'The engine refused this call.'
const TOOL_FAILED = 'The call failed.'

/** A browser message: any JSON object, read with Python's `dict.get` semantics, as `server.py` reads it. */
const Incoming = z.looseObject({})
type Message = Record<string, unknown>

type Snapshot = Extract<ServerMessage, { type: 'snapshot' }>

/** The Referee methods that the server calls. The session flow of #158 adds `newSession`. */
export type ServedReferee = Pick<Referee, 'turn' | 'close' | 'contextUsage' | 'turnContext'>

class Hub {
  readonly sockets = new Set<WebSocket>()
  private readonly engine: Engine | null
  private readonly referee: ServedReferee | null
  private context: ContextReading | null = null
  /** The Referee turns that run or wait to run. From the first one on, the engine refuses player commands. */
  private queuedTurns = 0
  /** The end of the latest work that holds the turn lock. Work that takes the lock waits for it. */
  private turnLock: Promise<void> = Promise.resolve()
  private readonly running = new Set<Promise<void>>()

  constructor(engine: Engine | null, referee: ServedReferee | null = null) {
    this.engine = engine
    this.referee = referee
  }

  snapshot() {
    const engine = this.engine!
    return {
      state: playerState(engine.state()),
      actions: engine.availableActions(),
      routes: engine.routes(),
      status: engine.statusLine(),
    }
  }

  snapshotMessage(): Snapshot {
    const engine = this.engine!
    return {
      type: 'snapshot',
      ...this.snapshot(),
      settings: engine.settings(),
      fields: engine.fieldSpecs(),
      creation: engine.creationForm(),
      procedures: engine.procedureMenu(),
      context: this.context,
      campaign: this.campaignScreen(),
      referee_turn: this.queuedTurns > 0,
      preferences: new TablePreferences(engine.paths.preferences).read(),
      rules: engine.ruleCitations(),
      records: engine.recordPaths(),
    }
  }

  campaignScreen() {
    const engine = this.engine!
    const state = engine.state()
    return campaignScreen(engine.paths, state.session, hasMap(state))
  }

  firstMessage(): ServerMessage {
    return this.engine === null ? libraryMessage() : this.snapshotMessage()
  }

  handle(ws: WebSocket, message: Message): void {
    const kind = message.type
    const reply = (payload: ServerMessage) => send(ws, payload)
    if (kind === 'list_campaigns') return reply(libraryMessage())
    if (kind === 'new_campaign' || kind === 'open_campaign') return reply(error('This server has no campaign folder.'))
    if (BOOK_MESSAGES.includes(kind as string)) return reply(error('This server has no Books screen.'))
    if (this.engine === null && ENGINE_MESSAGES.includes(kind as string)) return reply(error(NO_CAMPAIGN))
    if (kind === RESUME_SESSION) return this.openTable(ws, true)
    if (kind === START_SESSION || kind === START_WITHOUT_RECAP) return this.openTable(ws, false)
    if (kind === OPENING_TURN) return this.retryOpening(ws)
    if (kind === 'act') return this.act(ws, truthy(message.command as PyValue) ? (message.command as Message) : {})
    if (kind === 'say') return this.say(ws, pyStr(pyOr(message.text, '')))
    if (kind === 'ask') return this.ask(ws)
    if (kind === 'answer') {
      const command: Message = { type: 'answer_proposal', id: message.id ?? null, answer: message.answer ?? null }
      if (message.inputs !== undefined && message.inputs !== null) command.inputs = message.inputs
      return this.act(ws, command, 'The player answered a proposal.')
    }
    if (kind === 'answer_judgment') {
      return this.act(ws, { type: 'answer_judgment', id: message.id ?? null, answer: message.answer ?? null }, 'The player answered a judgment call.')
    }
    if (kind === 'set_setting') return this.setSetting(ws, message)
    if (kind === 'open_page') return this.openPage(ws, message)
    if (kind === 'set_preferences') {
      this.guard(ws, () => new TablePreferences(this.engine!.paths.preferences).change(message))
      return
    }
    if (typeof kind === 'string' && Object.hasOwn(SESSION_MESSAGES, kind)) {
      return reply(error(this.referee === null ? NO_REFEREE : `The TypeScript server does not run ${kind} yet (${SESSION_MESSAGES[kind]!}).`))
    }
    reply(error(`unknown message type ${pyRepr(kind)}`))
  }

  /** Answer a campaign screen button with the chat history, if the button fits the current session. */
  private openTable(ws: WebSocket, resume: boolean): void {
    const engine = this.engine!
    const state = engine.state()
    const session = state.session
    const opening = !resume && unstarted(session, hasMap(state))
    if (resume && !isOpen(engine.paths, session)) {
      return send(ws, error(`Session ${session} is not open, so there is nothing to resume.`))
    }
    if (!resume && !opening && isOpen(engine.paths, session)) {
      return send(ws, error(`Session ${session} is open. Use Resume session ${session}.`))
    }
    if (opening && state.party.members.length === 0 && engine.creationForm() !== null) {
      return send(ws, error('Make a character before you start the campaign.'))
    }
    if (!resume) engine.sessionCard()
    send(ws, { type: 'history', entries: playerHistory(engine.paths) })
  }

  private retryOpening(ws: WebSocket): void {
    const state = this.engine!.state()
    if (!unstarted(state.session, hasMap(state))) {
      return send(ws, error('The campaign has started: the party stands on a map.'))
    }
    send(ws, error(this.referee === null ? NO_REFEREE : 'The TypeScript server does not run the opening turn yet (#158).'))
  }

  /**
   * Run `command` as the player and send its events to every connection. A command whose events hold a wake also
   * starts a Referee turn, whose input lists the events after `lead`.
   */
  private act(ws: WebSocket, command: Message, lead = 'The player clicked an action.'): void {
    const engine = this.engine!
    let events: Event[] = []
    if (!this.guard(ws, () => (events = engine.act(command, PLAYER)))) return
    if (this.referee === null || !hasWake(events)) return this.broadcastEvents(events)
    // The turn input lists this command's events, so the digest leaves them out.
    const digest = engine.unseenDigest(true)
    this.queueTurn()
    this.broadcastEvents(events)
    const shown = narrationRequest(lead, playerEvents(events))
    this.startTurn(() => this.runTurn(narrationRequest(lead, events), digest, false, shown), true)
  }

  private say(ws: WebSocket, text: string): void {
    if (this.referee === null) return send(ws, error(NO_REFEREE))
    this.engine!.logChat('Player', text)
    this.queueTurn()
    this.broadcast({ type: 'player', text })
    this.startTurn(() => this.runTurn(text), true)
  }

  private ask(ws: WebSocket): void {
    if (this.referee === null) return send(ws, error(NO_REFEREE))
    this.startTurn(() => this.runTurn(ASK_INPUT))
  }

  /** Count one more queued Referee turn. From the first one on, the engine refuses player commands. */
  private queueTurn(): void {
    this.queuedTurns += 1
    this.engine!.refereeTurnRunning = true
  }

  /**
   * Run `work`, a Referee turn, in the background, and tell every connection when it is the first turn queued.
   * `queued` says the caller already called `queueTurn`.
   */
  private startTurn(work: () => Promise<void>, queued = false): void {
    if (!queued) this.queueTurn()
    if (this.queuedTurns === 1) this.broadcast({ type: 'turn', running: true })
    this.start(this.finishTurn(work))
  }

  private async finishTurn(work: () => Promise<void>): Promise<void> {
    try {
      await work()
    } finally {
      this.queuedTurns -= 1
      if (this.queuedTurns === 0 && this.engine !== null) {
        this.engine.refereeTurnRunning = false
        this.broadcast({ type: 'turn', running: false, records: this.engine.recordPaths() })
      }
    }
  }

  /** Run `work` in the background. An error that it does not handle is logged, as asyncio logs a failed task. */
  private start(work: Promise<void>): void {
    const task = work.catch((caught: unknown) => console.error(caught)).finally(() => this.running.delete(task))
    this.running.add(task)
  }

  /** Run `work` once the work before it that holds the turn lock has ended. */
  private locked<T>(work: () => Promise<T>): Promise<T> {
    const run = this.turnLock.then(work)
    this.turnLock = run.then(() => undefined, () => undefined)
    return run
  }

  /**
   * Run one Referee turn with the digest, then mark the digest and the events of its own tool calls as seen. With
   * `takeDigest`, the digest is taken when the turn starts, after any turn queued before it. After a turn that ends
   * with an error the cursor stays, so the next turn gets the digest again.
   */
  private runTurn(playerInput: string, digest: Digest | null = null, takeDigest = true, shownInput: string | null = null): Promise<void> {
    const engine = this.engine!
    return this.locked(async () => {
      const taken = takeDigest ? engine.unseenDigest() : digest
      if (await this.streamTurn(playerInput, true, taken, shownInput)) engine.moveCursor()
      // TODO(#158): run End session here when the turn called the end_session tool.
    })
  }

  /**
   * Run one Referee turn and send the context reading after it. Call with the turn lock held. With `log`, the
   * narration goes into the raw log: the text after the turn's last tool call, since text before a tool call is a
   * status line. The context drawer shows `shownInput`, the player copy of `playerInput`. Returns false if the turn
   * ended with an error.
   */
  private async streamTurn(playerInput: string, log = false, digest: Digest | null = null, shownInput: string | null = null): Promise<boolean> {
    const referee = this.referee!
    let ok = true
    const narration: string[] = []
    try {
      for await (const event of referee.turn(playerInput, digest?.referee ?? null)) {
        this.broadcast({ type: 'referee', event: playerRefereeEvent(event) })
        if (event.type === 'text') narration.push(event.text)
        else if (event.type === 'tool_start') narration.length = 0
        if (event.type === 'tool_result' && event.events.length) this.broadcastEvents(event.events)
        if (event.type === 'done' && event.error) ok = false
      }
      if (log) this.engine!.logChat('Referee', narration.join(''))
      const shown = playerParts(referee.turnContext(), shownInput ?? playerInput, digest?.player ?? null)
      await this.sendContext(shown)
    } catch (caught) {
      // Any adapter failure (a lost CLI, an auth error) must end the turn for the UI.
      this.broadcast({ type: 'referee', event: { type: 'done', error: caught instanceof Error ? caught.message : pyStr(caught) } })
      return false
    }
    return ok
  }

  /** Change one campaign setting and send the settings to every connection, or an error to `ws` only. */
  private setSetting(ws: WebSocket, message: Message): void {
    const engine = this.engine!
    const changed = this.guard(ws, () => {
      engine.changeSetting(pyStr(message.section ?? null), pyStr(message.key ?? null), message.value ?? null)
    })
    if (!changed) return
    this.broadcast({ type: 'settings', settings: engine.settings() })
    // TODO(#162): a `referee` model or effort restarts the Referee, and a budget sends a new context reading.
  }

  /** Send the context reading of the latest turn to every connection. */
  private async sendContext(parts: ContextReading['parts']): Promise<void> {
    const tokens = await this.referee!.contextUsage()
    const budget = this.engine!.settings().referee.budget
    this.context = { type: 'context', tokens, budget, over: tokens !== null && tokens > budget, parts }
    this.broadcast(this.context)
  }

  /** End the Referee's turns: a scripted pause still ends, but its turn sends nothing to a closed server. */
  async close(): Promise<void> {
    await this.referee?.close()
  }

  /** Send the asker the page of the markdown panel that `message` names, from one of `PAGE_SOURCES`. */
  private openPage(ws: WebSocket, message: Message): void {
    let page: Page
    try {
      const source = pyGet(PAGE_SOURCES, pyStr(message.source))
      if (source === undefined) throw new PageNotFoundError(`no page source ${pyRepr(message.source)}`)
      page = source(this.engine!, message)
    } catch (caught) {
      if (!(caught instanceof HarnessError)) throw caught
      send(ws, error(caught.message))
      return
    }
    send(ws, { type: 'page', page })
  }

  /**
   * Run `work` and return whether it ran. A failure goes to `ws` only: a harness error as its message, any other error
   * with its class name, as `server.py` sends a plugin bug.
   */
  private guard(ws: WebSocket, work: () => unknown): boolean {
    try {
      work()
      return true
    } catch (caught) {
      if (caught instanceof HarnessError) send(ws, error(caught.message))
      else if (caught instanceof Error) send(ws, error(`${caught.name}: ${caught.message}`))
      else throw caught
      return false
    }
  }

  private broadcastEvents(events: Event[]): void {
    this.broadcast({ type: 'events', events: playerEvents(events), ...this.snapshot() })
  }

  private broadcast(payload: ServerMessage): void {
    for (const socket of this.sockets) send(socket, payload)
  }
}

/**
 * A Referee event for the browser: a tool start loses its input, and a tool result its output and its hidden events.
 * A failed call that the guard did not deny shows a fixed line in place of its error, which can name a secret.
 */
function playerRefereeEvent(event: RefereeEvent): PlayerRefereeEvent {
  if (event.type === 'tool_start') {
    const { input: _input, ...shown } = event
    return shown
  }
  if (event.type !== 'tool_result') return event
  const { output: _output, ...rest } = event
  const shown = { ...rest, events: playerEvents(event.events) }
  if (event.error !== undefined && !event.denied) shown.error = event.tool.startsWith(ENGINE_TOOL_PREFIX) ? ENGINE_REFUSED : TOOL_FAILED
  return shown
}

/** The turn input of a waking command: `lead`, then one line for each event. */
function narrationRequest(lead: string, events: Event[]): string {
  const lines = events.map((e) => `- ${pyStr(pyOr(e.text, e.type))}`).join('\n')
  return `${lead} The engine reports:\n${lines}\nNarrate the result.`
}

function error(message: string): ServerMessage {
  return { type: 'error', message }
}

/** The library message of a server with no campaign folder. `server.py` sends `plugins: {}` then, not a `PluginsByKind`. */
function libraryMessage(): ServerMessage {
  return { type: 'library', campaigns: [], plugins: {} as PluginsByKind }
}

function send(ws: WebSocket, payload: ServerMessage): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(payload))
}

/** The text of one WebSocket message: `ws` gives a Buffer, an ArrayBuffer, or a list of Buffer fragments. */
function text(data: RawData): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString()
  return data instanceof ArrayBuffer ? Buffer.from(data).toString() : data.toString()
}

/**
 * The browser message in `data`, or null for text that is not one JSON object. The Python server drops the
 * connection with no close frame then, so the caller does too, and the browser gets close code 1006.
 */
function parse(data: RawData): Message | null {
  let value: unknown
  try {
    value = loads(text(data))
  } catch {
    return null
  }
  // Zod's output is a plain object, which puts integer-like keys first, so the checked input goes on.
  return Incoming.safeParse(value).success ? (value as Message) : null
}

const ABSOLUTE_TARGET = /^[a-z][a-z\d+.-]*:\/\/[^/]*/i

/**
 * The decoded path of the request target `url`, which is a path or an absolute URL, or null for a bad percent escape.
 */
function urlPath(url: string): string | null {
  try {
    return decodeURIComponent(url.replace(ABSOLUTE_TARGET, '').split(/[?#]/, 1)[0] || '/')
  } catch {
    return null
  }
}

/**
 * The file of `webDist`, an absolute folder, that `url` names, with `index.html` for a folder. Null for a path that
 * leaves `webDist` through a `..` part, for no file, and for a path with a bad percent escape.
 */
function staticFile(webDist: string, url: string): string | null {
  const path = urlPath(url)
  if (path === null) return null
  let file = join(webDist, path)
  const inside = relative(webDist, file)
  if (inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) return null
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
  return existsSync(file) && statSync(file).isFile() ? file : null
}

/**
 * Run `work`, a handler of `ws`. An error that the handler does not turn into an error message drops the connection
 * with no close frame, as the Python server does, and the server goes on.
 */
function dropOnError(ws: WebSocket, work: () => void): void {
  try {
    work()
  } catch (error) {
    console.error(error)
    ws.terminate()
  }
}

/** Log an error that ends one request or connection, so that the server goes on. */
function logError(error: Error): void {
  console.error(error)
}

function notFound(res: ServerResponse): void {
  res.writeHead(404, { 'content-type': 'application/json' }).end('{"detail":"Not Found"}')
}

function serveStatic(webDist: string | null, req: IncomingMessage, res: ServerResponse): void {
  if (webDist === null) {
    if (urlPath(req.url ?? '/') === '/') {
      res.writeHead(200, { 'content-type': CONTENT_TYPES['.html']! }).end(NO_BUILD_PAGE)
    } else {
      notFound(res)
    }
    return
  }
  const file = staticFile(webDist, req.url ?? '/')
  if (file === null) {
    notFound(res)
    return
  }
  res.writeHead(200, { 'content-type': CONTENT_TYPES[extname(file)] ?? 'application/octet-stream' })
  // A read error after the status line cuts the connection, as Starlette does.
  pipeline(createReadStream(file), res, (error) => {
    if (error) res.destroy()
  })
}

export interface App {
  server: Server
  /** Listen on `host` and `port`, 0 for a free port, and resolve to the port. */
  listen: (port: number, host: string) => Promise<number>
  /** Drop every open connection, as uvicorn does on shutdown, then close the server. */
  stop: () => Promise<void>
}

/**
 * The harness server for `engine`, or for no campaign when it is null. It serves the web app in `webDist` when that
 * folder holds `index.html`, else a page that says to build it.
 */
export function createApp(engine: Engine | null, webDist: string | null = null, referee: ServedReferee | null = null): App {
  const hub = new Hub(engine, referee)
  const built = webDist !== null && existsSync(join(webDist, 'index.html')) ? resolve(webDist) : null
  const server = createServer((req, res) => {
    try {
      serveStatic(built, req, res)
    } catch (error) {
      console.error(error)
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('Internal Server Error')
    }
  })
  server.on('error', logError)
  const wss = new WebSocketServer({ server, path: '/ws' })
  // The WebSocketServer emits each error of `server` again.
  wss.on('error', logError)
  wss.on('connection', (ws) => {
    hub.sockets.add(ws)
    // A protocol error such as a frame with no mask: ws has sent the close frame already.
    ws.on('error', logError)
    ws.on('close', () => hub.sockets.delete(ws))
    ws.on('message', (data) => {
      const message = parse(data)
      if (message === null) ws.terminate()
      else dropOnError(ws, () => hub.handle(ws, message))
    })
    dropOnError(ws, () => send(ws, hub.firstMessage()))
  })
  const listen = (port: number, host: string) =>
    new Promise<number>((resolve, reject) => {
      server.once('error', reject)
      server.listen(port, host, () => resolve((server.address() as AddressInfo).port))
    })
  const stop = async () => {
    await new Promise<void>((resolve) => {
      for (const ws of wss.clients) ws.terminate()
      server.closeAllConnections()
      server.close(() => resolve())
    })
    await hub.close()
  }
  return { server, listen, stop }
}
