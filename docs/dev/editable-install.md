# Editable install during dev
```bash
uv tool install --editable '.[harness]' --reinstall
```
`src/solo_roll/` edits propagate without reinstall. After adding a new entry point, run with `--reinstall` to register it.
