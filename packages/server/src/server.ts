/**
 * The harness server, ported from `server.py`: one WebSocket at `/ws` for the open campaign, plus the built web app.
 * The doc comment of `packages/shared/src/protocol.ts` lists every message in both directions.
 *
 * The Referee turns of `say`, `ask` and a waking `act` run here, with the campaign library, the session flow and the
 * Books screen.
 */
import type { BookRow as ProtocolBookRow, BookStep, ChatOffer, ContextReading, MechanicsCard, Page, PluginsByKind, RefereeEvent as PlayerRefereeEvent, ServerMessage } from '@solo-rpg/shared/protocol'
import { kilo } from '@solo-rpg/shared/tokens'
import { existsSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join, resolve } from 'node:path'
import { WebSocketServer, type RawData, type WebSocket } from 'ws'
import type { BookRow, BookShelf } from './books.ts'
import { listFolder } from './browse.ts'
import type { Digest } from './digest.ts'
import type { Engine } from './engine.ts'
import { BookError, HarnessError, PageNotFoundError } from './errors.ts'
import { playerHistory } from './history.ts'
import { incoming, type Incoming, type MessageType } from './incoming.ts'
import type { Library } from './library.ts'
import { hasMap, maps } from './mapstate.ts'
import { eventLine, playerEvents, refereeEvents, refereeLine, toldEvents } from './playerview.ts'
import { TablePreferences } from './preferences.ts'
import { loads, pyDict, pyGet, pyList, pyOr, pyOSErrorText, pyRepr, pyStr, truthy, type PyValue } from './python.ts'
import { endSessionRequest, openingRequest, playerParts, recapRequest, type Referee, type TurnKind } from './referee/base.ts'
import type { RefereeEvent } from './referee/events.ts'
import { ENGINE_TOOL_PREFIX } from './referee/guard.ts'
import { END_SESSION_TOOL } from './referee/tools.ts'
import {
  CLOSE_WITHOUT_WRITEUP, OPENING_TURN, RESUME_SESSION, START_SESSION, START_WITHOUT_RECAP, campaignScreen, isOpen, unstarted,
} from './sessions.ts'
import { PLAYER, hasWake, type Event, type State } from './state.ts'
import { serveStatic } from './static-files.ts'
import { sessionNote } from './vault.ts'

/** Milliseconds that a folder listing may take, for example on a drive that stopped answering. */
const BROWSE_TIMEOUT = 10_000
/** The fewest milliseconds between two `book_progress` messages of one step, apart from its first and last. */
const PROGRESS_INTERVAL = 250


/**
 * What the read-only markdown panel can show, by `open_page` source. A source takes a name or a key, never a path, and
 * throws `PageNotFoundError` for one it does not know. No source reads the Referee folder or the raw log. A `record`
 * key is a wiki link target, `Folder/Name` or a bare name, and `records.recordPage` checks it.
 */
const PAGE_SOURCES: Record<string, (engine: Engine, message: Incoming<'open_page'>) => Page> = {
  rule: (engine, message) => engine.rulePage(pyStr(pyOr(message.key, ''))),
  record: (engine, message) => engine.recordPage(pyStr(pyOr(message.key, ''))),
  search: (engine, message) => engine.recordSearch(pyStr(pyOr(message.key, ''))),
}

const NO_CAMPAIGN = 'No campaign is open.'
const NO_REFEREE = 'No Referee is running for this campaign.'

const ASK_INPUT =
  'The player clicked Ask the Referee, with no message. Narrate what the party perceives now, or answer what waits for you.'

/** The turn input of an out-of-character message, whose stated interpretation the Referee takes as fact, and whose answer keeps the secrets. */
function oocInput(text: string): string {
  return (
    'The player says this out of character, about the game and not as an action of the character. When it states an ' +
    'interpretation, for example of a meaning roll, take it as a fact of the fiction and do not roll again. ' +
    'Answer in plain words, with no narration. Say only what the party has found: a secret stays a secret, also when ' +
    'the player asks for it. The player reads the answer in the chat.\n\n' +
    text
  )
}

const NO_NOTE_WRITTEN = 'An earlier try at this write-up ended with no session note. Write the note this time.'

const ENGINE_REFUSED = 'The engine refused this call.'
const TOOL_FAILED = 'The call failed.'

const CLOSE_OFFER: ChatOffer = { label: 'Close without write-up', message: CLOSE_WITHOUT_WRITEUP }
const TRY_AGAIN_OFFER: ChatOffer = { label: 'Try again', message: OPENING_TURN }
const COMPACT_OFFER: ChatOffer = { label: 'Compact now', message: 'compact' }

/** The messages of the Books screen. */
type BookType = 'books' | 'browse' | 'choose_books' | 'check_books' | 'import_books'
/** The messages that `Table` answers: those that need an open campaign. */
type TableType = Exclude<MessageType, BookType | 'list_campaigns' | 'new_campaign' | 'open_campaign'>
const BOOK_TYPES: readonly string[] = ['books', 'browse', 'choose_books', 'check_books', 'import_books'] satisfies BookType[]
/** A browser message before its check: one JSON object. */
type JsonObject = { [key: string]: PyValue }
/** A player command of `act` or the answer of a proposal or judgment call, read with Python's `dict.get` semantics. */
type Command = Record<string, unknown>

