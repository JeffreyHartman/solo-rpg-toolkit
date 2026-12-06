/**
 * The harness server for the slice, ported from `server.py`: one WebSocket at `/ws` for the open campaign, plus the
 * built web app. Message types come from `web/src/lib/protocol.ts`, so the compiler checks both ends against one copy.
 *
 * The slice handles `act`, `set_preferences`, `resume_session`, `start_session` and `start_without_recap` from the
 * browser, and sends `snapshot`, `history`, `events` and `error`. It runs with no Referee (`--referee none`).
 */
import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { extname, join, normalize, sep } from 'node:path'
import { WebSocketServer, type RawData, type WebSocket } from 'ws'
import { type Engine, PLAYER } from './engine.ts'
import { HarnessError } from './errors.ts'
import { playerHistory } from './history.ts'
import { hasMap } from './mapstate.ts'
import { playerEvents, playerState } from './playerview.ts'
import { TablePreferences } from './preferences.ts'
import { campaignScreen, isOpen, RESUME_SESSION, START_SESSION, START_WITHOUT_RECAP, unstarted } from './sessions.ts'
import type { Event } from './state.ts'
import type { ClientMessage, Command, ServerMessage } from '../../web/src/lib/protocol.ts'

const NO_BUILD_PAGE = `<!doctype html><meta charset="utf-8"><title>Harness</title>
<p>The web app is not built. Run <code>npm install && npm run build</code> in
<code>web/</code>, or run <code>npm run dev</code> there and open the Vite URL.</p>`

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.woff': 'font/woff', '.woff2': 'font/woff2', '.json': 'application/json', '.ico': 'image/x-icon',
}

type Snapshot = Extract<ServerMessage, { type: 'snapshot' }>

class Hub {
  readonly engine: Engine
  readonly sockets = new Set<WebSocket>()

  constructor(engine: Engine) {
    this.engine = engine
  }

  snapshot() {
    return {
      state: playerState(this.engine.state()),
      actions: this.engine.availableActions(),
      routes: this.engine.routes(),
      status: this.engine.statusLine(),
    }
  }

  snapshotMessage(): Snapshot {
    const state = this.engine.state()
    return {
      type: 'snapshot',
      ...this.snapshot(),
      settings: this.engine.settings(),
      fields: { member: [], party: [], campaign: [], combat: [] },
      creation: null,
      procedures: [],
      context: null,
      campaign: campaignScreen(this.engine.paths, state.session, hasMap(state)),
      referee_turn: false,
      preferences: new TablePreferences(this.engine.paths.preferences).read(),
      rules: {},
      records: this.engine.recordPaths(),
    }
  }

  handle(ws: WebSocket, message: ClientMessage): void {
    switch (message.type) {
      case RESUME_SESSION:
        return this.openTable(ws, true)
      case START_SESSION:
      case START_WITHOUT_RECAP:
        return this.openTable(ws, false)
      case 'act':
        return this.act(ws, message.command)
      case 'set_preferences':
        this.guard(ws, () => new TablePreferences(this.engine.paths.preferences).change(message))
        return
      default:
        send(ws, { type: 'error', message: `the TypeScript slice does not handle '${message.type}'` })
    }
  }

  /** Answer a campaign screen button with the chat history, if the button fits the current session. No Referee runs. */
  private openTable(ws: WebSocket, resume: boolean): void {
    const state = this.engine.state()
    const session = state.session
    const opening = !resume && unstarted(session, hasMap(state))
    if (resume && !isOpen(this.engine.paths, session)) {
      return send(ws, { type: 'error', message: `Session ${session} is not open, so there is nothing to resume.` })
    }
    if (!resume && !opening && isOpen(this.engine.paths, session)) {
      return send(ws, { type: 'error', message: `Session ${session} is open. Use Resume session ${session}.` })
    }
    if (!resume) this.engine.sessionCard()
    send(ws, { type: 'history', entries: playerHistory(this.engine.paths) })
  }

  private act(ws: WebSocket, command: Command): void {
    let events: Event[] = []
    if (!this.guard(ws, () => (events = this.engine.act(command, PLAYER)))) return
    this.broadcast({ type: 'events', events: playerEvents(events), ...this.snapshot() })
  }

  /** Run `work`; send a harness error, or any other error with its class name, to `ws` only. Return whether it ran. */
  private guard(ws: WebSocket, work: () => unknown): boolean {
    try {
      work()
      return true
    } catch (error) {
      const message = error instanceof HarnessError ? error.message : `${(error as Error).name}: ${(error as Error).message}`
      send(ws, { type: 'error', message })
      return false
    }
  }

  broadcast(payload: ServerMessage): void {
    for (const socket of this.sockets) send(socket, payload)
  }
}

/** The text of one WebSocket message: `ws` gives a Buffer, or an ArrayBuffer or Buffer fragments for other binary types. */
function text(data: RawData): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString()
  return data instanceof ArrayBuffer ? Buffer.from(data).toString() : data.toString()
}

function send(ws: WebSocket, payload: ServerMessage): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(payload))
}

/** The file of `webDist` that `url` names, with `index.html` for a folder, or null outside `webDist` or for no file. */
function staticFile(webDist: string, url: string): string | null {
  const path = decodeURIComponent(new URL(url, 'http://x').pathname)
  let file = normalize(join(webDist, path))
  if (file !== webDist && !file.startsWith(webDist + sep)) return null
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
  return existsSync(file) && statSync(file).isFile() ? file : null
}

function serveStatic(webDist: string | null, req: IncomingMessage, res: ServerResponse): void {
  if (webDist === null) {
    res.writeHead(200, { 'content-type': TYPES['.html']! }).end(NO_BUILD_PAGE)
    return
  }
  const file = staticFile(webDist, req.url ?? '/')
  if (file === null) {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('Not Found')
    return
  }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
  createReadStream(file).pipe(res)
}

/**
 * An HTTP server for `engine` that serves `webDist` (null when the web app is not built) and the WebSocket at `/ws`.
 * `stop` drops every open connection first, as uvicorn does, since `server.close` alone waits for each socket to end.
 */
export function createApp(engine: Engine, webDist: string | null): { server: Server; stop: (done: () => void) => void } {
  const hub = new Hub(engine)
  const server = createServer((req, res) => serveStatic(webDist, req, res))
  const wss = new WebSocketServer({ server, path: '/ws' })
  wss.on('connection', (ws) => {
    hub.sockets.add(ws)
    send(ws, hub.snapshotMessage())
    ws.on('message', (data) => {
      let message: ClientMessage
      try {
        message = JSON.parse(text(data)) as ClientMessage
      } catch {
        return send(ws, { type: 'error', message: 'a message must be one JSON object' })
      }
      hub.handle(ws, message)
    })
    ws.on('close', () => hub.sockets.delete(ws))
  })
  const stop = (done: () => void) => {
    for (const ws of wss.clients) ws.terminate()
    server.closeAllConnections()
    server.close(done)
  }
  return { server, stop }
}
