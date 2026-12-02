"""`AgentSdkReferee`: the Referee on the Claude Agent SDK, signed in with the player's plan.

The options follow ADR 0002. The SDK version is pinned in the `harness` extra;
on every upgrade, check that `memoryFiles` in the context usage is still empty.
"""
import json
import uuid
import warnings
from collections import defaultdict, deque
from collections.abc import AsyncIterator, Callable, Mapping
from typing import Any

from claude_agent_sdk import (
    AssistantMessage,
    CanUseToolShadowedWarning,
    ClaudeAgentOptions,
    ClaudeSDKClient,
    HookMatcher,
    PermissionResultDeny,
    ResultMessage,
    StreamEvent,
    ToolResultBlock,
    ToolUseBlock,
    UserMessage,
    create_sdk_mcp_server,
    tool,
)

from ..campaign import CampaignPaths
from ..engine import Engine
from ..errors import HarnessError
from ..sessions import is_open
from ..settings import REFEREE_DEFAULTS
from . import events
from .base import ContextPart, context_part, prompt_parts, session_opening, turn_prompt
from .conversations import Conversations
from .guard import ENGINE_TOOL_PREFIX, FILE_TOOLS
from .tools import EngineTool, RefereeTools, ToolOutcome

__all__ = ["AgentSdkReferee", "ConversationMissingError", "RefereeConfigError", "system_prompt"]

DEFAULT_MODEL = REFEREE_DEFAULTS["model"]
DEFAULT_EFFORT = REFEREE_DEFAULTS["effort"]

ClientFactory = Callable[[ClaudeAgentOptions], Any]


class RefereeConfigError(HarnessError):
    """The Agent SDK session loaded something the Referee must not have."""


class ConversationMissingError(HarnessError):
    """A saved Referee conversation has no file to resume from."""


BASE_PROMPT = """You are the Referee of a solo tabletop RPG campaign. One player plays the party.

- Speak as a game master at the table, never as an agent describing its own work. Narrate in second person, in two to four short paragraphs, then stop and let the player act. Do not write "I searched" or "I checked your pack".
- When you must say something about the harness itself, such as a tool you lack or a rule the engine cannot run, call `mcp__engine__out_of_character_note`. The player sees it collapsed. Keep it out of narration.
- The engine owns all mechanical state and every die roll. Never invent a die result, a damage number, an HP change, or a position change. Change mechanical state only with the `mcp__engine__*` tools.
- Run the world as a human game master would. When the outcome is obvious, decide and act with no roll: a cornered goblin attacks, a shopkeeper sells a torch, a frightened NPC runs. When the outcome is uncertain, use a procedure if one fits, so the dice give the result weight. When the outcome is uncertain and no procedure fits, change the state with `mcp__engine__edit` (items, a lit torch or lantern, HP, conditions); for HP pass dice such as -1d6 and the engine rolls them. A missing procedure never stops play. This covers the world only: the player's own choices for their character stay with the player.
- Every edit needs a one-line reason; the player sees it on the mechanics card and can dispute it.
- When the ruleset guide says that monsters wait for you because no plugin runs them, call `mcp__engine__monster_action` for each one with its action and reason. The engine rolls any attack and damage.
- When the player's free text needs a roll, call `mcp__engine__propose` with a procedure, its inputs, and a one-line reason. The `mcp__engine__state` tool lists the procedures and their inputs. Pass a `target` input only when no data gives the target number; the engine refuses one that data gives. A Confirm proposal waits for the player, so call `mcp__engine__propose` first, with no narration before it, and end your turn after the call with no text. Narrate the result in the turn after the player answers.
- The player sees the mechanics cards. Do not restate what a mechanics card already shows, for example "the wandering check came up empty".
- Never tell the player a monster's hit points or any other number that the player's character cannot see. Describe the wound instead.
- When a decision is a judgment call (the rules leave it open, and the player may want to decide), call `mcp__engine__judgment_call` with a category from `mcp__engine__state`, the question, your suggested answer, and the reason. When the player owns the category, a card waits for the answer: end your turn. When the Referee owns it, the result holds the decision, which you then narrate.
- Make a new map with `mcp__engine__make_map` and put the party on it with `mcp__engine__place_party`. A staircase or an entrance between two maps is a link, a one-way way out of an area to an area of another map; give the return its own link, and the party takes a link with `mcp__engine__move`. Give maps variety: caves, towns, ships and wilds, with irregular shapes, terrain, features, and labeled connections such as "rope bridge", not rows of plain rooms. Areas that touch are open to each other. A wall between two areas needs a gap, with a door connection across it. Areas do not overlap, so a bridge cuts a river into two areas. An area with no connection, such as a chasm, never holds the party; it becomes known when an area that touches it becomes explored. When the world changes a map after you made it, call `mcp__engine__set_map`: a rumor makes an area known, a door slams or locks, a tunnel collapses and a link goes away, or a link with no target gets the map you made for it.
- When you add monsters or an NPC to the world yourself, place a token with `mcp__engine__token`, and move or remove it as the world changes. One monster token stands for one group, with a label such as "3 goblins". An NPC token's ref is the name of its record. An encounter procedure places its own monster tokens.
- When the player asks to stop for now, call `mcp__engine__end_session` and end your turn. The harness then asks you to write the session note.
- Each player message starts with a fresh <state> snapshot from the engine. Trust it over anything you remember.
- Before a tool call, write at most one short status line, or nothing. Write the narration after the last tool call.
- Your working directory is the campaign vault, an Obsidian folder of markdown records with YAML frontmatter and [[wikilinks]]. Read records to learn the story, and write records for new NPCs, places, threads, and clues.
- The engine writes `State.md` and everything in `Sessions/Raw/`. Read them, but never write or edit them.
- Keep secrets the player must not see yet (unfound traps, hidden plans) in the referee folder: {referee}
- You can reach only the vault and the referee folder. You have no shell and no web.
"""