type Snapshot = Extract<ServerMessage, { type: 'snapshot' }>
type Reply = (payload: ServerMessage) => void

/** The Referee methods that the server calls. */
export type ServedReferee = Referee

/** Thrown into the work of a campaign that another campaign replaced, as asyncio cancels a task. */
class Cancelled extends Error {}

/** The connections of the server, the campaign open on it, if any, and the Books screen. */
class Hub {
  readonly sockets = new Set<WebSocket>()
  private table: Table | null
  private readonly library: Library | null
  private readonly books: BookShelf | null
  private readonly home: string
  /** The step that runs for each busy importer: "check" or "import". */
  private readonly bookSteps = new Map<string, BookStep>()
  private readonly bookErrors = new Map<string, string>()

  constructor(engine: Engine | null, referee: ServedReferee | null, library: Library | null, books: BookShelf | null, home: string) {
    this.table = engine === null ? null : new Table(this, engine, referee)
    this.library = library
    this.books = books
    this.home = home
  }

  firstMessage(): ServerMessage {
    return this.table === null ? this.libraryMessage() : this.table.snapshotMessage()
  }

  /** The Main menu: the saved campaigns and the installed plugins. A server with no campaign folder sends `plugins: {}`. */
  libraryMessage(): ServerMessage {
    if (this.library === null) return { type: 'library', campaigns: [], plugins: {} as PluginsByKind }
    return { type: 'library', campaigns: this.library.campaigns(), plugins: this.library.installed() }
  }

  /** Answer `value`, a JSON object from `ws`. */
  async handle(ws: WebSocket, value: JsonObject): Promise<void> {
    const reply: Reply = (payload) => send(ws, payload)
    const message = incoming(value)
    if (message === null) return reply(error(`unknown message type ${pyRepr(value.type)}`))
    if (message.type === 'list_campaigns') return reply(this.libraryMessage())
    if (message.type === 'new_campaign') return this.switch(ws, message, null)
    if (message.type === 'open_campaign') return this.switch(ws, null, message.id ?? null)
    if (isBookMessage(message)) return this.bookMessage(ws, message)
    if (this.table === null) return reply(error(NO_CAMPAIGN))
    return this.table.handle(ws, message)
  }

  /** Create a campaign from `create`, or open the campaign `id`, and show it on every connection. */
  private async switch(ws: WebSocket, create: Incoming<'new_campaign'> | null, id: unknown): Promise<void> {
    if (this.library === null) return send(ws, error('This server has no campaign folder.'))
    let opened: [Engine, ServedReferee | null]
    try {
      if (create !== null) {
        id = this.library.create(pyStr(pyOr(create.name, '')), {
          ruleset: pyStr(pyOr(create.ruleset, '')),
          modules: pyList(pyOr(create.modules, [])),
          premise: pyStr(pyOr(create.premise, '')),
        })
      }
      opened = this.library.open(pyStr(id))
    } catch (caught) {
      if (!(caught instanceof HarnessError)) throw caught
      return send(ws, error(caught.message))
    }
    await this.close()
    this.table = new Table(this, ...opened)
    this.broadcast(this.table.snapshotMessage())
  }

  /** Answer a message of the Books screen. A check and an import run in the background, so no turn waits for them. */
  private async bookMessage(ws: WebSocket, message: Incoming<BookType>): Promise<void> {
    const books = this.books
    if (books === null) return send(ws, error('This server has no Books screen.'))
    try {
      if (message.type === 'books') return send(ws, await this.booksMessage(books))
      if (message.type === 'browse') return send(ws, await this.folder(books, pyStr(pyOr(message.path, ''))))
      const importer = pyStr(pyOr(message.importer, ''))
      this.refuseBusy(importer)
      if (message.type === 'choose_books') await books.choose(importer, Array.isArray(message.paths) ? (message.paths as PyValue[]) : [])
      await this.startBookStep(books, importer, message.type === 'import_books' ? 'import' : 'check')
    } catch (caught) {
      if (!(caught instanceof BookError)) throw caught
      send(ws, error(caught.message))
    }
  }

  private refuseBusy(importer: string): void {
    const step = this.bookSteps.get(importer)
    if (step !== undefined) throw new BookError(`The ${step} of ${importer} is busy. Wait for it to end.`)
  }

  private async booksMessage(books: BookShelf): Promise<ServerMessage> {
    const rows: BookRow[] = await books.rows()
    for (const row of rows) {
      const failed = this.bookErrors.get(row.id)
      if (failed !== undefined) row.error = failed
    }
    return { type: 'books', importers: rows as ProtocolBookRow[], busy: pyDict([...this.bookSteps]) }
  }

