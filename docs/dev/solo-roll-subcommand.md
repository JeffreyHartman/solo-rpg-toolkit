# Adding a `solo-roll` subcommand
1. Add `_cmd_<name>(args)` handler in `src/solo_roll/cli.py`
2. Register parser in `main()` next to existing subcommands
3. Add tests in `tests/test_cli.py` using `subprocess.run(["solo-roll", ...])`
