"""The harness server: one WebSocket for the open campaign, plus the built web app.

Messages from the server, each a JSON object with a `type`:
  snapshot  {state, actions, routes, status, settings, fields, creation, procedures, context, campaign, referee_turn,
             preferences, rules, records}
                                      sent on connect when a campaign is open, and to every
                                      connection when a campaign is opened; `fields` is the
                                      field specs (`Engine.field_specs`); `procedures` is the
                                      menu of the player (`Engine.procedure_menu`); `context` is
                                      the latest `context` message, or null; `campaign` is
                                      the campaign screen (`sessions.campaign_screen`), which
                                      the browser shows before the table; `referee_turn`
                                      is true while a Referee turn runs or waits to run;
                                      `preferences` is `TablePreferences.read()`; `rules` maps
                                      each key of the rule index to its citation; `records` is the
                                      vault path of each record the markdown panel may show
                                      (`Engine.record_paths`)
  history   {entries}                 sent only to the connection that sent resume_session or
                                      start_session: the chat history of every session
                                      (`history.player_history`)
  library   {campaigns, plugins}      sent on connect when no campaign is open, and in reply to
                                      list_campaigns; `plugins` maps each kind to installed names
  events    {events, state, actions, routes, status}
                                      sent to every connection after a command,
                                      including one a Referee tool ran; `routes` is what a
                                      drop of the party token on each area would run
                                      (`Engine.routes`), for the map to show during a drag;
                                      `status` is the ruleset's part of the status line
                                      (`Engine.status_line`)
  player    {text}                    sent to every connection: the player's free text
  turn      {running, records?}       sent to every connection when the first Referee turn is
                                      queued (true) and when the last queued one ends (false);
                                      while it runs, the engine refuses every direct action; the
                                      end carries `records`, as in the snapshot, since the
                                      Referee may have written records
  referee   {event}                   sent to every connection: one `referee.events` event; a
                                      `notice` event is a harness note, for example that the
                                      saved Referee conversation could not resume
  settings  {settings}                sent to every connection after a setting changes
  context   {tokens, budget, over, parts?}
                                      sent to every connection after each Referee turn
                                      and each compact: the context reading, the budget,
                                      whether the reading passed it (a warning only), and
                                      the player copy of what the Referee got that turn
                                      (`referee.base.player_parts`)
  session   {session, note, campaign, records}
                                      sent to every connection when the next session
                                      starts; `records` is as in the snapshot;
                                      `note` is the clean note End session wrote, or
                                      null; `campaign` is the campaign screen, which the browser
                                      shows next, since play starts there (ADR 0007)
  page      {page}                    sent only to the connection that sent open_page: what the
                                      markdown panel shows, for example `Engine.rule_page`;
                                      a rule page with no local text has `folder`, where the
                                      plugin's rule text goes in the rules library
  books     {importers, busy}         the Books screen (`BookShelf.rows`): sent in reply to books, and to every
                                      connection when a check or an import starts or ends; `busy`
                                      maps an importer id to the step that runs, "check" or "import";
                                      a row of a check or import that failed has `error`
  book_progress {importer, step, done, total}
                                      sent to every connection while a check or an import runs,
                                      at most every quarter second, plus its first and last count
  folder    {path, parent, folders, pdfs, truncated} | {path, error}
                                      sent only to the connection that sent browse: the names of
                                      the folders and PDFs in one folder of the server's disk
                                      (`browse.list_folder`), never file content
  error     {message, offer?}         sent only to the connection that caused it; an error of
                                      the End session flow that the Referee's end_session
                                      tool started goes to every connection; a failed write-up
                                      has `offer` {label, message}: "Close without write-up"; an
                                      opening turn that leaves the party on no map goes to every
                                      connection with the offer "Try again"

Pending judgment calls reach the browser in `state.judgments.pending`. Pending proposals reach it in `state.proposals.pending`; the events of
a proposal include a `proposal` event.

Messages from the browser:
  act       {command}                 run one engine command as the player; a Referee turn
                                      starts only when its events include a wake (ADR 0005)
  say       {text}                    free text for the Referee; the text and the Referee's
                                      narration go into the session's raw log
  ask       {}                        "Ask the Referee": start a Referee turn with no text
  answer    {id, answer, inputs?}     answer a proposal: confirm, change (with the
                                      changed inputs) or reject; the answer wakes the Referee
  answer_judgment {id, answer}        answer a judgment call card; an answer to a call the
                                      Referee raised wakes it
  set_setting {section, key, value}   change one campaign setting; a `referee` model or
                                      effort reaches the Referee before its next turn
  set_preferences {layout?, map_options?, map_snap?, theme?}
                                      save the table preferences of the open campaign in
                                      `preferences.json`; a key left out keeps its value. The
                                      server sends no reply, and the change is not engine state
  open_page {source, key}             ask for a page of the markdown panel; `source` is a key
                                      of `PAGE_SOURCES`: "rule" (a rule key), "record" (a wiki link
                                      target), or "search" (a part of a record title)
  compact     {}                      compact the Referee conversation now
  resume_session {}                   open the table on the open session; the reply is `history`;
                                      the Referee continues the session's saved conversation
  start_session {}                    open the table when no session is open; first each owed
                                      write-up runs, oldest first, until one fails; the reply is
                                      `history`, which ends with the "Session N starts" card, then a
                                      `referee` notice for each write-up still owed; the Referee starts
                                      a new conversation, and from session 2 on its recap turn runs;
                                      while the party stands on no map in session 1, the opening
                                      turn runs in its place, in the conversation of an open session
                                      1, and the start needs a character when the ruleset has a
                                      creation form
  start_without_recap {}              the same as start_session, with no recap turn
  opening_turn {}                     "Try again": run the opening turn again, while the party
                                      stands on no map in session 1
  new_session {}                      start the next session and a new Referee conversation
  end_session {}                      the Referee writes the clean session note and updates
                                      records, then the next session starts; with no note
                                      written, the session stays open and the sender gets an error;
                                      the Referee's end_session tool runs the same flow after its turn
  close_without_writeup {}            end the open session with no session note: the engine records
                                      that it owes a write-up, and the next session starts
  list_campaigns {}                   ask for the Main menu: the saved campaigns and the plugins
  new_campaign {name, ruleset, generators, module?, premise?}
                                      create a campaign and open it; `premise` goes into its campaign note
  open_campaign {id}                  open a saved campaign
  books {}                            ask for the Books screen; the reply is `books`
  browse {path?}                      list one folder for the browse dialog; with no path, the folder
                                      of the last pick, else the home folder; the reply is `folder`
  choose_books {importer, paths}      save the pick of an importer (absolute paths of folders or
                                      PDFs) in the user config, then check it in the background;
                                      a check never imports
  check_books {importer}              check the saved pick again
  import_books {importer}             import the books that the latest check found, in the background

The server runs every browser command with the actor `player`; no message can
change it. Referee turns run one at a time in the background. A `say` or `ask`
during a turn waits for the turn before it, while `act` and the answers are
refused until the last turn ends. Referee setting changes, compact, and the
session messages wait for the turn too.

Each Referee turn but a write-up starts with the digest
(`Engine.unseen_digest`) of the events after the Referee cursor. A turn that
ends without an error moves the cursor past the digest and the events of its
own tool calls; after an error the cursor stays, so the next turn gets the digest again.
"""
import asyncio
import time
from collections.abc import Awaitable, Callable
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles

from .books import BookShelf
from .browse import list_folder
from .digest import Digest
from .engine import Engine
from .history import player_history
from .errors import BookError, HarnessError, PageNotFoundError
from .preferences import TablePreferences
from .library import Library
from .mapstate import has_map, maps
from .referee.base import Referee, end_session_request, opening_request, player_parts, recap_request
from .playerview import player_events, player_state
from .referee.guard import ENGINE_TOOL_PREFIX
from .referee.tools import END_SESSION_TOOL
from .registry import PLAYER, has_wake
from .sessions import (
    CLOSE_WITHOUT_WRITEUP,
    OPENING_TURN,
    RESUME_SESSION,
    START_SESSION,
    START_WITHOUT_RECAP,
    campaign_screen,
    is_open,
    unstarted,
)
from .vault import session_note

__all__ = ["create_app"]

ASK_INPUT = (
    "The player clicked Ask the Referee, with no message. Narrate what the party perceives now, "
    "or answer what waits for you."
)

ENGINE_REFUSED = "The engine refused this call."
TOOL_FAILED = "The call failed."

CLOSE_OFFER = {"label": "Close without write-up", "message": CLOSE_WITHOUT_WRITEUP}
TRY_AGAIN_OFFER = {"label": "Try again", "message": OPENING_TURN}

BOOK_MESSAGES = ("books", "browse", "choose_books", "check_books", "import_books")
BROWSE_TIMEOUT = 10.0
"""Seconds that a folder listing may take, for example on a drive that stopped answering."""
PROGRESS_INTERVAL = 0.25

NO_BUILD_PAGE = """<!doctype html><meta charset="utf-8"><title>Harness</title>
<p>The web app is not built. Run <code>npm install && npm run build</code> in
<code>web/</code>, or run <code>npm run dev</code> there and open the Vite URL.</p>"""