  /** The listing for the browse dialog: of `path`, else of the folder of the last pick, else of the home folder. */
  private async folder(books: BookShelf, path: string): Promise<ServerMessage> {
    const start = path || (await books.browseStart(this.home))
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), BROWSE_TIMEOUT)))
    try {
      const listing = await Promise.race([listFolder(start, this.home), timeout])
      if (listing === null) return { type: 'folder', path: start, error: `${start} took too long to read.` }
      return { type: 'folder', ...listing }
    } catch (caught) {
      if (!(caught instanceof BookError)) throw caught
      return { type: 'folder', path: start, error: caught.message }
    } finally {
      clearTimeout(timer)
    }
  }

  /** Mark `importer` busy, tell every connection, and run its check or import in the background. */
  private async startBookStep(books: BookShelf, importer: string, step: BookStep): Promise<void> {
    if (!books.ids().includes(importer)) throw new BookError(`no importer ${pyRepr(importer)}`)
    this.bookSteps.set(importer, step)
    this.bookErrors.delete(importer)
    this.broadcast(await this.booksMessage(books))
    this.bookStep(books, importer, step).catch(logError)
  }

  private async bookStep(books: BookShelf, importer: string, step: BookStep): Promise<void> {
    let last = -Infinity
    const progress = (done: number, total: number) => {
      const now = performance.now()
      if (done > 0 && done < total && now - last < PROGRESS_INTERVAL) return
      last = now
      this.broadcast({ type: 'book_progress', importer, step, done, total })
    }
    try {
      if (step === 'check') await books.check(importer, progress)
      else await books.runImport(importer, progress)
    } catch (caught) {
      this.bookErrors.set(importer, caught instanceof HarnessError ? caught.message : pythonError(caught))
    } finally {
      this.bookSteps.delete(importer)
    }
    this.broadcast(await this.booksMessage(books))
  }

  /** End the open campaign's Referee turns and its Referee. */
  async close(): Promise<void> {
    await this.table?.close()
  }

  broadcast(payload: ServerMessage): void {
    for (const socket of this.sockets) send(socket, payload)
  }
}

/** One open campaign: its engine, its Referee, and the Referee turns that run or wait. */
class Table {
  private readonly hub: Hub
  private readonly engine: Engine
  private readonly referee: ServedReferee | null
  private context: ContextReading | null = null
  /** The Referee turns that run or wait to run. From the first one on, the engine refuses player commands. */
  private queuedTurns = 0
  /** The end of the latest work that holds the turn lock. Work that takes the lock waits for it. */
  private turnLock: Promise<void> = Promise.resolve()
  private readonly running = new Set<Promise<void>>()
  /** Set when the latest turn called the Referee's end_session tool. */
  private endRequested = false
  private closed = false
  /** Settles when `close` starts, so every wait of this table's work ends with `Cancelled`. */
  private readonly cancelled: Promise<never>
  private cancel: () => void = () => {}

  constructor(hub: Hub, engine: Engine, referee: ServedReferee | null) {
    this.hub = hub
    this.engine = engine
    this.referee = referee
    this.cancelled = new Promise<never>((_resolve, reject) => (this.cancel = () => reject(new Cancelled())))
    this.cancelled.catch(() => {})
  }

  snapshot() {
    const engine = this.engine
    return {
      state: engine.playerState(),
      actions: engine.availableActions(),
      routes: engine.routes(),
      status: engine.statusLine(),
      creation: engine.creationForm(),
    }
  }

  snapshotMessage(): Snapshot {
    const engine = this.engine
    return {
      type: 'snapshot',
      ...this.snapshot(),
      settings: engine.settings(),
      fields: engine.fieldSpecs(),
      procedures: engine.procedureMenu(),
      context: this.context,
      campaign: this.campaignScreen(),
      referee_runs: engine.refereeRuns,
      referee_turn: this.queuedTurns > 0,
      preferences: new TablePreferences(engine.paths.preferences).read(),
      rules: engine.ruleCitations(),
      records: engine.recordPaths(),
    }
  }

  campaignScreen() {
    const state = this.engine.state()
    return campaignScreen(this.engine.paths, state.session, hasMap(state))
  }

  async handle(ws: WebSocket, message: Incoming<TableType>): Promise<void> {
    const kind = message.type
    const reply: Reply = (payload) => send(ws, payload)
    if (kind === RESUME_SESSION) return this.openTable(ws, true)
    if (kind === START_SESSION || kind === START_WITHOUT_RECAP) return this.openTable(ws, false, kind === START_SESSION)
    if (kind === OPENING_TURN) return this.retryOpening(ws)
    if (kind === 'act') return this.act(ws, truthy(message.command as PyValue) ? (message.command as Command) : {})
    if (kind === 'say') return this.say(ws, pyStr(pyOr(message.text, '')))
    if (kind === 'say_ooc') return this.sayOoc(ws, pyStr(pyOr(message.text, '')))
    if (kind === 'ask') return this.ask(ws, message.cards)
    if (kind === 'answer') {
      const command: Command = { type: 'answer_proposal', id: message.id ?? null, answer: message.answer ?? null }
      if (message.inputs !== undefined && message.inputs !== null) command.inputs = message.inputs
      return this.act(ws, command, 'The player answered a proposal.')
    }
    if (kind === 'answer_judgment') {
      return this.act(ws, { type: 'answer_judgment', id: message.id ?? null, answer: message.answer ?? null }, 'The player answered a judgment call.')
    }
    if (kind === 'set_setting') return this.setSetting(ws, message)
    if (kind === 'open_page') return this.openPage(ws, message)
    if (kind === 'set_preferences') {
      this.guard(ws, () => new TablePreferences(this.engine.paths.preferences).change(message))
      return
    }
    if (kind === 'compact' || kind === 'new_session' || kind === 'end_session' || kind === CLOSE_WITHOUT_WRITEUP) {
      if (this.referee === null) return reply(error(NO_REFEREE))
      if (kind === 'compact') return this.start(this.compact(ws))
      if (kind === 'end_session') return this.startTurn(() => this.endSession(reply))
      this.start(kind === 'new_session' ? this.newSession() : this.closeWithoutWriteup(reply))
      return
    }
    const unhandled: never = kind
    reply(error(`unknown message type ${pyRepr(unhandled)}`))
  }

