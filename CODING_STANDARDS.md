# Coding standards

Rules that only a reviewer can judge. A program checks the other rules: run `scripts/check`.

- Write the failing test first. Run it and see it fail, write the minimum code, see it pass, then commit.
- Commit often. One commit holds one logical change.
- Keep functions small.
- Inject dependencies. A helper takes what it needs as a parameter, so a test can pass a fake.
- A helper raises a typed exception (`CampaignError`, `FateChartError`, `TableNotFoundError`). Only an entry point turns it into an exit code.
- A test uses `tmp_path` and `monkeypatch`, so it touches no real file or setting outside a temp folder.
- A CLI prints JSON with 2-space indent: `json.dumps(payload, indent=2)`.
