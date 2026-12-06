# Solo RPG Toolkit

A browser virtual tabletop (VTT) for solo tabletop RPGs, with an AI Referee. The engine owns the map, the dice and the mechanical state. The Referee narrates through the Claude Agent SDK and changes state only through the engine. The first ruleset is Old-School Essentials (OSE) with FlexTale generators.

The `solo-roll` dice CLI, the `solo-campaign` bootstrap and the Claude Code skills for Ironsworn and Mythic GME are in their own repo, [JeffreyHartman/solo-roll](https://github.com/JeffreyHartman/solo-roll).

## Quickstart

You need [`uv`](https://docs.astral.sh/uv/), Node.js and a Claude plan for the Referee.

```bash
git clone https://github.com/JeffreyHartman/solo-rpg-toolkit.git
cd solo-rpg-toolkit
uv sync --extra dev --extra harness
cd web && npm install && npm run build && cd ..
uv run solo-harness
```

The first run asks for a campaigns folder (default `~/solo-campaigns`). The server binds `0.0.0.0:8765`. Open `http://<host>:8765` in a browser.

To try a hand-made demo map without a Referee:

```bash
uv run solo-harness demo /tmp/demo
uv run solo-harness serve /tmp/demo --referee none
```

## Your own books

Rule text is copyrighted, so the toolkit ships none. Import your own PDFs from the Books screen, or from a shell:

- `solo-ose-import PATH...` reads the Old-School Essentials booklets into the rules library.
- `solo-flextale-import PDF` reads the FlexTale QuickStart tables from the FlexTale Solo Adventuring Toolkit.

The rules library is `$XDG_DATA_HOME/solo-rpg-toolkit/rules/` (default `~/.local/share/solo-rpg-toolkit/rules/`).

## Development

Run `scripts/check` before you commit: it runs the linter, the Python tests and the type check of the web app. See [CLAUDE.md](CLAUDE.md) for the rules and the doc for each task, [CODING_STANDARDS.md](CODING_STANDARDS.md) for the conventions, and [docs/ROADMAP.md](docs/ROADMAP.md) for the phase plan.

## License

Toolkit code: license as you see fit.

The **Mythic GME 2e** tables (the fate chart, event focus, and the meaning tables in `data/`) are based on Mythic Game Master Emulator Second Edition by Tana Pigeon, published by Word Mill Games, and licensed for our use under the [Creative Commons Attribution-NonCommercial 4.0 International (CC BY-NC 4.0)](https://creativecommons.org/licenses/by-nc/4.0/) license. Find out more at [www.wordmillgames.com](https://www.wordmillgames.com). This toolkit is free, is not official, and is not published by Word Mill Games.