LOGIN_EXPIRED = (
    "The Referee's Claude login expired. Run `claude` once in a terminal to renew it, then send your message again."
)

LOGIN_EXPIRED_MID_TURN = (
    "The Referee's Claude login expired partway through the turn. The engine kept what already happened. "
    "Run `claude` once in a terminal to renew the login, then continue."
)


RULES_PROMPT = """The rule index lists the rules that you can cite, by key. Read a rule with `mcp__engine__read_rule` before you rule on it. When narration rests on a rule, link it as [[rule:<key>]], for example [[rule:{example}]]; the player sees a link that opens the rule. Use only keys from this list:
{lines}"""


def rule_index_prompt(citations: Mapping[str, Mapping[str, Any]]) -> str:
    """The part of the system prompt that lists the key and the title of each rule in `citations`, or ""."""
    if not citations:
        return ""
    lines = []
    for key, cite in citations.items():
        pages = cite["pages"]
        where = "no page" if pages is None else f"{'pp.' if '-' in pages else 'p.'} {pages}"
        lines.append(f"- {key}: {cite['section']} ({cite['book']}, {where})")
    return RULES_PROMPT.format(example=next(iter(citations)), lines="\n".join(lines))


def system_prompt(
    guides: list[str], paths: CampaignPaths, citations: Mapping[str, Mapping[str, Any]] | None = None
) -> str:
    """The Referee's system prompt: the base rules, the rule index of `citations`, each plugin's Referee guide,
    then the vault's conventions note.

    The conventions note is read when the session starts, so the owner's edits apply from the next session.
    """
    conventions = paths.vault / "Conventions.md"
    notes = [conventions.read_text()] if conventions.is_file() else []
    index = rule_index_prompt(citations or {})
    return "\n\n".join([BASE_PROMPT.format(referee=paths.referee), *([index] if index else []), *guides, *notes])


