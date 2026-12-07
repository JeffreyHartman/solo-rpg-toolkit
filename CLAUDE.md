# Solo RPG Toolkit

This repo holds the browser harness: a virtual tabletop for solo play, with an AI Referee (see `GLOSSARY.md`).
The `solo-roll` CLI, `solo-campaign` and the Claude Code skills are in [JeffreyHartman/solo-roll](https://github.com/JeffreyHartman/solo-roll) (#132).

## Rules

- Run `scripts/check` before you commit. Run one test with `node --test --test-name-pattern '<pattern>' packages/server/test/<file>.test.ts`.
- A change that touches only docs goes to `main` with no branch.
- Ask the developer in the terms of `GLOSSARY.md`. Define a new term before its first use.
- Load the `writing-for-agents` skill before you edit `CLAUDE.md`, a skill, or another agent doc.
- When you add a WebSocket message, update the doc comment of `packages/shared/src/protocol.ts`, which lists every message in both directions.
- Review agents apply `CODING_STANDARDS.md`.
- `data/tables/`, `data/charts/` and `data/quicksets/` are also in the `solo-roll` repo, and `packages/server/src/rng.ts`, `dice.ts` and `tables.ts` port its `rng.py`, `dice.py` and `tables.py`. Neither repo depends on the other, and each copy changes on its own, so do not sync them.

## Do not commit

`reference/` (copyrighted PDFs and extracted book text), `pdfs/`, `data/mythic2e.md`, and `.worktrees/` (the folder for worktrees, gitignored).

## Read before a task

- Adding a table: `docs/dev/adding-a-table.md`.
- Adding a table under `templates/ose/`: `docs/dev/adding-an-ose-table.md`.
- Importing or fixing OSE rule text: `docs/dev/importing-ose-rule-text.md`.
- Installing the CLIs for development, or adding an entry point: `docs/dev/editable-install.md`.
- Running or serving the harness, or `solo-harness` flags: `docs/dev/browser-harness.md`.
- Adding a command or a Referee tool, or changing who may send one: `docs/dev/harness-commands.md`.
- Writing or running browser tests: `docs/dev/browser-tests.md`.
- Changing a theme or a table preference: `docs/dev/themes-and-preferences.md`.
- Touching rule text, the rules library or the markdown panel: `docs/dev/rules-library.md`.
- Touching the Books screen or a book importer: `docs/dev/books-screen.md`.
- After any change under `web/`: `docs/dev/looking-at-the-ui.md`.
- Opening a PR with a visible change: `docs/dev/pr-screenshots.md`.
- Working on an issue or its labels: `docs/agents/issue-tracker.md` and `docs/agents/triage-labels.md`.
- Naming a domain term or writing an ADR: `docs/agents/domain.md`.
