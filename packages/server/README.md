# @solo-rpg/server

The harness engine and server in TypeScript (spec #149 https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/149, ADR 0010).
Node runs the `.ts` files with type stripping, so the package has no build step.

`bin/solo-harness` runs `serve`, `demo`, and the help of `-h` and `--help`. `npm install` links the bins into `node_modules/.bin`, so `npx solo-harness` runs it from the repo.
`demo` makes the demo campaign with the maps of `src/demo.ts`. Its `settings.json` comes from the `campaignSettings` of the ruleset.
`serve` runs `--referee sdk` (the default), `--referee none`, and `--referee scripted --script FILE`, with the fixed `dice` and the Referee turns of the script.
With `--referee sdk`, `--model` and `--effort` change the campaign's Referee settings before the Referee starts.
`serve` opens a campaign folder, a folder of campaigns (`--campaigns`), or the campaigns folder saved in `$XDG_CONFIG_HOME/solo-rpg-toolkit/harness.json`.
With no folder saved, it asks for one in a terminal.
`serve --test-importers` shows the hidden fake importer on the Books screen, for the browser tests.
`bin/solo-ose-import` and `bin/solo-flextale-import` run the book importers of `src/ose-import/` and `src/flextale-import.ts`.
`serve` reads the rules library from `--rules`, else from `$XDG_DATA_HOME/solo-rpg-toolkit/rules`, else from `~/.local/share/solo-rpg-toolkit/rules`.

## Run the checks

Run these commands from the repo root:

- All checks: `scripts/check`.
- The type check and the unit tests of this package: `npm run check --workspace @solo-rpg/server`.
- One test file: `node --test packages/server/test/<name>.test.ts`.
- The rules of `eslint.config.js` (paths, process exit, and so on): `npm run lint`.
- The browser specs, which `scripts/check` leaves to a job of their own in CI: `npm run e2e --workspace web` (see `docs/dev/browser-tests.md`).

## Dicts keep their key order

A Python dict keeps its keys in insertion order. A JavaScript object puts integer-like keys such as `"10"` and `"9"` first, in number order.
Map ids, area ids and token ids can be integer-like, so the server keeps each dict of JSON data in a `PyDict` of `src/python.ts`.

Follow these rules:

1. Read JSON with `loads`. Every object in the result is a `PyDict`.
2. Make a dict with `pyDict(entries)`. Type a dict keyed by ids as `PyDict<T>`, so the type check refuses a `{}` literal.
3. Copy with `pyCopy`. Set and delete keys on the dict itself.
4. Do not copy a dict with a spread, an object rest, `Object.assign({}, ...)`, `Object.fromEntries`, `JSON.parse` or `structuredClone`. ESLint refuses each of these in `src/` (`test/lint.test.ts`). In `test/`, ESLint refuses a spread, an object rest and `Object.assign({}, ...)` of a `PyDict`, and each `structuredClone`. A test can use `JSON.parse` and `Object.fromEntries`, because `deepEqual` ignores the key order.

```ts
const state = loads(text) as State             // not JSON.parse(text)
const shown = pyDict<GameMap>()                 // not const shown: Record<string, GameMap> = {}
for (const [id, map] of Object.entries(state.maps)) shown[id] = pyCopy(map)   // not { ...state.maps }
```

Two limits stay:

- Zod gives a plain object as its output. Check a value with `safeParse(value).success`, and keep `value` (see `incoming` in `src/incoming.ts`).
- The Agent SDK gives tool input as plain objects. A Referee tool call cannot keep the order of integer-like ids (#153, #157).

## The Agent SDK Referee

`src/referee/sdk.ts` runs the Referee on `@anthropic-ai/claude-agent-sdk`, and `src/referee/conversations.ts` saves its conversations in the campaign folder (ADR 0007).
`src/referee/mcp.ts` serves the engine tools to the SDK with the JSON Schema of each tool, because the SDK's `tool()` takes only Zod shapes.

- The tests use a fake client through the `clientFactory` seam of `AgentSdkReferee`. No test calls a model.
- The SDK option `env` replaces the environment of the CLI process. `AgentSdkReferee` takes the environment as a parameter, and `main` passes its own.
- After an upgrade of the SDK, run one live turn and check that `memoryFiles` in the context usage is still empty.

## Where things go

| What | Where |
| --- | --- |
| A built-in command | A handler in a command family: a module under `src/commands/` that exports a `CommandFamily`. Every built-in command is in one. Add a new family to `ENGINE_COMMANDS` in `src/engine.ts`. `ACTOR_COMMANDS` there says who may send each command. A handler that runs the triggers of its events itself, as `drop` does, goes in `OWN_TRIGGERS` there. A command that runs a registered procedure calls `runProcedure` of `src/commands/procedures.ts`. |
| What a plugin adds to the engine | A method of `Registry` in `src/registry.ts`. A command handler reads it from `CommandRun.registry`. |
| A shipped plugin | A folder `plugins/<id>/` at the repo root, with its server part in `server/` (ADR 0019). It imports engine code by relative path, for example `../../../packages/server/src/registry.ts`. List its factory in `builtinPlugins` of `src/plugins/index.ts`. `plugins/tsconfig.json` type-checks every server part, and the lint rules of `src/` apply to it. |
| A WebSocket message | Its type in `packages/shared/src/protocol.ts`, with a line in the doc comment there. Handle it in `Hub.handle` of `src/server.ts`. |
| A dict keyed by ids | A `PyDict`. See "Dicts keep their key order" above. |
| A Python behavior that JavaScript does not copy | A helper in `src/python.ts`, tested in `test/python.test.ts` against values that Python computed. |
| A check that gives an unknown value a type | `src/narrow.ts`: `isDict`, `isOneOf`, and `dictAt` for the object at a key. Read a value of a file that a person can edit as unknown, and check it where you use it. |
| A question about a path on disk | `src/files.ts`: `isDir`, `isFile`, their async forms, and `within`. |
| The text of a caught value | `errorText` in `src/errors.ts`, beside the typed errors. |
| The command line of a program in `bin/` | `readCommandLine` in `src/command-line.ts`. It throws `CommandLineExit` for the help and for a wrong command line, and `usageError` makes one for a wrong value. |
| A unit test | `test/<module>.test.ts`. Shared helpers are in `test/fixtures.ts`: `bareEngine` takes a function that registers a test ruleset, and `testPlugin` makes a plugin. |
| A server test | `test/server.test.ts`, or a test file for its feature. Use `serveApp` of `test/fixtures.ts`, which serves on a free port of 127.0.0.1 and stops at the end of the test. |
| Saved values that a test checks against | A JSON file in `test/data/`. `python-values.json` and `books-values.json` are the output of the Python scripts beside them, and the docstring of each script gives the command that writes it. The other files have no script. |