  /**
   * Answer a campaign screen button with the chat history, if the button fits the current session. A resume keeps the
   * Referee's conversation. A start runs the owed write-ups, ends any conversation that a closed session left, so
   * play starts a new one, and adds the session card to the history. With `recap`, a recap turn follows from
   * session 2 on. A start of a campaign with the party on no map runs the opening turn; when session 1 is open already,
   * it keeps the conversation.
   */
  private async openTable(ws: WebSocket, resume: boolean, recap = false): Promise<void> {
    const engine = this.engine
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
    const referee = this.referee
    if (!resume && referee !== null && !(opening && isOpen(engine.paths, session))) {
      await this.locked(async () => {
        if (engine.owedWriteups().length) {
          this.beginTurn()
          await this.finishTurn(() => this.owedWriteups())
        }
        await this.until(referee.newSession())
      })
    }
    if (!resume) engine.sessionCard()
    send(ws, { type: 'history', entries: playerHistory(engine.paths) })
    for (const owed of resume ? [] : engine.owedWriteups()) {
      let text = `The write-up of session ${owed} did not run or failed, so it stays owed.`
      if (recap) text += ' The recap reads its raw log.'
      send(ws, { type: 'referee', event: { type: 'notice', text } })
    }
    if (recap && session > 1 && referee !== null) this.startTurn(() => this.recapTurn())
    if (opening && referee !== null) this.startTurn(() => this.openingTurn())
  }

  /** "Try again" after an opening turn that left the party on no map: run the opening turn again. */
  private retryOpening(ws: WebSocket): void {
    const state = this.engine.state()
    if (!unstarted(state.session, hasMap(state))) {
      return send(ws, error('The campaign has started: the party stands on a map.'))
    }
    if (this.referee === null) return send(ws, error(NO_REFEREE))
    this.startTurn(() => this.openingTurn())
  }

  /**
   * Run the opening turn, which is play: it gets the digest and goes into the raw log. If the party stands on no map
   * after it, every connection gets an error with "Try again", and the cursor stays before the turn's digest, so the
   * next digest shows it again with the maps that this turn made.
   */
  private openingTurn(): Promise<void> {
    const engine = this.engine
    return this.locked(async () => {
      const digest = engine.unseenDigest()
      const state = engine.state()
      const request = openingRequest(engine.makeProcedures(), maps(state), engine.timeUnits())
      const shown = openingRequest(engine.makeProcedures(), maps(engine.playerState(state) as unknown as State), engine.timeUnits())
      await this.streamTurn(request, 'play', digest, shown)
      if (hasMap(engine.state())) {
        engine.moveCursor()
        return
      }
      this.broadcast({ type: 'error', message: 'The opening turn ended before the Referee put the party on a map.', offer: TRY_AGAIN_OFFER })
    })
  }

  /**
   * Run each owed write-up, oldest first, before the session starts. Call with the turn lock held. The first one that
   * fails stays owed with every newer one, so the records never take an older session's facts after a newer session's.
   */
  private async owedWriteups(): Promise<void> {
    const engine = this.engine
    for (const owed of engine.owedWriteups()) {
      if (!(await this.writeUp(owed)) || sessionNote(engine.paths, owed) === null) return
      engine.settleWriteup(owed)
    }
  }

  /**
   * Run the write-up turn of `session`, and once more when it ends with no error and no session note. Call with the turn
   * lock held. Returns false if the last turn ended with an error.
   */
  private async writeUp(session: number): Promise<boolean> {
    const paths = this.engine.paths
    const request = endSessionRequest(paths, session, this.engine.state())
    const ok = await this.streamTurn(request, 'write-up')
    if (!ok || sessionNote(paths, session) !== null) return ok
    return this.streamTurn(`${request}\n${NO_NOTE_WRITTEN}`, 'write-up')
  }

  /**
   * Run the recap. It stays out of the raw log and the chat history, and it takes no digest, so the first turn of play
   * gets the events that the Referee did not see.
   */
  private recapTurn(): Promise<void> {
    return this.locked(async () => {
      await this.streamTurn(recapRequest(this.engine.paths, this.engine.state(), this.engine.owedWriteups()), 'recap')
    })
  }

