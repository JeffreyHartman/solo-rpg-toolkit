# @solo-rpg/server

The TypeScript port of the harness server (spec #149 https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/149, ADR 0010).
Node runs the `.ts` files with type stripping, so the package has no build step.
The Python harness stays the reference until ticket #164 removes it.

`bin/solo-harness` runs `serve` on this package and sends `demo`, `-h` and `--help` to the Python harness (`PYTHON_HARNESS_BIN`, default `.venv/bin/solo-harness`).
`serve` refuses `--campaigns`, `--script`, `--model`, `--effort`, `--test-importers` and a Referee other than `none`, and names the ticket that ports each one.
`serve` reads `--seed` and `--rules` and does not use them, because no dice and no rules library are ported yet. The browser specs give both flags.

## Run the checks

Run these commands from the repo root:

- All checks, Python and TypeScript: `scripts/check`.
- The type check and the unit tests of this package: `npm run check --workspace @solo-rpg/server`.
- One test file: `node --test packages/server/test/<name>.test.ts`.
- The rules of `eslint.config.js` (paths, process exit, and so on): `npm run lint`.
- The ported browser specs on this server: `npm run e2e:ported`. Extra arguments go to `playwright test`.
- The messages of this server against the Python server: `npm run compare --workspace @solo-rpg/server`.

## Where things go

| What | Where |
| --- | --- |
| A command family | A module under `src/commands/` that exports a `CommandFamily`. Add it to `ENGINE_COMMANDS` in `src/engine.ts`. `ACTOR_COMMANDS` there says who may send each command. |
| What a ruleset adds to a command | A field of `CommandRules` in `src/commands/command.ts`, until #152 ports the plugin registry. |
| A WebSocket message | Its type in `packages/shared/src/protocol.ts`, with a line in the doc comment there. Handle it in `Hub.handle` of `src/server.ts`. |
| A Python behavior that JavaScript does not copy | A helper in `src/python.ts`, tested in `test/python.test.ts` against values that Python computed. |
| A unit test | `test/<module>.test.ts`. Shared helpers are in `test/fixtures.ts`. |
| A server test | `test/server.test.ts`, or a test file for its feature. Use `serveApp` of `test/fixtures.ts`, which serves on a free port of 127.0.0.1 and stops at the end of the test. |
| Values that Python computed | A generator script in `test/data/` with the output JSON beside it. The script's docstring gives the command that writes the JSON. |
| A ported browser spec | Its file name in `ported-specs.json`. Add a spec only when all of its tests pass on this server. Do not remove one. |
| Steps to compare with Python | A JSON file in `scripts/compare/`, with `steps` and `plugins`. Run it with `npm run compare --workspace @solo-rpg/server -- <path>`. |

## Port a Python test

1. Port each pytest test of the module to a `node --test` test in the same order.
2. Name the test as the pytest function, without `test_` and with spaces for the underscores.
3. For a parametrized test, add each case as a `[param]` suffix to the name.
4. If a test needs a part that is not ported yet, leave it out. Name the ticket that ports it in the doc comment of the test file.

## Compare with the Python server

`npm run compare` makes one demo campaign, gives each server its own copy, and sends the same steps to both.
It prints each reply that differs.
A difference is a defect of the port, except the seeded dice and the parts that a later ticket ports.
