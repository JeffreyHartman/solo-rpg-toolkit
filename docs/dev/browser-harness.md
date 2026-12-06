# Browser harness
`src/solo_roll/harness/` holds the engine, the plugin registry, the plugins and
the FastAPI server; `web/` holds the Svelte app. The server needs the `harness`
extra, so the package keeps zero runtime dependencies.
```bash
uv sync --extra dev --extra harness
solo-harness demo /tmp/demo && solo-harness serve /tmp/demo   # binds 0.0.0.0:8765
solo-harness                                # serve the saved campaigns folder
npm install && npm run build --workspace web    # the server serves web/dist
npm run dev --workspace web                     # or Vite on 0.0.0.0:5199, proxies /ws to :8765
```

`solo-harness demo DIR [--ruleset ose|fake]` makes a campaign with the hand-made demo maps (`fake` is the hidden test ruleset of `plugins/fake.py`). `solo-harness serve [DIR] [--campaigns DIR] [--referee sdk|none|scripted] [--script FILE] [--seed N] [--rules DIR] [--model M] [--effort E] [--port N] [--web-dist DIR]` serves one campaign, or a folder of campaigns that the browser lists and creates.

`solo-harness` with no subcommand runs `serve`. `serve` with no folder serves the campaigns folder saved in `$XDG_CONFIG_HOME/solo-rpg-toolkit/harness.json` (default `~/.config/...`, read by `userconfig.py`). With none saved, it asks for one in a terminal (default `~/solo-campaigns`), makes it and saves it; with no terminal, it exits with an error that names `--campaigns`. `serve --campaigns DIR` saves DIR as the new default, and a single campaign folder leaves the saved value alone. Tests point `XDG_CONFIG_HOME` at a temp folder (`tests/conftest.py`, `startHarness`, `startScriptedHarness`), so they never touch the real config.