  /**
   * Run `command` as the player and send its events to every connection. A command whose events hold a wake also
   * starts a Referee turn, whose input lists the events after `lead`.
   */
  private act(ws: WebSocket, command: Command, lead = 'The player clicked an action.'): void {
    const engine = this.engine
    let events: Event[] = []
    if (!this.guard(ws, () => (events = engine.act(command, PLAYER)))) return
    if (this.referee === null || !hasWake(events)) return this.broadcastEvents(events)
    // The turn input lists this command's events, so the digest leaves them out.
    const digest = engine.unseenDigest(true)
    this.queueTurn()
    this.broadcastEvents(events)
    const told = toldEvents(events)
    const shown = narrationRequest(lead, playerEvents(told).map(eventLine))
    const input = narrationRequest(lead, refereeEvents(told, engine.state()).map(refereeLine))
    this.startTurn(() => this.runTurn(input, 'play', digest, shown), true)
  }

  private say(ws: WebSocket, text: string): void {
    if (this.referee === null) return send(ws, error(NO_REFEREE))
    this.engine.logChat('Player', text)
    this.queueTurn()
    this.broadcast({ type: 'player', text })
    this.startTurn(() => this.runTurn(text), true)
  }

  private sayOoc(ws: WebSocket, text: string): void {
    if (this.referee === null) return send(ws, error(NO_REFEREE))
    this.engine.logPlayerOoc(text)
    this.queueTurn()
    this.broadcast({ type: 'player', text, ooc: true })
    this.startTurn(() => this.runTurn(oocInput(text), 'out-of-character'), true)
  }

  /** Start a Referee turn on "Ask the Referee", about the mechanics cards of one chat entry when `cards` holds any. */
  private ask(ws: WebSocket, cards: unknown): void {
    if (this.referee === null) return send(ws, error(NO_REFEREE))
    if (cards === undefined || cards === null) return this.startTurn(() => this.runTurn(ASK_INPUT))
    if (!isCardList(cards)) return send(ws, error('Ask the Referee needs a list of mechanics cards.'))
    const question = `Ask the Referee about this card: ${cardTitle(cards[0]!)}`
    this.engine.logChat('Player', question)
    this.queueTurn()
    this.broadcast({ type: 'player', text: question })
    this.startTurn(() => this.runTurn(cardRequest(cards)), true)
  }

  /** Count one more queued Referee turn. From the first one on, the engine refuses player commands. */
  private queueTurn(): void {
    this.queuedTurns += 1
    this.engine.refereeTurnRunning = true
  }

  /**
   * Run `work`, a Referee turn, in the background. `queued` says the caller already called `queueTurn`.
   */
  private startTurn(work: () => Promise<void>, queued = false): void {
    this.beginTurn(queued)
    this.start(this.finishTurn(work))
  }

  /** Count a Referee turn that `finishTurn` ends, and tell every connection when it is the first. */
  private beginTurn(queued = false): void {
    if (!queued) this.queueTurn()
    if (this.queuedTurns === 1) this.broadcast({ type: 'turn', running: true })
  }

  private async finishTurn(work: () => Promise<void>): Promise<void> {
    try {
      await work()
    } finally {
      this.queuedTurns -= 1
      if (this.queuedTurns === 0) {
        this.engine.refereeTurnRunning = false
        this.broadcast({ type: 'turn', running: false, records: this.engine.recordPaths() })
      }
    }
  }

  /** Run `work` in the background. An error that it does not handle is logged, as asyncio logs a failed task. */
  private start(work: Promise<void>): void {
    const task = work
      .catch((caught: unknown) => {
        if (!(caught instanceof Cancelled)) console.error(caught)
      })
      .finally(() => this.running.delete(task))
    this.running.add(task)
  }

  /** Wait for `promise`, or throw `Cancelled` when `close` starts first. */
  private until<T>(promise: Promise<T>): Promise<T> {
    return Promise.race([promise, this.cancelled])
  }

  /** Run `work` once the work before it that holds the turn lock has ended. */
  private locked<T>(work: () => Promise<T>): Promise<T> {
    const run = this.until(this.turnLock).then(() => {
      if (this.closed) throw new Cancelled()
      return work()
    })
    this.turnLock = run.then(() => undefined, () => undefined)
    return run
  }

  /**
   * Run one Referee turn with the digest, then mark the digest and the events of its own tool calls as seen. With no
   * `digest`, it is taken when the turn starts, after any turn queued before it. After a turn that ends with an error the
   * cursor stays, so the next turn gets the digest again. A turn that called `end_session` runs End session after it, and
   * its errors go to every connection.
   */
  private runTurn(
    playerInput: string, kind: TurnKind = 'play', digest: Digest | null = null, shownInput: string | null = null,
  ): Promise<void> {
    const engine = this.engine
    return this.locked(async () => {
      if (await this.streamTurn(playerInput, kind, digest ?? engine.unseenDigest(), shownInput)) engine.moveCursor()
      if (this.endRequested) await this.endSessionLocked((payload) => this.broadcast(payload))
    })
  }