class AgentSdkReferee:
    def __init__(
        self,
        engine: Engine,
        paths: CampaignPaths,
        model: str = DEFAULT_MODEL,
        effort: str = DEFAULT_EFFORT,
        client_factory: ClientFactory = ClaudeSDKClient,
    ):
        paths.vault.mkdir(parents=True, exist_ok=True)
        paths.referee.mkdir(parents=True, exist_ok=True)
        self._tools = RefereeTools(engine, paths)
        self._conversations = Conversations(paths)
        self._model = model
        self._effort = effort
        self._client_factory = client_factory
        self._client: Any = None
        self._denied: dict[str, str] = {}
        self._outcomes: dict[str, deque[ToolOutcome | HarnessError]] = defaultdict(deque)
        self._started: dict[str, str] = {}
        self._labels: dict[str, str] = {}
        self._fresh = True
        self._conversation = ""
        self._notice: str | None = None
        self._turn_context: list[ContextPart] = []
        self._system_prompt = ""

    def options(self, resume: str | None = None) -> ClaudeAgentOptions:
        """The SDK options of a conversation: it resumes the saved conversation `resume`, or starts a new one."""
        server = create_sdk_mcp_server("engine", tools=[self._mcp_tool(t) for t in self._tools.engine_tools.values()])
        paths = self._tools.paths
        return ClaudeAgentOptions(
            system_prompt=system_prompt(
                self._tools.engine.referee_guides(), paths, self._tools.engine.rule_citations()
            ),
            setting_sources=[],
            env={"CLAUDE_CODE_DISABLE_AUTO_MEMORY": "1", "DISABLE_AUTO_COMPACT": "1"},
            tools=list(FILE_TOOLS),
            allowed_tools=self._tools.engine_tool_names,
            mcp_servers={"engine": server},
            strict_mcp_config=True,
            cwd=str(paths.vault),
            add_dirs=[str(paths.referee)],
            permission_mode="acceptEdits",
            hooks={"PreToolUse": [HookMatcher(matcher=None, hooks=[self._pre_tool_use])]},
            can_use_tool=_deny_all,
            model=self._model,
            effort=self._effort,
            include_partial_messages=True,
            resume=resume,
            session_id=None if resume else str(uuid.uuid4()),
            session_store=self._conversations,
            session_store_flush="eager",
        )

    async def turn(self, player_input: str, digest: str | None = None) -> AsyncIterator[events.RefereeEvent]:
        """Run one turn; a turn that fails its login before any tool ran is sent once more on a new connection.

        On resume the SDK copies the login without its refresh token, so the copied access token expires
        after about an hour. A new connection copies the current login again. The CLI saves the prompt of the
        failed attempt to the conversation, so the retry first drops what that attempt saved.
        """
        opening = None
        resume = True
        for retry in (False, True):
            client = await self._connect(resume)
            if self._notice is not None:
                yield events.notice(self._notice)
                self._notice = None
            snapshot = self._tools.engine.state()
            fresh = self._fresh
            if fresh or opening is not None:
                opening = session_opening(self._tools.paths, snapshot["session"])
            self._fresh = False
            self._turn_context = prompt_parts(player_input, snapshot, opening, self._system_prompt, digest)
            conversation = self._conversation
            saved = self._conversations.length(conversation)
            await client.query(turn_prompt(player_input, snapshot, opening, digest))
            tool_ran = False
            login_failed = False
            async for message in client.receive_response():
                if isinstance(message, AssistantMessage) and message.error == "authentication_failed":
                    login_failed = True
                if login_failed and isinstance(message, ResultMessage):
                    continue
                for event in self._translate(message):
                    tool_ran = tool_ran or event["type"] == "tool_start"
                    yield event
            if not login_failed:
                return
            if tool_ran:
                yield events.done(error=LOGIN_EXPIRED_MID_TURN)
                return
            if retry:
                yield events.done(error=LOGIN_EXPIRED)
                return
            await self.close()
            self._conversations.rewind(conversation, saved)
            resume = not fresh

    async def close(self) -> None:
        if self._client is not None:
            await self._client.disconnect()
            self._client = None

    async def new_session(self) -> None:
        """End the conversation; the next turn connects a new one, which opens from the vault.

        The next session is not open yet, so the next connect does not resume.
        """
        await self.close()

    async def set_model(self, model: str) -> None:
        self._model = model
        if self._client is not None:
            await self._client.set_model(model)

    async def set_effort(self, effort: str) -> None:
        self._effort = effort
        if self._client is not None:
            await self._command(f"/effort {effort}")

    async def compact(self) -> None:
        if self._client is not None:
            await self._command("/compact")

    async def context_usage(self) -> int | None:
        """Tokens in the open conversation, or None before the first turn of a session."""
        if self._client is None:
            return None
        return (await self._client.get_context_usage()).get("totalTokens")

    def turn_context(self) -> list[ContextPart]:
        return list(self._turn_context)

    async def _command(self, slash_command: str) -> None:
        await self._client.query(slash_command)
        async for _ in self._client.receive_response():
            pass

    async def _connect(self, resume_saved: bool = True) -> Any:
        """Connect the conversation: the saved one if `resume_saved` and the current session is open, else a new one.

        A resume that fails leaves a notice for the turn and connects a new conversation.
        """
        if self._client is None:
            session = self._tools.engine.state()["session"]
            resumable = resume_saved and is_open(self._tools.paths, session)
            resume = self._conversations.of(session) if resumable else None
            if resume is not None:
                try:
                    self._client = await self._open(session, resume)
                except RefereeConfigError:
                    raise
                except Exception as exc:  # noqa: BLE001 - any failed resume falls back to a new conversation
                    self._notice = (
                        f"The Referee could not resume its conversation of session {session} ({exc}). "
                        "A new conversation starts, and the Referee reads the vault again."
                    )
            if self._client is None:
                self._client = await self._open(session, None)
        return self._client

    async def _open(self, session: int, resume: str | None) -> Any:
        if resume is not None and not self._conversations.has(resume):
            raise ConversationMissingError("its saved file is missing")
        options = self.options(resume)
        self._system_prompt = str(options.system_prompt)
        client = self._client_factory(options)
        with warnings.catch_warnings():
            # The engine tools skip can_use_tool on purpose; the PreToolUse hook gates every call.
            warnings.simplefilter("ignore", CanUseToolShadowedWarning)
            await client.connect()
        usage = await client.get_context_usage()
        loaded = usage.get("memoryFiles") or []
        if loaded:
            await client.disconnect()
            names = ", ".join(str(m.get("path", m)) if isinstance(m, dict) else str(m) for m in loaded)
            raise RefereeConfigError(f"the Referee session loaded memory files: {names}")
        if resume is None:
            self._conversations.begin(session, options.session_id)
        self._fresh = resume is None
        self._conversation = resume or str(options.session_id)
        return client

    def _translate(self, message: Any) -> list[events.RefereeEvent]:
        if isinstance(message, StreamEvent):
            if message.parent_tool_use_id is None:
                delta = message.event.get("delta", {})
                if message.event.get("type") == "content_block_delta" and delta.get("type") == "text_delta":
                    return [events.text(delta["text"])]
        elif isinstance(message, AssistantMessage) and message.parent_tool_use_id is None:
            started = []
            for block in message.content:
                if isinstance(block, ToolUseBlock):
                    self._started[block.id] = block.name
                    label = self._tools.label(block.name, block.input)
                    self._labels[block.id] = label
                    started.append(events.tool_start(block.id, block.name, block.input, label))
            return started
        elif isinstance(message, UserMessage) and isinstance(message.content, list):
            return [self._tool_result(b) for b in message.content if isinstance(b, ToolResultBlock)]
        elif isinstance(message, ResultMessage):
            error = (message.result or "the Referee turn failed") if message.is_error else None
            return [events.done(error=error)]
        return []

    def _tool_result(self, block: ToolResultBlock) -> events.RefereeEvent:
        tool_name = self._started.pop(block.tool_use_id, "")
        label = self._labels.pop(block.tool_use_id, tool_name)
        self._turn_context.append(context_part(label, _content_text(block.content)))
        reason = self._denied.pop(block.tool_use_id, None)
        if reason is not None:
            return events.tool_result(block.tool_use_id, tool_name, ok=False, denied=True, error=reason)
        if tool_name.startswith(ENGINE_TOOL_PREFIX) and self._outcomes[tool_name]:
            outcome = self._outcomes[tool_name].popleft()
            if isinstance(outcome, HarnessError):
                return events.tool_result(block.tool_use_id, tool_name, ok=False, error=str(outcome))
            return events.tool_result(
                block.tool_use_id, tool_name, ok=True, output=outcome.output, events=outcome.events
            )
        error = _content_text(block.content) if block.is_error else None
        return events.tool_result(block.tool_use_id, tool_name, ok=not block.is_error, error=error)

    def _mcp_tool(self, engine_tool: EngineTool):
        full_name = ENGINE_TOOL_PREFIX + engine_tool.name

        async def handler(args: dict[str, Any]) -> dict[str, Any]:
            try:
                outcome = self._tools.run_engine(full_name, args)
            except HarnessError as exc:
                # The tool result block does not carry this text back, so keep it for `_tool_result`.
                self._outcomes[full_name].append(exc)
                return {"content": [{"type": "text", "text": str(exc)}], "is_error": True}
            self._outcomes[full_name].append(outcome)
            return {"content": [{"type": "text", "text": json.dumps(outcome.output)}]}

        return tool(engine_tool.name, engine_tool.description, engine_tool.input_schema)(handler)

    async def _pre_tool_use(self, input_data: dict[str, Any], tool_use_id: str | None, context: Any) -> dict[str, Any]:
        reason = self._tools.guard.check(input_data["tool_name"], input_data.get("tool_input") or {})
        if reason is None:
            return {}
        if tool_use_id:
            self._denied[tool_use_id] = reason
        return {
            "hookSpecificOutput": {
                "hookEventName": "PreToolUse",
                "permissionDecision": "deny",
                "permissionDecisionReason": reason,
            }
        }


async def _deny_all(tool_name: str, tool_input: dict[str, Any], context: Any) -> PermissionResultDeny:
    return PermissionResultDeny(message=f"The harness allows no permission prompts ({tool_name}).")


def _content_text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return " ".join(str(part.get("text", "")) for part in content if isinstance(part, dict))
    return ""
