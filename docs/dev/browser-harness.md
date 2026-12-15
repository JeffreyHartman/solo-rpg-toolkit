# Browser harness
`packages/server/` holds the engine, the plugin registry and the WebSocket
server, in TypeScript (`packages/server/README.md`). Each shipped plugin is a
folder under `plugins/`, with its server part in `server/` (ADR 0019).
`packages/shared/` holds the message types, and `web/` holds the Svelte app.
```bash
npm install && npm run build --workspace web    # the server serves web/dist
npx solo-harness demo /tmp/demo && npx solo-harness serve /tmp/demo   # binds 0.0.0.0, on the first free port from 8765 up
npx solo-harness                                # serve the saved campaigns folder
npm run dev --workspace web                     # or Vite on 0.0.0.0:5199, proxies /ws to HARNESS_URL (default http://127.0.0.1:8765)
```

`solo-harness demo DIR [--ruleset ose|fake]` makes a campaign with the hand-made demo maps (`fake` is the hidden test ruleset of `packages/server/src/plugins/fake.ts`). `solo-harness serve [DIR] [--campaigns DIR] [--referee sdk|none|scripted] [--script FILE] [--seed N] [--rules DIR] [--model M] [--effort E] [--port N] [--web-dist DIR]` serves one campaign, or a folder of campaigns that the browser lists and creates.

`solo-harness` with no subcommand runs `serve`. `serve` with no folder serves the campaigns folder saved in `$XDG_CONFIG_HOME/solo-rpg-toolkit/harness.json` (default `~/.config/...`, read by `userconfig.ts`). With none saved, it asks for one in a terminal (default `~/solo-campaigns`), makes it and saves it; with no terminal, it exits with an error that names `--campaigns`. `serve --campaigns DIR` saves DIR as the new default, and a single campaign folder leaves the saved value alone. Tests pass a temp folder as the config folder (`main` takes the environment as a parameter, and `startHarness` and `startScriptedHarness` set `XDG_CONFIG_HOME`), so they never touch the real config.