  /**
   * Run one Referee turn and send the context reading after it, with an offer to compact when the reading crosses the
   * budget. Call with the turn lock held. The End session write-up gets no `digest`, so unseen events wait for the next
   * session's first turn. The narration of a turn of play goes into the raw log: the text after its last tool call,
   * since text before a tool call is a status line. An out-of-character answer keeps all its text. The context drawer shows
   * `shownInput`, the player copy of `playerInput`. Returns false if the turn ended with an error.
   */
  private async streamTurn(playerInput: string, kind: TurnKind, digest: Digest | null = null, shownInput: string | null = null): Promise<boolean> {
    const referee = this.referee!
    let ok = true
    this.endRequested = false
    const ooc = kind === 'out-of-character'
    const narration: string[] = []
    try {
      const events = referee.turn(playerInput, digest?.referee ?? null, kind)[Symbol.asyncIterator]()
      for (;;) {
        const next = await this.until(events.next())
        if (next.done) break
        const event = next.value
        this.broadcast({ type: 'referee', event: playerRefereeEvent(event, ooc) })
        if (event.type === 'text') narration.push(event.text)
        else if (event.type === 'tool_start') {
          if (ooc) this.engine.logAnswer(narration.join(''))
          narration.length = 0
        }
        if (event.type === 'tool_result' && event.events.length) this.broadcastEvents(event.events)
        if (event.type === 'tool_result' && event.tool === END_SESSION_TOOL && event.ok) this.endRequested = true
        if (event.type === 'done' && event.error) ok = false
      }
      if (ooc) this.engine.logAnswer(narration.join(''))
      else if (kind === 'play') this.engine.logChat('Referee', narration.join(''))
      const shown = playerParts(referee.turnContext(), shownInput ?? playerInput, digest?.player ?? null, (state) => this.engine.playerState(state))
      const wasOver = this.context?.over
      const { over } = await this.sendContext(shown)
      if (over && !wasOver) this.notice("The Referee's context is over the budget.", COMPACT_OFFER)
    } catch (caught) {
      if (caught instanceof Cancelled) throw caught
      // Any adapter failure (a lost CLI, an auth error) must end the turn for the UI.
      this.broadcast({ type: 'referee', event: { type: 'done', error: errorText(caught) } })
      return false
    }
    return ok
  }

  /** Change one campaign setting and send the settings and the state to every connection, or an error to `ws` only. */
  private setSetting(ws: WebSocket, message: Incoming<'set_setting'>): void {
    const engine = this.engine
    const changed = this.guard(ws, () => {
      engine.changeSetting(pyStr(message.section ?? null), pyStr(message.key ?? null), message.value ?? null)
    })
    if (!changed) return
    this.broadcast({ type: 'settings', settings: engine.settings(), state: engine.playerState() })
    if (this.referee === null || message.section !== 'referee') return
    if (message.key === 'model' || message.key === 'effort') this.start(this.applyRefereeSetting(message.key, pyStr(message.value ?? null)))
    else if (message.key === 'budget' && this.context !== null) {
      this.context = this.reading(this.context.tokens, this.context.parts)
      this.broadcast(this.context)
    }
  }

  /** Send the context reading to every connection. With no `parts` (after a compact), the last turn's parts stay. */
  private async sendContext(parts: ContextReading['parts'] | null = null): Promise<ContextReading> {
    const tokens = await this.until(this.referee!.contextUsage())
    this.context = this.reading(tokens, parts ?? this.context?.parts ?? [])
    this.broadcast(this.context)
    return this.context
  }

  private reading(tokens: number | null, parts: ContextReading['parts']): ContextReading {
    const budget = this.engine.settings().referee.budget
    return { type: 'context', tokens, budget, over: tokens !== null && tokens > budget, parts }
  }

  /** Give the running Referee the new model or effort, after the turn that holds the lock. A failure goes to everyone. */
  private applyRefereeSetting(key: 'model' | 'effort', value: string): Promise<void> {
    const referee = this.referee!
    return this.locked(async () => {
      try {
        await this.until(key === 'model' ? referee.setModel(value) : referee.setEffort(value))
      } catch (caught) {
        if (caught instanceof Cancelled) throw caught
        this.broadcast(error(`The Referee could not change ${key}: ${errorText(caught)}`))
      }
    })
  }

  /** Run a manual compact after the turn that holds the lock, then send the new reading and a report. A failure goes to `ws`. */
  private compact(ws: WebSocket): Promise<void> {
    const referee = this.referee!
    return this.locked(async () => {
      try {
        const before = await this.until(referee.contextUsage())
        await this.until(referee.compact())
        const { tokens } = await this.sendContext()
        this.notice(compactReport(before, tokens))
      } catch (caught) {
        if (caught instanceof Cancelled) throw caught
        send(ws, error(`Compact failed: ${errorText(caught)}`))
      }
    })
  }

  private newSession(): Promise<void> {
    return this.locked(() => this.nextSession(null))
  }

  private closeWithoutWriteup(reply: Reply): Promise<void> {
    return this.locked(async () => {
      let events: Event[]
      try {
        events = this.engine.closeWithoutWriteup()
      } catch (caught) {
        if (!(caught instanceof HarnessError)) throw caught
        return reply(error(caught.message))
      }
      await this.nextSession(null, events)
    })
  }

  private endSession(reply: Reply): Promise<void> {
    return this.locked(() => this.endSessionLocked(reply))
  }