PAGE_SOURCES: dict[str, Callable[[Engine, dict[str, Any]], dict[str, Any]]] = {
    "rule": lambda engine, message: engine.rule_page(str(message.get("key") or "")),
    "record": lambda engine, message: engine.record_page(str(message.get("key") or "")),
    "search": lambda engine, message: engine.record_search(str(message.get("key") or "")),
}
"""What the read-only markdown panel can show, by `open_page` source. A source takes a name or a key, never a
path, and raises `PageNotFoundError` for one it does not know. No source reads the Referee folder or the raw log.
A `record` key is a wiki link target, `Folder/Name` or a bare name, and `records.record_page` checks it."""


class _Hub:
    def __init__(
        self, engine: Engine | None, referee: Referee | None, library: Library | None = None,
        books: BookShelf | None = None, home: Path | None = None,
    ):
        self.engine = engine
        self.referee = referee
        self.library = library
        self.books = books
        self.home = home or Path("/")
        self._book_steps: dict[str, str] = {}
        """The step that runs for each busy importer: "check" or "import"."""
        self._book_errors: dict[str, str] = {}
        self.sockets: set[WebSocket] = set()
        self._turn_lock = asyncio.Lock()
        self._turns: set[asyncio.Task] = set()
        self._context: dict[str, Any] | None = None
        self._end_requested = False
        """Set when the latest turn called the Referee's end_session tool."""
        self._queued_turns = 0

    def snapshot(self) -> dict[str, Any]:
        assert self.engine is not None
        return {
            "state": player_state(self.engine.state()),
            "actions": self.engine.available_actions(),
            "routes": self.engine.routes(),
            "status": self.engine.status_line(),
        }

    def snapshot_message(self) -> dict[str, Any]:
        assert self.engine is not None
        return {
            "type": "snapshot",
            **self.snapshot(),
            "settings": self.engine.settings(),
            "fields": self.engine.field_specs(),
            "creation": self.engine.creation_form(),
            "procedures": self.engine.procedure_menu(),
            "context": self._context,
            "campaign": self.campaign_screen(),
            "referee_turn": self._queued_turns > 0,
            "preferences": TablePreferences(self.engine.paths.preferences).read(),
            "rules": self.engine.rule_citations(),
            "records": self.engine.record_paths(),
        }

    def campaign_screen(self) -> dict[str, Any]:
        assert self.engine is not None
        state = self.engine.state()
        return campaign_screen(self.engine.paths, state["session"], placed=has_map(state))

    def first_message(self) -> dict[str, Any]:
        if self.engine is None:
            return self.library_message()
        return self.snapshot_message()

    def library_message(self) -> dict[str, Any]:
        if self.library is None:
            return {"type": "library", "campaigns": [], "plugins": {}}
        return {"type": "library", "campaigns": self.library.campaigns(), "plugins": self.library.installed()}

    async def _switch(self, ws: WebSocket, create: dict[str, Any] | None, campaign_id: str | None) -> None:
        if self.library is None:
            await ws.send_json({"type": "error", "message": "This server has no campaign folder."})
            return
        try:
            if create is not None:
                campaign_id = self.library.create(
                    str(create.get("name") or ""),
                    ruleset=str(create.get("ruleset") or ""),
                    generators=list(create.get("generators") or []),
                    module=create.get("module") or None,
                    premise=str(create.get("premise") or ""),
                )
            engine, referee = self.library.open(str(campaign_id))
        except HarnessError as exc:
            await ws.send_json({"type": "error", "message": str(exc)})
            return
        await self.close()
        self.engine, self.referee, self._context = engine, referee, None
        await self._broadcast(self.snapshot_message())

    async def handle(self, ws: WebSocket, message: dict[str, Any]) -> None:
        kind = message.get("type")
        if kind == "list_campaigns":
            await ws.send_json(self.library_message())
        elif kind == "new_campaign":
            await self._switch(ws, message, None)
        elif kind == "open_campaign":
            await self._switch(ws, None, message.get("id"))
        elif kind in BOOK_MESSAGES:
            await self._books(ws, kind, message)
        elif self.engine is None and kind in (
            "act", "say", "ask", "answer", "answer_judgment", "set_setting", "set_preferences", "compact",
            "new_session", "end_session", CLOSE_WITHOUT_WRITEUP, RESUME_SESSION, START_SESSION, START_WITHOUT_RECAP,
            OPENING_TURN, "open_page",
        ):
            await ws.send_json({"type": "error", "message": "No campaign is open."})
        elif kind == RESUME_SESSION:
            await self._open_table(ws, resume=True)
        elif kind in (START_SESSION, START_WITHOUT_RECAP):
            await self._open_table(ws, resume=False, recap=kind == START_SESSION)
        elif kind == OPENING_TURN:
            await self._retry_opening(ws)
        elif kind == "act":
            await self._act(ws, message.get("command") or {})
        elif kind == "say":
            await self._say(ws, str(message.get("text") or ""))
        elif kind == "ask":
            await self._ask(ws)
        elif kind == "answer":
            command = {"type": "answer_proposal", "id": message.get("id"), "answer": message.get("answer")}
            if message.get("inputs") is not None:
                command["inputs"] = message["inputs"]
            await self._act(ws, command, lead="The player answered a proposal.")
        elif kind == "answer_judgment":
            command = {"type": "answer_judgment", "id": message.get("id"), "answer": message.get("answer")}
            await self._act(ws, command, lead="The player answered a judgment call.")
        elif kind == "set_setting":
            await self._set_setting(ws, message)
        elif kind == "open_page":
            await self._open_page(ws, message)
        elif kind == "set_preferences":
            try:
                TablePreferences(self.engine.paths.preferences).change(message)
            except HarnessError as exc:
                await ws.send_json({"type": "error", "message": str(exc)})
        elif kind in ("compact", "new_session", "end_session", CLOSE_WITHOUT_WRITEUP):
            if self.referee is None:
                await ws.send_json({"type": "error", "message": "No Referee is running for this campaign."})
                return
            if kind == "end_session":
                await self._start_turn(self._end_session(ws))
                return
            control = {"compact": self._compact, "new_session": self._new_session, CLOSE_WITHOUT_WRITEUP: self._close_without_writeup}
            self._start(control[kind](ws))
        else:
            await ws.send_json({"type": "error", "message": f"unknown message type {kind!r}"})

    async def _books(self, ws: WebSocket, kind: str, message: dict[str, Any]) -> None:
        """Answer a message of the Books screen. Disk work runs in a thread, so a slow drive never blocks a turn."""
        if self.books is None:
            await ws.send_json({"type": "error", "message": "This server has no Books screen."})
            return
        importer = str(message.get("importer") or "")
        try:
            if kind == "books":
                await ws.send_json(await self._books_message())
            elif kind == "browse":
                await ws.send_json(await self._folder(str(message.get("path") or "")))
            elif kind == "choose_books":
                self._refuse_busy(importer)
                paths = message.get("paths")
                await asyncio.to_thread(self.books.choose, importer, paths if isinstance(paths, list) else [])
                await self._start_book_step(importer, "check")
            elif kind == "check_books":
                self._refuse_busy(importer)
                await self._start_book_step(importer, "check")
            else:
                self._refuse_busy(importer)
                await self._start_book_step(importer, "import")
        except BookError as exc:
            await ws.send_json({"type": "error", "message": str(exc)})

    def _refuse_busy(self, importer: str) -> None:
        if importer in self._book_steps:
            raise BookError(f"The {self._book_steps[importer]} of {importer} is busy. Wait for it to end.")

    async def _books_message(self) -> dict[str, Any]:
        assert self.books is not None
        rows = await asyncio.to_thread(self.books.rows)
        for row in rows:
            if row["id"] in self._book_errors:
                row["error"] = self._book_errors[row["id"]]
        return {"type": "books", "importers": rows, "busy": dict(self._book_steps)}

    async def _folder(self, path: str) -> dict[str, Any]:
        assert self.books is not None
        start = path or self.books.browse_start(self.home)
        try:
            listing = await asyncio.wait_for(asyncio.to_thread(list_folder, start, self.home), BROWSE_TIMEOUT)
        except BookError as exc:
            return {"type": "folder", "path": start, "error": str(exc)}
        except TimeoutError:
            return {"type": "folder", "path": start, "error": f"{start} took too long to read."}
        return {"type": "folder", **listing}

    async def _start_book_step(self, importer: str, step: str) -> None:
        """Mark `importer` busy, tell every connection, and run its check or import in the background."""
        assert self.books is not None
        if importer not in self.books.ids():
            raise BookError(f"no importer {importer!r}")
        self._book_steps[importer] = step
        self._book_errors.pop(importer, None)
        await self._broadcast(await self._books_message())
        self._start(self._book_step(importer, step))

    async def _book_step(self, importer: str, step: str) -> None:
        assert self.books is not None
        loop = asyncio.get_running_loop()
        last = 0.0

        def progress(done: int, total: int) -> None:
            nonlocal last
            now = time.monotonic()
            if 0 < done < total and now - last < PROGRESS_INTERVAL:
                return
            last = now
            payload = {"type": "book_progress", "importer": importer, "step": step, "done": done, "total": total}
            asyncio.run_coroutine_threadsafe(self._broadcast(payload), loop)

        work = self.books.check if step == "check" else self.books.run_import
        try:
            await asyncio.to_thread(work, importer, progress)
        except HarnessError as exc:
            self._book_errors[importer] = str(exc)
        except Exception as exc:  # noqa: BLE001 - an importer bug must not leave the row busy
            self._book_errors[importer] = f"{type(exc).__name__}: {exc}"
        finally:
            self._book_steps.pop(importer, None)
        await self._broadcast(await self._books_message())

    async def _open_table(self, ws: WebSocket, resume: bool, recap: bool = False) -> None:
        """Answer a campaign screen button with the chat history, if the button fits the current session.

        A resume keeps the Referee's conversation, which reconnects the saved one after a restart.
        A start runs the owed write-ups, ends any conversation that a closed session or a write-up left,
        so play starts a new one, and adds the session card to the history. With `recap`, a recap turn
        follows from session 2 on. A start of a campaign with the party on no map runs the opening turn;
        when session 1 is open already, it keeps the conversation.
        """
        assert self.engine is not None
        state = self.engine.state()
        session = state["session"]
        opening = not resume and unstarted(session, has_map(state))
        if resume and not is_open(self.engine.paths, session):
            await ws.send_json({"type": "error", "message": f"Session {session} is not open, so there is nothing to resume."})
            return
        if not resume and not opening and is_open(self.engine.paths, session):
            await ws.send_json({"type": "error", "message": f"Session {session} is open. Use Resume session {session}."})
            return
        if opening and not state["party"]["members"] and self.engine.creation_form() is not None:
            await ws.send_json({"type": "error", "message": "Make a character before you start the campaign."})
            return
        if not resume and self.referee is not None and not (opening and is_open(self.engine.paths, session)):
            async with self._turn_lock:
                if self.engine.owed_writeups():
                    await self._begin_turn()
                    await self._finish_turn(self._owed_writeups(session))
                await self.referee.new_session()
        if not resume:
            self.engine.session_card()
        await ws.send_json({"type": "history", "entries": player_history(self.engine.paths)})
        for owed in self.engine.owed_writeups() if not resume else []:
            text = f"The write-up of session {owed} did not run or failed, so it stays owed."
            if recap:
                text += " The recap reads its raw log."
            await ws.send_json({"type": "referee", "event": {"type": "notice", "text": text}})
        if recap and session > 1 and self.referee is not None:
            await self._start_turn(self._recap_turn(session))
        if opening and self.referee is not None:
            await self._start_turn(self._opening_turn())

    async def _retry_opening(self, ws: WebSocket) -> None:
        """"Try again" after an opening turn that left the party on no map: run the opening turn again."""
        assert self.engine is not None
        state = self.engine.state()
        if not unstarted(state["session"], has_map(state)):
            await ws.send_json({"type": "error", "message": "The campaign has started: the party stands on a map."})
            return
        if self.referee is None:
            await ws.send_json({"type": "error", "message": "No Referee is running for this campaign."})
            return
        await self._start_turn(self._opening_turn())

    async def _opening_turn(self) -> None:
        """Run the opening turn, which is play: it gets the digest and goes into the raw log.

        If the party stands on no map after it, every connection gets an error with "Try again", and the
        cursor stays before the turn's digest, so the next digest shows it again with the maps that this turn made.
        """
        assert self.engine is not None
        async with self._turn_lock:
            digest = self.engine.unseen_digest()
            state = self.engine.state()
            request = opening_request(self.engine.make_procedures(), maps(state))
            shown = opening_request(self.engine.make_procedures(), maps(player_state(state)))
            await self._stream_turn(request, log=True, digest=digest, shown_input=shown)
            if has_map(self.engine.state()):
                self.engine.move_cursor()
                return
            await self._broadcast({
                "type": "error",
                "message": "The opening turn ended before the Referee put the party on a map.",
                "offer": TRY_AGAIN_OFFER,
            })

    async def _owed_writeups(self, session: int) -> None:
        """Run each owed write-up, oldest first, before `session` starts. Call with the turn lock held.

        The first one that fails stays owed with every newer one, so the records never take an older
        session's facts after a newer session's.
        """
        assert self.engine is not None and self.referee is not None
        paths = self.engine.paths
        for owed in self.engine.owed_writeups():
            await self.referee.new_session()
            ok = await self._stream_turn(end_session_request(paths, owed, current=session))
            self._end_requested = False
            if not ok or session_note(paths, owed) is None:
                return
            self.engine.settle_writeup(owed)

    async def _recap_turn(self, session: int) -> None:
        """Run the recap. It stays out of the raw log and the chat history, and it takes no digest,
        so the first turn of play gets the events that the Referee did not see."""
        async with self._turn_lock:
            await self._stream_turn(recap_request(self.engine.paths, session, self.engine.owed_writeups()))

    async def _act(self, ws: WebSocket, command: dict[str, Any], lead: str = "The player clicked an action.") -> None:
        assert self.engine is not None
        try:
            events = self.engine.act(command, actor=PLAYER)
        except HarnessError as exc:
            await ws.send_json({"type": "error", "message": str(exc)})
            return
        except Exception as exc:  # noqa: BLE001 - a plugin bug must not close the socket
            await ws.send_json({"type": "error", "message": f"{type(exc).__name__}: {exc}"})
            return
        if self.referee is None or not has_wake(events):
            await self._broadcast_events(events)
            return
        # The turn input lists this command's events, so the digest leaves them out.
        digest = self.engine.unseen_digest(skip_latest=True)
        self._queue_turn()
        await self._broadcast_events(events)
        shown = _narration_request(lead, player_events(events))
        await self._start_turn(
            self._run_turn(_narration_request(lead, events), digest, take_digest=False, shown_input=shown), queued=True
        )

    async def _open_page(self, ws: WebSocket, message: dict[str, Any]) -> None:
        """Send the asker the page of the markdown panel that `message` names, from one of `PAGE_SOURCES`."""
        assert self.engine is not None
        source = PAGE_SOURCES.get(str(message.get("source")))
        try:
            if source is None:
                raise PageNotFoundError(f"no page source {message.get('source')!r}")
            page = source(self.engine, message)
        except HarnessError as exc:
            await ws.send_json({"type": "error", "message": str(exc)})
            return
        await ws.send_json({"type": "page", "page": page})

    async def _set_setting(self, ws: WebSocket, message: dict[str, Any]) -> None:
        assert self.engine is not None
        try:
            self.engine.change_setting(str(message.get("section")), str(message.get("key")), message.get("value"))
        except HarnessError as exc:
            await ws.send_json({"type": "error", "message": str(exc)})
            return
        await self._broadcast({"type": "settings", "settings": self.engine.settings()})
        if self.referee is None or message.get("section") != "referee":
            return
        if message.get("key") in ("model", "effort"):
            self._start(self._apply_referee_setting(str(message["key"]), str(message.get("value"))))
        elif message.get("key") == "budget" and self._context is not None:
            self._context = self._reading(self._context["tokens"], self._context["parts"])
            await self._broadcast(self._context)

    async def _say(self, ws: WebSocket, text: str) -> None:
        if self.referee is None:
            await ws.send_json({"type": "error", "message": "No Referee is running for this campaign."})
            return
        assert self.engine is not None
        self.engine.log_chat("Player", text)
        self._queue_turn()
        await self._broadcast({"type": "player", "text": text})
        await self._start_turn(self._run_turn(text), queued=True)

    async def _ask(self, ws: WebSocket) -> None:
        if self.referee is None:
            await ws.send_json({"type": "error", "message": "No Referee is running for this campaign."})
            return
        await self._start_turn(self._run_turn(ASK_INPUT))

    def _queue_turn(self) -> None:
        """Count one more queued Referee turn. From the first one on, the engine refuses player commands."""
        assert self.engine is not None
        self._queued_turns += 1
        self.engine.referee_turn_running = True

    async def _start_turn(self, work: Awaitable[None], queued: bool = False) -> None:
        """Run `work`, a Referee turn, in the background. `queued` says the caller already called `_queue_turn`."""
        await self._begin_turn(queued)
        self._start(self._finish_turn(work))

    async def _begin_turn(self, queued: bool = False) -> None:
        """Count a Referee turn that `_finish_turn` ends, and tell every connection when it is the first."""
        if not queued:
            self._queue_turn()
        if self._queued_turns == 1:
            await self._broadcast({"type": "turn", "running": True})

    async def _finish_turn(self, work: Awaitable[None]) -> None:
        try:
            await work
        finally:
            self._queued_turns -= 1
            if self._queued_turns == 0 and self.engine is not None:
                self.engine.referee_turn_running = False
                await self._broadcast({"type": "turn", "running": False, "records": self.engine.record_paths()})

    def _start(self, work) -> None:
        task = asyncio.create_task(work)
        self._turns.add(task)
        task.add_done_callback(self._turns.discard)

    async def _run_turn(
        self, player_input: str, digest: Digest | None = None, take_digest: bool = True, shown_input: str | None = None
    ) -> None:
        """Run one Referee turn with the digest, then mark the digest and the events of its own tool calls as seen.

        With `take_digest`, the digest is taken when the turn starts, after any turn queued before it. After a
        turn that ends with an error the cursor stays, so the next turn gets the digest again.
        """
        assert self.engine is not None
        async with self._turn_lock:
            if take_digest:
                digest = self.engine.unseen_digest()
            if await self._stream_turn(player_input, log=True, digest=digest, shown_input=shown_input):
                self.engine.move_cursor()
            if self._end_requested:
                await self._end_session_locked(self._broadcast)

    async def _stream_turn(
        self, player_input: str, log: bool = False, digest: Digest | None = None, shown_input: str | None = None
    ) -> bool:
        """Run one Referee turn and send the context reading after it. Call with the turn lock held.

        The End session write-up gets no `digest`, so unseen events wait for the next session's first turn.
        The context drawer shows `shown_input`, the player copy of `player_input`, when the input names a secret.

        With `log`, the narration goes into the raw log: the text after the turn's last tool call,
        since text before a tool call is a status line. Returns False if the turn ended with an error.
        """
        assert self.referee is not None
        ok = True
        self._end_requested = False
        narration: list[str] = []
        try:
            async for event in self.referee.turn(player_input, digest.referee if digest else None):
                await self._broadcast({"type": "referee", "event": _player_referee_event(event)})
                if event["type"] == "text":
                    narration.append(event["text"])
                elif event["type"] == "tool_start":
                    narration.clear()
                if event["type"] == "tool_result" and event.get("events"):
                    await self._broadcast_events(event["events"])
                if event["type"] == "tool_result" and event["tool"] == END_SESSION_TOOL and event["ok"]:
                    self._end_requested = True
                if event["type"] == "done" and event.get("error"):
                    ok = False
            if log:
                self.engine.log_chat("Referee", "".join(narration))
            shown = player_parts(
                self.referee.turn_context(), player_input if shown_input is None else shown_input, digest.player if digest else None
            )
            await self._send_context(shown)
        # Any adapter failure (a lost CLI, an auth error) must end the turn for the UI.
        except Exception as exc:  # noqa: BLE001
            await self._broadcast({"type": "referee", "event": {"type": "done", "error": str(exc)}})
            return False
        return ok

    async def _send_context(self, parts: list[dict[str, Any]] | None = None) -> None:
        """Send the context reading. With no `parts` (after a compact), the last turn's parts stay."""
        assert self.referee is not None
        tokens = await self.referee.context_usage()
        if parts is None:
            parts = self._context["parts"] if self._context else []
        self._context = self._reading(tokens, parts)
        await self._broadcast(self._context)

    def _reading(self, tokens: int | None, parts: list[dict[str, Any]]) -> dict[str, Any]:
        budget = self.engine.settings()["referee"]["budget"]
        over = tokens is not None and tokens > budget
        return {"type": "context", "tokens": tokens, "budget": budget, "over": over, "parts": parts}

    async def _apply_referee_setting(self, key: str, value: str) -> None:
        assert self.referee is not None
        async with self._turn_lock:
            try:
                await (self.referee.set_model(value) if key == "model" else self.referee.set_effort(value))
            except Exception as exc:  # noqa: BLE001
                await self._broadcast({"type": "error", "message": f"The Referee could not change {key}: {exc}"})

    async def _compact(self, ws: WebSocket) -> None:
        assert self.referee is not None
        async with self._turn_lock:
            try:
                await self.referee.compact()
                await self._send_context()
            except Exception as exc:  # noqa: BLE001
                await _send(ws, {"type": "error", "message": f"Compact failed: {exc}"})

    async def _new_session(self, ws: WebSocket) -> None:
        async with self._turn_lock:
            await self._next_session(note=None)

    async def _close_without_writeup(self, ws: WebSocket) -> None:
        async with self._turn_lock:
            try:
                events = self.engine.close_without_writeup()
            except HarnessError as exc:
                await _send(ws, {"type": "error", "message": str(exc)})
                return
            await self._next_session(note=None, events=events)

    async def _end_session(self, ws: WebSocket) -> None:
        async with self._turn_lock:
            await self._end_session_locked(lambda payload: _send(ws, payload))

    async def _end_session_locked(self, reply: Callable[[dict[str, Any]], Awaitable[None]]) -> None:
        """Run End session: the Referee writes the note, then the next session starts. Call with the turn lock held.

        `reply` gets the errors. An end_session tool call inside the write-up turn does not start another one.
        """
        paths = self.engine.paths
        session = self.engine.state()["session"]
        if not paths.raw_log(session).exists():
            await reply({"type": "error", "message": f"Session {session} has no play to write up yet."})
            return
        ok = await self._stream_turn(end_session_request(paths, session))
        self._end_requested = False
        if not ok:
            await reply({"type": "error", "message": "End session failed; the session stays open.", "offer": CLOSE_OFFER})
            return
        note = session_note(paths, session)
        if note is None:
            await reply({
                "type": "error",
                "message": "The Referee did not write the session note, so the session stays open. Try End session again.",
                "offer": CLOSE_OFFER,
            })
            return
        await self._next_session(note=note.relative_to(paths.vault).as_posix())

    async def _next_session(self, note: str | None, events: list[dict[str, Any]] | None = None) -> None:
        """Start the next session and a new Referee conversation. Call with the turn lock held.

        `events` are those of a session the caller already ended; with None, this ends the current one.
        """
        assert self.referee is not None
        if events is None:
            events = self.engine.new_session()
        if events:
            await self._broadcast_events(events)
        await self.referee.new_session()
        session = self.engine.state()["session"]
        await self._broadcast({
            "type": "session", "session": session, "note": note, "campaign": self.campaign_screen(),
            "records": self.engine.record_paths(),
        })

    async def _broadcast_events(self, events: list[dict[str, Any]]) -> None:
        await self._broadcast({"type": "events", "events": player_events(events), **self.snapshot()})

    async def _broadcast(self, payload: dict[str, Any]) -> None:
        for socket in list(self.sockets):
            try:
                await socket.send_json(payload)
            except (WebSocketDisconnect, RuntimeError):
                self.sockets.discard(socket)

    async def close(self) -> None:
        tasks = list(self._turns)
        for task in tasks:
            task.cancel()
        # Each cancelled turn ends its count on this campaign's engine before another campaign opens.
        await asyncio.gather(*tasks, return_exceptions=True)
        if self.referee is not None:
            await self.referee.close()


