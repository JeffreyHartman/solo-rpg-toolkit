/**
 * The harness server, ported from `server.py`: one WebSocket at `/ws` for the open campaign, plus the built web app.
 * The doc comment of `packages/shared/src/protocol.ts` lists every message in both directions.
 *
 * No Referee, campaign library or Books screen is ported yet, so the server answers as `server.py` does with none of
 * them. `set_setting` and `open_page` are refused until tickets #161 and #159 port them.
 */
import type { PluginsByKind, ServerMessage } from '@solo-rpg/shared/protocol'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream'
import { WebSocketServer, type RawData, type WebSocket } from 'ws'
import { z } from 'zod'
import type { Engine } from './engine.ts'
import { HarnessError, PageNotFoundError } from './errors.ts'
import { playerHistory } from './history.ts'
import { hasMap } from './mapstate.ts'
import { playerEvents, playerState } from './playerview.ts'
import { TablePreferences } from './preferences.ts'
import { loads, pyRepr, truthy, type PyValue } from './python.ts'
import {
  CLOSE_WITHOUT_WRITEUP, OPENING_TURN, RESUME_SESSION, START_SESSION, START_WITHOUT_RECAP, campaignScreen, isOpen, unstarted,
} from './sessions.ts'
import { PLAYER, type Event } from './state.ts'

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

const REFEREE_MESSAGES = ['say', 'ask', 'compact', 'new_session', 'end_session', CLOSE_WITHOUT_WRITEUP]

const PAGE_SOURCES = ['rule', 'record', 'search']

const NO_CAMPAIGN = 'No campaign is open.'
const NO_REFEREE = 'No Referee is running for this campaign.'

/** A browser message: any JSON object, read with Python's `dict.get` semantics, as `server.py` reads it. */
const Incoming = z.looseObject({})
type Message = Record<string, unknown>

type Snapshot = Extract<ServerMessage, { type: 'snapshot' }>

class Hub {
  readonly sockets = new Set<WebSocket>()
  private readonly engine: Engine | null

  constructor(engine: Engine | null) {
    this.engine = engine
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
      context: null,
      campaign: this.campaignScreen(),
      referee_turn: false,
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
    if (kind === 'answer') {
      const command: Message = { type: 'answer_proposal', id: message.id ?? null, answer: message.answer ?? null }
      if (message.inputs !== undefined && message.inputs !== null) command.inputs = message.inputs
      return this.act(ws, command)
    }
    if (kind === 'answer_judgment') {
      return this.act(ws, { type: 'answer_judgment', id: message.id ?? null, answer: message.answer ?? null })
    }
    if (kind === 'set_setting') return reply(error('The TypeScript server does not change settings yet (#161).'))
    if (kind === 'open_page') return this.openPage(ws, message)
    if (kind === 'set_preferences') {
      this.guard(ws, () => new TablePreferences(this.engine!.paths.preferences).change(message))
      return
    }
    if (REFEREE_MESSAGES.includes(kind as string)) return reply(error(NO_REFEREE))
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
    send(ws, error(NO_REFEREE))
  }

  private act(ws: WebSocket, command: Message): void {
    let events: Event[] = []
    if (this.guard(ws, () => (events = this.engine!.act(command, PLAYER)))) this.broadcastEvents(events)
  }

  private openPage(ws: WebSocket, message: Message): void {
    this.guard(ws, () => {
      if (!PAGE_SOURCES.includes(String(message.source))) throw new PageNotFoundError(`no page source ${pyRepr(message.source)}`)
      throw new HarnessError('The TypeScript server does not show pages yet (#159).')
    })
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
export function createApp(engine: Engine | null, webDist: string | null = null): App {
  const hub = new Hub(engine)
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
  const stop = () =>
    new Promise<void>((resolve) => {
      for (const ws of wss.clients) ws.terminate()
      server.closeAllConnections()
      server.close(() => resolve())
    })
  return { server, listen, stop }
}