  /**
   * Run End session: the Referee writes the note, then the next session starts. Call with the turn lock held. `reply`
   * gets the errors.
   */
  private async endSessionLocked(reply: Reply): Promise<void> {
    const paths = this.engine.paths
    const session = this.engine.state().session
    if (!existsSync(paths.rawLog(session))) return reply(error(`Session ${session} has no play to write up yet.`))
    const events = this.engine.endPlay()
    if (events.length) this.broadcastEvents(events)
    if (!(await this.writeUp(session))) return reply({ type: 'error', message: 'End session failed; the session stays open.', offer: CLOSE_OFFER })
    const note = sessionNote(paths, session)
    if (note === null) {
      return reply({
        type: 'error',
        message: 'The Referee did not write the session note, so the session stays open. Try End session again.',
        offer: CLOSE_OFFER,
      })
    }
    await this.nextSession(note)
  }

  /**
   * Start the next session and a new Referee conversation. Call with the turn lock held. `events` are those of a
   * session the caller already ended; with null, this ends the current one.
   */
  private async nextSession(note: string | null, events: Event[] | null = null): Promise<void> {
    events ??= this.engine.newSession()
    if (events.length) this.broadcastEvents(events)
    await this.until(this.referee!.newSession())
    this.broadcast({
      type: 'session', session: this.engine.state().session, note, campaign: this.campaignScreen(), records: this.engine.recordPaths(),
    })
  }

  /**
   * End the Referee's turns, as asyncio cancels them, then the Referee. Each cancelled turn ends its count on this
   * campaign's engine before another campaign opens.
   */
  async close(): Promise<void> {
    this.closed = true
    this.cancel()
    await Promise.allSettled([...this.running])
    await this.referee?.close()
  }

  /** Send the asker the page of the markdown panel that `message` names, from one of `PAGE_SOURCES`. */
  private openPage(ws: WebSocket, message: Incoming<'open_page'>): void {
    let page: Page
    try {
      const source = pyGet(PAGE_SOURCES, pyStr(message.source))
      if (source === undefined) throw new PageNotFoundError(`no page source ${pyRepr(message.source)}`)
      page = source(this.engine, message)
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

  /** Show every connection a harness note in the chat, which neither the chat history nor the raw log keeps. */
  private notice(text: string, offer?: ChatOffer): void {
    this.broadcast({ type: 'referee', event: { type: 'notice', text, offer } })
  }

  private broadcast(payload: ServerMessage): void {
    this.hub.broadcast(payload)
  }
}

/**
 * A Referee event for the browser: a tool start loses its input, and a tool result its output and its hidden events.
 * A failed call that the guard did not deny shows a fixed line in place of its error, which can name a secret.
 * With `ooc`, text carries the mark of an out-of-character answer.
 */
function playerRefereeEvent(event: RefereeEvent, ooc: boolean): PlayerRefereeEvent {
  if (event.type === 'text' && ooc) return { ...event, ooc }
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

/** The chat line after a compact, from the token counts before and after it, which are null with no open conversation. */
function compactReport(before: number | null, after: number | null): string {
  if (before === null || after === null) return "Nothing to compact yet. The next turn opens the Referee's conversation."
  if (after < before) return `Compacted: ${kilo(before)} to ${kilo(after)} tokens.`
  return `The compact did not shrink the context (${kilo(after)} tokens).`
}

/** The turn input of a waking command: `lead`, then the line of each event. */
function narrationRequest(lead: string, lines: string[]): string {
  return `${lead} The engine reports:\n${lines.map((line) => `- ${line}`).join('\n')}\nNarrate the result.`
}

type AskedCard = Pick<MechanicsCard, 'outcome_label' | 'text'> & Partial<MechanicsCard>

/** True when `value` is a non-empty list of objects that each have the outcome label and text of a mechanics card. */
function isCardList(value: unknown): value is AskedCard[] {
  return Array.isArray(value) && value.length > 0 && value.every((card: unknown) => {
    const fields = card as Record<string, unknown> | null
    return fields !== null && typeof fields === 'object' && typeof fields.outcome_label === 'string' && typeof fields.text === 'string'
  })
}

/** The title that the chat shows on `card`: the outcome label, after who attacks whom on an attack card. */
function cardTitle(card: AskedCard): string {
  return card.attacker && card.defender ? `${card.attacker} attacks ${card.defender}: ${card.outcome_label}` : card.outcome_label
}

/** One line of the turn input for `card`: its title, its text, the dice, and the rule it cites. */
function cardLine(card: AskedCard): string {
  const parts = [`- ${cardTitle(card)}. ${refereeLine({ type: 'mechanics', ...card })}`]
  if (card.dice) {
    const total = card.total === null || card.total === undefined ? '' : ` = ${pyStr(card.total)}`
    parts.push(`Rolled ${card.dice} [${(Array.isArray(card.rolls) ? card.rolls : []).map(pyStr).join(', ')}]${total}.`)
  }
  if (card.cite?.book) parts.push(`Rule: ${card.cite.book}, ${pyStr(card.cite.section)}.`)
  return parts.join(' ')
}

/** The turn input of "Ask the Referee" on a chat entry: one line for each of its `cards`. */
function cardRequest(cards: AskedCard[]): string {
  return `The player clicked Ask the Referee on a mechanics card in the chat. The card reads:\n${cards.map(cardLine).join('\n')}\nAnswer the player about this card.`
}

const OS_ERRORS: Record<string, string> = {
  ENOENT: 'FileNotFoundError', EACCES: 'PermissionError', EPERM: 'PermissionError', EEXIST: 'FileExistsError',
  EISDIR: 'IsADirectoryError', ENOTDIR: 'NotADirectoryError',
}

/** `f"{type(exc).__name__}: {exc}"` of an importer bug, with a file error of Node named as Python's `OSError`. */
function pythonError(caught: unknown): string {
  const failed = caught as NodeJS.ErrnoException
  if (typeof failed?.code === 'string' && failed.syscall !== undefined) {
    return `${OS_ERRORS[failed.code] ?? 'OSError'}: ${pyOSErrorText(failed, failed.path ?? '')}`
  }
  return caught instanceof Error ? `${caught.name}: ${caught.message}` : `Exception: ${pyStr(caught)}`
}

/** `str(exc)` of an error that a Referee adapter raised. */
function errorText(caught: unknown): string {
  return caught instanceof Error ? caught.message : pyStr(caught)
}

function error(message: string): ServerMessage {
  return { type: 'error', message }
}

function send(ws: WebSocket, payload: ServerMessage): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(payload))
}

/** The text of one WebSocket message: `ws` gives a Buffer, an ArrayBuffer, or a list of Buffer fragments. */
function text(data: RawData): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString()
  return data instanceof ArrayBuffer ? Buffer.from(data).toString() : data.toString()
}

