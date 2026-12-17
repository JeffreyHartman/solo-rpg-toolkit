# A plugin bundles rule text when its license allows it

A plugin can ship the rule text of its book in its own folder, `plugins/<id>/rules/`, when the book's license allows it. The engine then reads each `file` of that plugin's rule index from the folder, and never from the rules library. The Mythic plugin does this first: Word Mill Games licenses the text of Mythic Game Master Emulator Second Edition under CC BY-NC 4.0, so its fate chart, fate check, chaos factor, random event, adventure list and scene pages ship with the toolkit, and a Mythic citation opens with no Books screen import. We chose this because the toolkit is free, so the non-commercial license fits it, and an import step for text that may ship only adds work for the player. This amends ADR 0008, which keeps all book text out of the repo, because then every book had a closed license or OGL 1.0a.

## Considered options

- **The rules library for every book, as ADR 0008 says.** Dropped for Mythic, because the player would need a Books screen importer for text that the license lets the toolkit ship.
- **One bundled text folder for the toolkit, a `rules` folder beside the tables in `data/`.** Dropped, because ADR 0019 makes a plugin one folder, and `data/` is shared with the `solo-roll` repo.

## Consequences

- **The rule index.** `registry.addRules(specs, textDir)` takes the folder of the bundled text. A rule spec stays names and pages only, and its `file` is relative to `textDir`. A rule page never reads a file outside that folder, as with the rules library.
- **No local text.** A bundled rule never reads the rules library. If its file or heading is missing, the page shows "No local text. See the book." with no library folder, and a test fails, because every Mythic rule must open its bundled text.
- **Paths.** The entry point passes `textDir` to the plugin, as it passes the data folders, so no plugin locates its own files.
- **Credit.** Each bundled file starts with the credit and the license that the book asks for, and the README credits it. A bundled page is an excerpt: most examples and some sidebars are left out, and the tables are set as markdown.
- **Other books.** OSE, FlexTale and every other book keep their text in the rules library. A plugin bundles text only when the book's license allows it.