async def _send(ws: WebSocket, payload: dict[str, Any]) -> None:
    try:
        await ws.send_json(payload)
    except (WebSocketDisconnect, RuntimeError):
        pass


def _player_referee_event(event: dict[str, Any]) -> dict[str, Any]:
    """A Referee stream event for the browser: a tool start loses its input, and a tool result its output and
    its hidden events. A failed call that the guard did not deny shows a fixed line in place of its error,
    which can name a secret; the Referee still gets the error."""
    if event["type"] == "tool_start":
        return {k: v for k, v in event.items() if k != "input"}
    if event["type"] != "tool_result":
        return event
    shown = {**{k: v for k, v in event.items() if k != "output"}, "events": player_events(event.get("events", []))}
    if "error" in event and not event["denied"]:
        shown["error"] = ENGINE_REFUSED if event["tool"].startswith(ENGINE_TOOL_PREFIX) else TOOL_FAILED
    return shown


def _narration_request(lead: str, events: list[dict[str, Any]]) -> str:
    lines = "\n".join(f"- {e.get('text') or e['type']}" for e in events)
    return f"{lead} The engine reports:\n{lines}\nNarrate the result."


def create_app(
    engine: Engine | None,
    web_dist: Path | None = None,
    referee: Referee | None = None,
    library: Library | None = None,
    books: BookShelf | None = None,
    home: Path | None = None,
) -> FastAPI:
    """Serve `engine`, or no campaign yet when it is None. `library` lets the browser create and open campaigns.

    `books` is the Books screen, and `home` the folder its browse dialog opens when no pick names one.
    """
    hub = _Hub(engine, referee, library, books, home)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        yield
        await hub.close()

    app = FastAPI(title="solo-rpg-toolkit harness", lifespan=lifespan)

    @app.websocket("/ws")
    async def campaign_socket(ws: WebSocket) -> None:
        await ws.accept()
        hub.sockets.add(ws)
        try:
            await ws.send_json(hub.first_message())
            while True:
                await hub.handle(ws, await ws.receive_json())
        except WebSocketDisconnect:
            pass
        finally:
            hub.sockets.discard(ws)

    if web_dist is not None and (Path(web_dist) / "index.html").exists():
        app.mount("/", StaticFiles(directory=web_dist, html=True), name="web")
    else:
        @app.get("/", response_class=HTMLResponse)
        def no_build() -> str:
            return NO_BUILD_PAGE

    return app
