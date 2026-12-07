# @solo-rpg/server

The TypeScript port of the harness server (spec #149 https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/149, ADR 0010).
Node runs the `.ts` files with type stripping, so the package has no build step.
The Python harness stays the reference until ticket #164 removes it.

`bin/solo-harness` runs every command on this package: `serve`, `demo`, and the help of `-h` and `--help`.
`demo` makes the demo campaign with the maps of `src/demo.ts`. Its `settings.json` comes from the `campaignSettings` of the ruleset.
`serve` runs `--referee sdk` (the default), `--referee none`, and `--referee scripted --script FILE`, with the fixed `dice` and the Referee turns of the script.
With `--referee sdk`, `--model` and `--effort` change the campaign's Referee settings before the Referee starts.
`serve` opens a campaign folder, a folder of campaigns (`--campaigns`), or the campaigns folder saved in `$XDG_CONFIG_HOME/solo-rpg-toolkit/harness.json`.
With no folder saved, it asks for one in a terminal.
`serve --test-importers` shows the hidden fake importer on the Books screen, for the browser tests.
`bin/solo-ose-import` and `bin/solo-flextale-import` run the book importers of `src/ose-import/` and `src/flextale-import.ts`, with the same arguments and output as the Python commands.
`serve` reads the rules library from `--rules`, else from `$XDG_DATA_HOME/solo-rpg-toolkit/rules`, else from `~/.local/share/solo-rpg-toolkit/rules`.

## Run the checks

Run these commands from the repo root:

- All checks, Python and TypeScript: `scripts/check`.
- The type check and the unit tests of this package: `npm run check --workspace @solo-rpg/server`.
- One test file: `node --test packages/server/test/<name>.test.ts`.
- The rules of `eslint.config.js` (paths, process exit, and so on): `npm run lint`.
- The ported browser specs on this server: `npm run e2e:ported`. Extra arguments go to `playwright test`.
- The messages of this server against the Python server: `npm run compare --workspace @solo-rpg/server`.

## Dicts keep their key order

A Python dict keeps its keys in insertion order. A JavaScript object puts integer-like keys such as `"10"` and `"9"` first, in number order.
Map ids, area ids and token ids can be integer-like, so the port keeps each dict of JSON data in a `PyDict` of `src/python.ts`.

Follow these rules:

1. Read JSON with `loads`. Every object in the result is a `PyDict`.
2. Make a dict with `pyDict(entries)`. Type a dict keyed by ids as `PyDict<T>`, so the type check refuses a `{}` literal.
3. Copy with `pyCopy`. Set and delete keys on the dict itself.
4. Do not copy a dict with a spread, an object rest, `Object.assign({}, ...)`, `Object.fromEntries`, `JSON.parse` or `structuredClone`. ESLint refuses each of these in `src/` and `scripts/` (`test/lint.test.ts`). In `test/`, ESLint refuses a spread, an object rest and `Object.assign({}, ...)` of a `PyDict`, and each `structuredClone`. A test can use `JSON.parse` and `Object.fromEntries`, because `deepEqual` ignores the key order.

```ts
const state = loads(text) as State             // not JSON.parse(text)
const shown = pyDict<GameMap>()                 // not const shown: Record<string, GameMap> = {}
for (const [id, map] of Object.entries(state.maps)) shown[id] = pyCopy(map)   // not { ...state.maps }
```

Two limits stay:

- Zod gives a plain object as its output. Check a value with `safeParse(value).success`, and keep `value` (see `parse` in `src/server.ts`).
- The Agent SDK gives tool input as plain objects. A Referee tool call cannot keep the order of integer-like ids (#153, #157).

## The Agent SDK Referee

`src/referee/sdk.ts` runs the Referee on `@anthropic-ai/claude-agent-sdk`, and `src/referee/conversations.ts` saves its conversations in the campaign folder (ADR 0007).
`src/referee/mcp.ts` serves the engine tools to the SDK with the JSON Schema that the Python SDK sends, because the TypeScript SDK's `tool()` takes only Zod shapes.

- The tests use a fake client through the `clientFactory` seam of `AgentSdkReferee`. No test calls a model.
- The SDK option `env` replaces the environment of the CLI process. `AgentSdkReferee` takes the environment as a parameter, and `main` passes its own.
- After an upgrade of the SDK, run one live turn and check that `memoryFiles` in the context usage is still empty.

## Where things go

| What | Where |
| --- | --- |
| A command family | A module under `src/commands/` that exports a `CommandFamily`. Add it to `ENGINE_COMMANDS` in `src/engine.ts`. `ACTOR_COMMANDS` there says who may send each command. |
| What a plugin adds to the engine | A method of `Registry` in `src/registry.ts`, as `registry.py` has it. A command handler reads it from `CommandRun.registry`. |
| A shipped plugin | A factory in `builtinPlugins` of `src/plugins/index.ts`. |
| A WebSocket message | Its type in `packages/shared/src/protocol.ts`, with a line in the doc comment there. Handle it in `Hub.handle` of `src/server.ts`. |
| A dict keyed by ids | A `PyDict`. See "Dicts keep their key order" above. |
| A Python behavior that JavaScript does not copy | A helper in `src/python.ts`, tested in `test/python.test.ts` against values that Python computed. |
| A unit test | `test/<module>.test.ts`. Shared helpers are in `test/fixtures.ts`: `bareEngine` takes a function that registers a test ruleset, and `testPlugin` makes a plugin. |
| A server test | `test/server.test.ts`, or a test file for its feature. Use `serveApp` of `test/fixtures.ts`, which serves on a free port of 127.0.0.1 and stops at the end of the test. |
| Values that Python computed | A generator script in `test/data/` with the output JSON beside it. The script's docstring gives the command that writes the JSON. |
| A ported browser spec | Its file name in `ported-specs.json`. Add a spec only when all of its tests pass on this server. Do not remove one. |
| Steps to compare with Python | A JSON file in `scripts/compare/`, with `steps` and `plugins`. Run it with `npm run compare --workspace @solo-rpg/server -- <path>`. The doc comment of `scripts/compare-servers.ts` lists the other keys, such as `library`. |

## Port a Python test

1. Port each pytest test of the module to a `node --test` test in the same order.
2. Name the test as the pytest function, without `test_` and with spaces for the underscores.
3. For a parametrized test, add each case as a `[param]` suffix to the name.
4. If a test needs a part that is not ported yet, leave it out. Name the ticket that ports it in the doc comment of the test file.

## Compare with the Python server

`npm run compare` makes one demo campaign, gives each server its own copy, and sends the same steps to both.
It prints each reply that differs.
A difference is a defect of the port, except the seeded dice and the parts that a later ticket ports.
