# Solo RPG Toolkit

You are working in the **toolkit source**: the `solo-roll` CLI, the `solo-campaign` bootstrap, the harness, the skills and the JSON data tables behind them.
To play, a user runs `solo-campaign <name> <path>` and then `claude` in that campaign folder, which has its own `CLAUDE.md`.

## Rules

- Run `scripts/check` before you commit. Run one test with `uv run --extra dev --extra harness pytest -k <pattern>`.
- A change that touches only docs goes to `main` with no branch.
- Ask the developer in the terms of `GLOSSARY.md`. Define a new term before its first use.
- Load the `writing-for-agents` skill before you edit `CLAUDE.md`, a skill, or another agent doc.
- When you add a WebSocket message, update the docstring of `src/solo_roll/harness/server.py`, which lists every message in both directions.
- Review agents apply `CODING_STANDARDS.md`.

## Do not commit

`reference/` (copyrighted PDFs and extracted book text), `pdfs/`, `data/mythic2e.md`, and `.worktrees/` (the folder for worktrees, gitignored).

## Read before a task

- Adding a table: `docs/dev/adding-a-table.md`.
- Adding a table under `templates/ose/`: `docs/dev/adding-an-ose-table.md`.
- Changing the OSE campaign template: `docs/dev/ose-campaign-template.md`.
- Importing or fixing OSE rule text: `docs/dev/importing-ose-rule-text.md`.
- Adding a fate chart likelihood: `docs/dev/fate-chart-likelihood.md`.
- Adding a `solo-roll` subcommand: `docs/dev/solo-roll-subcommand.md`.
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
