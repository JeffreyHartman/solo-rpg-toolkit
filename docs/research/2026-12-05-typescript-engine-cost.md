# TypeScript engine and server: cost and gain

Date: 2026-12-05

Ticket: [#133](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/133). The decision is on [#134](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/134). This note gives facts only. It makes no recommendation.

Question: what does a TypeScript engine and server cost, and what does it gain, compared with the Python engine and server on `main`?

Scope and method:

- The code is `main` at commit [`ddf9116`][main]. Every code link points at that commit.
- The TypeScript Agent SDK facts come from the type file `sdk.d.ts` of [`@anthropic-ai/claude-agent-sdk@0.3.330`][npm-330], read with `npm pack`, and from the [TypeScript reference][ts-ref]. The Python facts come from the source of [`claude-agent-sdk==0.2.189`][pypi-189] on PyPI.
- Line counts are non-blank lines, with comments and docstrings. The old CLI (`cli.py`, `campaign.py`, `charts.py`, `voices.py` and the skills) moves to its own repo in [#132](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/132). It is not part of the port.

## Findings in short

1. **The Referee.** The TypeScript SDK 0.3.330 (2026-11-20, the newest release at least two weeks old) has each of the six things ADR 0002 needs, and every other option `sdk.py` uses. Two differences change code: `tool()` takes a Zod shape, not a JSON Schema dict, and `env` replaces the whole subprocess environment, where Python merges it.
2. **The size.** About 11,900 Python lines to port: engine 5,000, shared modules 470, server 1,400, Referee 1,500, plugins 2,100, book imports 1,360. The tests to port are about 11,400 lines. The libraries with no direct equal are `xml.etree` and seeded `random`. Poppler is a set of programs, not a Python library, and Node runs them the same way.
3. **Shared message types.** The docstring and `protocol.ts` name the same 15 server messages and 24 browser messages. Four fields drift: `context.parts`, the `page` shapes, the Referee event fields, and `library.plugins` with no campaigns folder. No test ties the two together.
4. **Plugins.** A TypeScript engine makes plugins TypeScript or JavaScript, the language of Foundry packages. Foundry code itself still does not run in the harness. A browser-only engine meets three blocks: the Agent SDK starts a native process, the vault is a folder on disk, and the book import runs poppler programs.
5. **The same in either language.** The phase 3 seam decisions, the ADRs, the web app (4,663 lines), the Playwright tests (2,765 lines), the data files, the campaign folder format, and the Claude Code binary that runs the Referee.

## 1. The Referee on the TypeScript Agent SDK

### The version

The ticket asks for a version at least two weeks old. Two weeks before 2026-12-05 is 2026-11-21. The npm registry gives these dates:

| Package | Version | Published | Bundled Claude Code |
|---|---|---|---|
| `@anthropic-ai/claude-agent-sdk` (TypeScript) | 0.3.330 | 2026-11-20 | 2.1.330 (`manifest.json` in the package) |
| `@anthropic-ai/claude-agent-sdk` (TypeScript) | 0.3.337 | 2026-12-04 | newest today |
| `claude-agent-sdk` (Python), the pin in [`pyproject.toml`][pyproject] | 0.2.189 | 2026-11-25 | 2.1.332 (`_cli_version.py` in the package) |

The Python pin is 10 days old today, so it is also younger than two weeks.

Both SDKs run the same native Claude Code binary as a subprocess. The [Agent SDK overview][sdk-overview] calls the SDK "a library that runs the Claude Code binary". The TypeScript package gets the binary from eight per-platform optional packages, for example `@anthropic-ai/claude-agent-sdk-linux-x64`. The Python package ships per-platform wheels. The behaviour that ADR 0002 depends on (settings, memory, compaction) lives in that binary, not in the language wrapper.

### The six needs of ADR 0002

[ADR 0002][adr2] lists the needs. [`AgentSdkReferee.options`][sdk-options] sets them today.

| Need | Python today | TypeScript 0.3.330 | Supported |
|---|---|---|---|
| No user or project settings | `setting_sources=[]` | `settingSources: []`. The type doc says "Pass `[]` to disable filesystem settings (SDK isolation mode)". The [reference][ts-ref] adds that endpoint-managed policy still loads. | Yes |
| Auto-memory off | `env={"CLAUDE_CODE_DISABLE_AUTO_MEMORY": "1", ...}` | `env` option. The variable is read by the Claude Code binary ([env vars][env-vars]). | Yes |
| Auto-compact off | `env={..., "DISABLE_AUTO_COMPACT": "1"}` | Same `env` option. [Env vars][env-vars]: "Set to `1` to disable automatic compaction ... The manual `/compact` command remains available." | Yes |
| Custom system prompt | `system_prompt=<str>` | `systemPrompt: string`, or `{type: 'custom', prompt, snapshot?}`. The reference says the `custom` form needs 0.3.257 or later. | Yes |
| In-process engine tools | `create_sdk_mcp_server("engine", tools=[...])` with `tool(name, description, schema)` ([`_mcp_tool`][sdk-mcp]) | `createSdkMcpServer({name, tools})` with `tool(name, description, inputSchema, handler)`. "Creates an MCP server instance that runs in the same process as your application." | Yes, with Zod schemas |
| PreToolUse hook for the vault | `hooks={"PreToolUse": [HookMatcher(hooks=[...])]}` that returns `permissionDecision: "deny"` ([`_pre_tool_use`][sdk-hook]) | `hooks: {PreToolUse: [{hooks: [fn]}]}`. `PreToolUseHookSpecificOutput` has `permissionDecision` and `permissionDecisionReason`. | Yes |

Two of these change code in a port:

- **Tool schemas.** The TypeScript `tool()` types its `inputSchema` as `AnyZodRawShape`, a Zod 3 or Zod 4 shape. The reference: "Zod schema defining the tool's input parameters (supports both Zod 3 and Zod 4)." The Python `tool()` takes a dict of Python types, a JSON Schema dict or a class. The 15 engine tools in [`ENGINE_TOOLS`][engine-tools] use type dicts, for example `{"procedure": str, "inputs": dict, "reason": str}`. Each one gets a Zod shape. The package lists `zod ^4.0.0`, `@modelcontextprotocol/sdk ^1.29.0` and `@anthropic-ai/sdk >=0.93.0` as peer dependencies.
- **The environment.** The TypeScript type doc: "When set, this value REPLACES the subprocess environment entirely. It is not merged with `process.env`." The Python SDK merges `env` into `os.environ` (`subprocess_cli.py`, line 764 in 0.2.189). A TypeScript port passes `{...process.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', DISABLE_AUTO_COMPACT: '1'}`. Without `PATH` and `HOME`, the binary does not find the player's login.

### The other options and calls in `sdk.py`

`sdk.py` uses more than the six needs. Each one has a TypeScript equal in 0.3.330:

| Python | TypeScript 0.3.330 |
|---|---|
| `tools`, `allowed_tools`, `strict_mcp_config` | `tools`, `allowedTools`, `strictMcpConfig` |
| `cwd`, `add_dirs` | `cwd`, `additionalDirectories` |
| `permission_mode="acceptEdits"`, `can_use_tool` | `permissionMode: 'acceptEdits'`, `canUseTool` |
| `model`, `effort`, `include_partial_messages` | `model`, `effort`, `includePartialMessages` |
| `resume`, `session_id` | `resume`, `sessionId` |
| `session_store`, `session_store_flush="eager"` | `sessionStore`, `sessionStoreFlush`. Both are marked `@alpha`. |
| `ClaudeSDKClient.set_model` | `Query.setModel`, "only available in streaming input mode" |
| `ClaudeSDKClient.get_context_usage()`, read for `memoryFiles` ([line 293][sdk-memory]) | `Query.getContextUsage()`. The response type has `memoryFiles: {path, type, tokens}[]`. |
| `/effort` and `/compact` sent as a query | A slash command sent as a user message |

The shape of the client differs. The TypeScript SDK has no `ClaudeSDKClient` class. One `query({prompt, options})` call takes an `AsyncIterable<SDKUserMessage>` as the prompt and returns a `Query` that is an async generator of messages, with `setModel`, `getContextUsage` and `interrupt` on it. The turn loop of `AgentSdkReferee.turn` (connect, query, read until the result, reconnect after a login failure) maps onto that shape.

### A fact that holds in both languages

A hook matcher has a failure option in both SDKs: `on_failure` in Python, `onFailure` in TypeScript. The default is `"continue"`. The Python source says: "Unset or 'continue' counts a failure as no decision." With `"block"`, a hook that raises blocks the tool call. [`sdk.py` line 164][sdk-options] does not set it, so a guard that raises leaves the decision to the permission mode.

## 2. The size of the port

### Python source

| Part | Files | Lines |
|---|---|---|
| Engine: every `harness/*.py` but the server files below | 34 | 5,006 |
| Shared modules the engine imports: `rng`, `dice`, `tables`, `character`, `checks`, `dungeon`, `coins`, `__init__` | 8 | 470 |
| Server: `server.py`, `cli.py`, `preferences.py`, `userconfig.py`, `browse.py`, `books.py`, `library.py` | 7 | 1,408 |
| Referee: `harness/referee/` | 8 | 1,521 |
| Plugin OSE: `harness/plugins/ose/` | 7 | 1,094 |
| Plugin FlexTale: `harness/plugins/flextale/` | 9 | 868 |
| Plugin `fake` and `plugins/__init__.py` | 2 | 146 |
| OSE book import: `ose_import/` and `worktree.py` | 9 | 971 |
| FlexTale book import: `flextale_import.py`, `flextale_books.py` | 2 | 389 |
| **Total** | **86** | **11,873** |

The largest single files are [`server.py`][server] (782), [`engine.py`][engine] (760), `ose/combat.py` (559), `referee/tools.py` (558) and `registry.py` (494).

### Python tests

| Part | Lines |
|---|---|
| Engine: `test_harness_*` for maps, moves, doors, light, fields, proposals, rules, vault and the rest, plus `harness_fixtures.py` | 4,202 |
| Server: `test_harness_server*`, `_cli`, `_books`, `_browse`, `_library`, `_preferences`, `_campaign_screen`, `_packaging` | 2,463 |
| Referee: `test_harness_referee*`, `_conversations`, `_control` | 1,519 |
| Plugins: `test_harness_combat`, `_dungeon_turn`, `_flextale*`, `_stockers`, `_character`, `_creation`, `_ose_rules` | 1,494 |
| OSE book import: `test_ose_import`, `test_ose_books`, `ose_fakes.py` | 666 |
| FlexTale book import: `test_flextale_import`, `test_flextale_books`, `flextale_fakes.py` | 393 |
| Shared modules: `test_rng`, `test_dice`, `test_tables*`, `test_dungeon`, `test_coins`, `test_checks`, `conftest.py` | 659 |
| **Total to port** | **11,396** |
| Old CLI and skills, not ported | 2,112 |

The 64 `test_harness_*.py` files and `harness_fixtures.py` hold 9,678 of these lines. The server tests use FastAPI's `TestClient`. A TypeScript server gets new server tests against its own HTTP and WebSocket stack.

### Python libraries and programs

The core package has no runtime dependencies. The `harness` extra adds `fastapi`, `uvicorn[standard]` and `claude-agent-sdk` ([`pyproject.toml`][pyproject]).

| What | Where | TypeScript situation |
|---|---|---|
| `xml.etree.ElementTree` | [`ose_import/layout.py`][layout] parses the `pdftohtml -xml` output | No direct equal. The Node standard library has no XML parser ([Node API index][node-api]). A browser has `DOMParser`. A Node port adds an npm parser. |
| `random.Random(seed)` | [`rng.py`][rng], [`harness/cli.py` line 132][cli-seed] for `--seed` | No direct equal. `Math.random()` takes no seed: the initial seed "cannot be chosen or reset by the user" ([MDN][mdn-random]). A port writes or adds a seeded generator. The same seed then gives other dice than today. `ScriptedDice` tests keep their exact values. |
| `pdftohtml`, `pdfinfo` (poppler) | [`ose_import/cli.py` line 54][pdftohtml], `importer.py` line 27 | Not a Python library. These are programs called through `subprocess`. Node's [`child_process`][node-child] runs them the same way. |
| `pdftotext` (poppler) | [`flextale_import.py` line 330][pdftotext] | Same as above. |
| FastAPI, uvicorn | `server.py`, `cli.py` | A Node HTTP and WebSocket stack. The browser protocol is plain JSON over one WebSocket, so the wire does not change. |
| `asyncio.to_thread` | `server.py` lines 366 to 426 for the book check, the import and the browse dialog | Node runs the poppler calls asynchronously. The parse steps in `markdown.py` and `tables.py` run on the main thread unless they move to a worker thread. |
| `claude-agent-sdk` | `referee/sdk.py` | `@anthropic-ai/claude-agent-sdk`, see part 1. |

### Code that exists twice today

Some engine code already has a TypeScript copy in the web app:

- Shape geometry: [`mapgeometry.py`][geometry] `in_shape`, `point_segment_distance` and `inner_point`, and [`web/src/lib/maps.ts`][maps-ts] `inArea`, `segmentDistance` and `labelPoint`.
- List cell text: `cell_text` in `fields.py`, and `web/src/lib/cells.ts`, whose comment says it mirrors `cell_text`.
- The message types: see part 3.

## 3. Shared message types

Method: compare the docstring of [`server.py`][server] (lines 3 to 135), [`web/src/lib/protocol.ts`][protocol] and the code that builds each message.

The names match. Both list these 15 server messages: `snapshot`, `history`, `library`, `events`, `player`, `turn`, `referee`, `settings`, `context`, `session`, `page`, `books`, `book_progress`, `folder`, `error`. Both list these 24 browser messages: `act`, `say`, `ask`, `answer`, `answer_judgment`, `set_setting`, `set_preferences`, `open_page`, `compact`, `resume_session`, `start_session`, `start_without_recap`, `opening_turn`, `new_session`, `end_session`, `close_without_writeup`, `list_campaigns`, `new_campaign`, `open_campaign`, `books`, `browse`, `choose_books`, `check_books`, `import_books`. The top-level fields of every message match, with four exceptions:

| Message | Docstring | `protocol.ts` | Code |
|---|---|---|---|
| `context` | `{tokens, budget, over, parts?}`: `parts` optional | `parts: ContextPart[]`: required | [`_reading`][server-reading] always sends `parts`. The docstring is stale. |
| `page` | Names the three request sources `rule`, `record`, `search`. No reply shapes. | `RulePage`, `RecordPage`, and `RecordList` with `source: 'matches' \| 'search'` | A `record` request with several matches replies `source: "matches"` ([`records.py` line 57][records]). The docstring does not name it. |
| `referee` | `{event}`: "one `referee.events` event" | `tool_start` has no `input`. `tool_result` has `output?: unknown`. | [`_player_referee_event`][server-referee] drops `input` from `tool_start`, drops `output` from `tool_result`, and replaces some errors with a fixed line. The docstring does not say so, and `protocol.ts` types an `output` that never arrives. |
| `library` | `{campaigns, plugins}` | `plugins: Record<'ruleset' \| 'generator' \| 'module', string[]>` | With no campaigns folder, [`library_message`][server-library] sends `plugins: {}`, with none of the three keys. |

No test compares the two lists. `protocol.ts` line 1 says "Mirrors the messages in src/solo_roll/harness/server.py", and its nested types name the Python function they mirror, for example `Engine.field_specs` and `campaign_screen`. This note does not check each nested type field by field.

In a TypeScript server, the server code can import the types of `protocol.ts`, and the compiler then checks both ends against one copy. In a Python server, the two copies stay unless a generator or a test ties them.

## 4. Plugins and a browser-only engine

### What changes for a plugin author

Today a plugin is a Python class in the repo, listed in [`builtin_plugins`][plugins-init]. [ADR 0009][adr9] says that the web app draws the sheet from plugin data and that "No plugin ships web code". One of its reasons is that "the plugins are Python on the server".

With a TypeScript engine:

- A plugin author writes TypeScript or JavaScript, the language of Foundry packages. A Foundry module lists its ES modules in the `esmodules` field of `module.json`, and the browser loads them "when a game is loaded" ([Foundry module development][foundry-module]).
- Foundry code still does not run in the harness as it is. Foundry code calls Foundry's own globals, hooks and document classes ([Foundry core seams note][foundry-core]). The phase 3 map [#118](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/118) keeps Foundry integration out of scope: "Copy patterns, not code."
- Plugin discovery is a phase 6 choice in either language. Python has [entry points][py-entry-points], read with `importlib.metadata`. Node has no plugin registry in its standard library. It loads a module by path or package name with [`import()`][node-import]. Foundry reads one manifest per package folder.
- The same plugin code runs in Node and in a browser when it uses no Node API. ADR 0009 leaves "a plugin web component for one panel" open as a later option. With a TypeScript engine, that component is in the same language as the rest of the plugin.

### A browser-only engine with no server

Three parts block it.

**The Agent SDK.** The main entry starts the Claude Code binary as a child process. Its options include `executable` (`'bun' | 'deno' | 'node'`), `pathToClaudeCodeExecutable` and `spawnClaudeCodeProcess`. A web page cannot start a process. The package also exports `@anthropic-ai/claude-agent-sdk/browser` (in `package.json` `exports`, not on the reference page). Its `query()` connects over WebSocket or SSE to a Claude Code session that runs elsewhere, for example `…/v1/code/sessions/{id}/events/stream`. Its options have `hooks`, `canUseTool` and `mcpServers`, and no `settingSources`, `systemPrompt`, `env` or `cwd`. This note did not test it. The Referee's file tools (`Read`, `Write`, `Edit`, `Glob`, `Grep`) run inside the Claude Code process on the local disk. ADR 0002 signs the player in to Claude Code on their own machine. A call to the Claude API straight from the page needs an API key, which ADR 0002 turned down for its per-token cost.

**The vault and the rules library.** The vault is an Obsidian folder on disk, and the rules library is a folder under `$XDG_DATA_HOME`. A page reaches a real folder only through `showDirectoryPicker()`. MDN marks it experimental and limited to secure contexts ([MDN][mdn-picker]). The browser compatibility data (`@mdn/browser-compat-data` 8.1.12) lists Chrome 86 and Edge 86, and no Firefox or Safari version. A page served over plain HTTP on a LAN address is not a secure context ([MDN secure contexts][mdn-secure]). The owner opens the harness by LAN URL over SSH. The origin private file system is private to the page's origin ([MDN OPFS][mdn-opfs]), so Obsidian does not see files there.

**The books.** The OSE and FlexTale imports run the poppler programs `pdftohtml`, `pdfinfo` and `pdftotext`. A page cannot run them. [pdf.js][pdfjs] reads PDF text with positions in JavaScript. The OSE parser reads `pdftohtml -xml` output ([`layout.py`][layout]), so its input layer changes for pdf.js. This note did not compare the two outputs.

## 5. What stays the same in either language

- **The phase 3 seam decisions.** Item records with a carrier and a currency, engine time with plugin units, the event vocabulary and the one-responder rule, the provider setting, and the name rule. The map [#118](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/118) says: "The seam tickets do not wait: their decisions are the same in Python and in TypeScript." They decide state shapes and engine events, not code.
- **The ADRs.** ADRs 0001 to 0009 describe behaviour. ADR 0002 names the Python option `setting_sources=[]`, which is `settingSources: []` in TypeScript. ADR 0009 gives "the plugins are Python on the server" as one reason.
- **The web app.** `web/src` holds 4,663 lines of TypeScript and Svelte and 220 lines of CSS. It talks to the server only through the WebSocket messages of `protocol.ts` and the built files the server serves.
- **The Playwright tests.** `web/e2e` holds 2,765 lines in 25 specs. [`harness.ts`][e2e-harness] starts `solo-harness` as a child process (`SOLO_HARNESS_BIN`, else `.venv/bin/solo-harness`). The specs test through the browser, so they run against a server in either language that keeps the `demo` and `serve` command lines. Specs that rely on `--seed 7` see other dice with a new random generator (part 2).
- **The data files.** The OSE data under `templates/ose/data` (10 JSON files), the synthetic e2e data under `web/e2e/data` (17 files), the campaign folder (`campaign.json`, `engine/state.json`, `engine/chat.jsonl`, `preferences.json`, the markdown vault), the rules library markdown, `overrides.json` and `harness.json`. All are JSON or markdown.
- **The Referee's text and rules.** The system prompt in `sdk.py`, the 15 engine tool descriptions, and the path rules of `referee/guard.py` are strings and checks that carry over.
- **The Claude Code binary.** Both SDKs run it, so ADR 0002's check that `memoryFiles` stays empty, the hook failure default (part 1), and the terms apply the same way. The [Agent SDK overview][sdk-overview] says: "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK." That sentence covers both SDKs.
- **The poppler programs.** Both languages call them as child processes.

## Not verified

- The `@anthropic-ai/claude-agent-sdk/browser` entry: read from its type file only, not run.
- Whether pdf.js text positions give the OSE parser what `pdftohtml -xml` gives it.
- Each nested type of `protocol.ts` against its Python source, field by field.
- A run of the TypeScript SDK with `settingSources: []` and the two environment variables, to check that `memoryFiles` comes back empty. ADR 0002 records that `setting_sources=[]` alone loaded the project auto-memory file in the Python spike.

## Sources

- Code on `main` at `ddf9116`: https://github.com/JeffreyHartman/solo-rpg-toolkit/tree/ddf91162861631b5bb16c6540bf4e78956785a88
- TypeScript Agent SDK 0.3.330 on npm: https://www.npmjs.com/package/@anthropic-ai/claude-agent-sdk/v/0.3.330
- Python Agent SDK 0.2.189 on PyPI: https://pypi.org/project/claude-agent-sdk/0.2.189/
- Agent SDK overview: https://code.claude.com/docs/en/agent-sdk/overview
- TypeScript SDK reference: https://code.claude.com/docs/en/agent-sdk/typescript
- Python SDK reference: https://code.claude.com/docs/en/agent-sdk/python
- Agent SDK hooks: https://code.claude.com/docs/en/agent-sdk/hooks
- Claude Code environment variables: https://code.claude.com/docs/en/env-vars
- MDN browser compatibility data: https://www.npmjs.com/package/@mdn/browser-compat-data

[main]: https://github.com/JeffreyHartman/solo-rpg-toolkit/tree/ddf91162861631b5bb16c6540bf4e78956785a88
[npm-330]: https://www.npmjs.com/package/@anthropic-ai/claude-agent-sdk/v/0.3.330
[pypi-189]: https://pypi.org/project/claude-agent-sdk/0.2.189/
[ts-ref]: https://code.claude.com/docs/en/agent-sdk/typescript
[sdk-overview]: https://code.claude.com/docs/en/agent-sdk/overview
[env-vars]: https://code.claude.com/docs/en/env-vars
[adr2]: https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/ddf91162861631b5bb16c6540bf4e78956785a88/docs/adr/0002-referee-through-agent-sdk.md
[adr9]: https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/ddf91162861631b5bb16c6540bf4e78956785a88/docs/adr/0009-plugins-describe-the-character-sheet-as-data.md
[pyproject]: https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/ddf91162861631b5bb16c6540bf4e78956785a88/pyproject.toml#L17
[sdk-options]: https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/ddf91162861631b5bb16c6540bf4e78956785a88/src/solo_roll/harness/referee/sdk.py#L147-L174
[sdk-memory]: https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/ddf91162861631b5bb16c6540bf4e78956785a88/src/solo_roll/harness/referee/sdk.py#L293
[sdk-mcp]: https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/ddf91162861631b5bb16c6540bf4e78956785a88/src/solo_roll/harness/referee/sdk.py#L344
[sdk-hook]: https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/ddf91162861631b5bb16c6540bf4e78956785a88/src/solo_roll/harness/referee/sdk.py#L359
[engine-tools]: https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/ddf91162861631b5bb16c6540bf4e78956785a88/src/solo_roll/harness/referee/tools.py#L386
[server]: https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/ddf91162861631b5bb16c6540bf4e78956785a88/src/solo_roll/harness/server.py#L1-L141
[server-reading]: https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/ddf91162861631b5bb16c6540bf4e78956785a88/src/solo_roll/harness/server.py#L697-L700
[server-referee]: https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/ddf91162861631b5bb16c6540bf4e78956785a88/src/solo_roll/harness/server.py#L805-L816
[server-library]: https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/ddf91162861631b5bb16c6540bf4e78956785a88/src/solo_roll/harness/server.py#L269-L272
[engine]: https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/ddf91162861631b5bb16c6540bf4e78956785a88/src/solo_roll/harness/engine.py
[records]: https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/ddf91162861631b5bb16c6540bf4e78956785a88/src/solo_roll/harness/records.py#L57
[protocol]: https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/ddf91162861631b5bb16c6540bf4e78956785a88/web/src/lib/protocol.ts
[plugins-init]: https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/ddf91162861631b5bb16c6540bf4e78956785a88/src/solo_roll/harness/plugins/__init__.py
[layout]: https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/ddf91162861631b5bb16c6540bf4e78956785a88/src/solo_roll/ose_import/layout.py#L9
[rng]: https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/ddf91162861631b5bb16c6540bf4e78956785a88/src/solo_roll/rng.py
[cli-seed]: https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/ddf91162861631b5bb16c6540bf4e78956785a88/src/solo_roll/harness/cli.py#L132
[pdftohtml]: https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/ddf91162861631b5bb16c6540bf4e78956785a88/src/solo_roll/ose_import/cli.py#L54-L64
[pdftotext]: https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/ddf91162861631b5bb16c6540bf4e78956785a88/src/solo_roll/flextale_import.py#L330
[geometry]: https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/ddf91162861631b5bb16c6540bf4e78956785a88/src/solo_roll/harness/mapgeometry.py#L207-L231
[maps-ts]: https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/ddf91162861631b5bb16c6540bf4e78956785a88/web/src/lib/maps.ts#L67-L100
[e2e-harness]: https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/ddf91162861631b5bb16c6540bf4e78956785a88/web/e2e/harness.ts#L46-L49
[foundry-core]: https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/research/foundry-core-seams/docs/research/2026-12-04-foundry-core-seams.md
[foundry-module]: https://foundryvtt.com/article/module-development/
[py-entry-points]: https://packaging.python.org/en/latest/specifications/entry-points/
[node-import]: https://nodejs.org/api/esm.html#import-expressions
[node-api]: https://nodejs.org/api/
[node-child]: https://nodejs.org/api/child_process.html
[mdn-random]: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Math/random
[mdn-picker]: https://developer.mozilla.org/en-US/docs/Web/API/Window/showDirectoryPicker
[mdn-secure]: https://developer.mozilla.org/en-US/docs/Web/Security/Secure_Contexts
[mdn-opfs]: https://developer.mozilla.org/en-US/docs/Web/API/File_System_API/Origin_private_file_system
[pdfjs]: https://github.com/mozilla/pdf.js
