# Coding standards

Rules that only a reviewer can judge. A program checks the other rules: run `scripts/check`.

- Write the failing test first. Run it and see it fail, write the minimum code, see it pass, then commit.
- Commit often. One commit holds one logical change.
- Keep functions small.
- Inject paths and dependencies. A helper takes each path and each collaborator as a parameter, so a test can pass a fake or a temp folder.
- A helper throws a typed error (`TableNotFoundError`, `DungeonError`, `CharacterError`).
- A test injects `ScriptedDice` with explicit values. A golden value against a seeded `RandomDice` tests the generator, not our code.
- A test makes its files in a temp folder (`mkdtempSync`) and passes each setting as a parameter, so it touches no real file or setting.
- A plugin writes only its own plugin data, `state.<plugin>`. It reads engine state and the plugin data of any plugin. To change the data of another plugin, it sends a plugin event that the owner declares and answers (ADR 0016). No code checks this rule.
