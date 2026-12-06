# PROTOTYPE: a thin TypeScript slice of the harness (#136)

Do not merge this folder. It answers [Prototype: port a thin slice of the engine and server to TypeScript (#136)](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/136). The resolution comment on that issue holds the record.

The slice ports the engine core (`Engine.act` and the `move` command), the WebSocket server (`snapshot`, `history`, `events`, `error`), and a Referee on the TypeScript Agent SDK with one engine tool. It has no plugin registry, so the OSE and FlexTale parts of each message are empty.

## Run it

Use Node 24 or later. Node runs the `.ts` files with its built-in type stripping, so the slice has no build step.

```bash
npm install
npm run check                 # tsc, eslint, node --test
node src/cli.ts serve DIR     # serve a campaign made by `solo-harness demo DIR`
node src/referee-run.ts DIR "We take the stairs down."   # one live Referee turn on your Claude login
```

Run the unchanged browser spec against the slice. Build the web app first (`npm run build` in `web/`):

```bash
cd ../web
SOLO_HARNESS_BIN=$PWD/../prototype-ts-harness/bin/solo-harness npx playwright test e2e/links.spec.ts
```

`bin/solo-harness` runs `serve` on the slice and sends every other subcommand, such as `demo`, to the Python harness in `../.venv`.