function isBookMessage(message: Incoming): message is Incoming<BookType> {
  return BOOK_TYPES.includes(message.type)
}

/**
 * The JSON object in `data`, or null for text that is not one JSON object. The Python server drops the connection
 * with no close frame then, so the caller does too, and the browser gets close code 1006.
 */
function parse(data: RawData): JsonObject | null {
  let value: PyValue
  try {
    value = loads(text(data))
  } catch {
    return null
  }
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : null
}

/**
 * Run `work`, a handler of `ws`. An error that the handler does not turn into an error message drops the connection
 * with no close frame, as the Python server does, and the server goes on. `Cancelled` ends the handler only.
 */
function dropOnError(ws: WebSocket, work: () => void | Promise<void>): Promise<void> {
  const drop = (error: unknown) => {
    // A handler that waited on a campaign that another campaign replaced ends there, and its connection stays.
    if (error instanceof Cancelled) return
    console.error(error)
    ws.terminate()
  }
  try {
    return Promise.resolve(work()).catch(drop)
  } catch (error) {
    drop(error)
    return Promise.resolve()
  }
}

/** Log an error that ends one request or connection, so that the server goes on. */
function logError(error: Error): void {
  console.error(error)
}

// uvicorn's defaults: `ws_ping_interval` and `ws_ping_timeout` of 20 s, and `ws_max_size` of 16 MiB.
const PING_MS = 20_000
const MAX_MESSAGE_BYTES = 16 * 1024 * 1024

export interface App {
  server: Server
  /** Listen on `host` and `port`, 0 for a free port, and resolve to the port. */
  listen: (port: number, host: string) => Promise<number>
  /** Drop every open connection, as uvicorn does on shutdown, then close the server. */
  stop: () => Promise<void>
}

/**
 * The harness server for `engine`, or for no campaign when it is null. `library` lets the browser create and open
 * campaigns. It serves the web app in `webDist` when that folder holds `index.html`, else a page that says to build it.
 * `books` is the Books screen, and `home` the folder its browse dialog opens when no pick names one. Each connection
 * gets a ping every `pingMs`, and a connection that answers no ping before the next one is dropped.
 */
export function createApp(
  engine: Engine | null, webDist: string | null = null, referee: ServedReferee | null = null, library: Library | null = null,
  books: BookShelf | null = null, home = '/', pingMs = PING_MS,
): App {
  const hub = new Hub(engine, referee, library, books, home)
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
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: MAX_MESSAGE_BYTES })
  // The WebSocketServer emits each error of `server` again, which `listen` rejects with or the handler of `server` logs.
  wss.on('error', () => undefined)
  wss.on('connection', (ws) => {
    hub.sockets.add(ws)
    // A protocol error such as a frame with no mask: ws has sent the close frame already.
    ws.on('error', logError)
    let answered = true
    ws.on('pong', () => (answered = true))
    const pings = setInterval(() => {
      if (!answered) {
        ws.terminate()
        return
      }
      answered = false
      ws.ping()
    }, pingMs)
    ws.on('close', () => {
      clearInterval(pings)
      hub.sockets.delete(ws)
    })
    // Each message waits for the one before it from the same connection, as the receive loop of `server.py` awaits it.
    let handled = dropOnError(ws, () => send(ws, hub.firstMessage()))
    ws.on('message', (data) => {
      const message = parse(data)
      if (message === null) ws.terminate()
      else handled = handled.then(() => dropOnError(ws, () => hub.handle(ws, message)))
    })
  })
  const listen = (port: number, host: string) =>
    new Promise<number>((resolve, reject) => {
      server.once('error', reject)
      server.listen(port, host, () => {
        server.off('error', reject)
        server.on('error', logError)
        resolve((server.address() as AddressInfo).port)
      })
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
