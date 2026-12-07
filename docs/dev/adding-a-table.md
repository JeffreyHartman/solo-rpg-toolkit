# Adding a table
Drop a JSON file into `data/tables/<name>.json`. Two formats — mutually exclusive:
- **Flat:** `{name, display_name, description, dice, source, entries: ["...", ...]}` — index by roll-1
- **Weighted:** `{name, display_name, description, dice, source, ranges: [{min, max, result}, ...]}` — used for d100 lookups with non-uniform weights

`description` is a one-line string explaining what the table covers. It is optional in the schema, but ship every new table with one: the test suite asserts every shipped table has one.

A table that a harness card rolls can name an optional `rule`: a key of a plugin's rule index (ADR 0008). The card then cites that rule. `rollTable` returns the key.

No rebuild. No reinstall. `loadTable(name, dataDir)` and `rollTable` of `packages/server/src/tables.ts` read it directly. Nested paths work too: `data/tables/elements/plottwist.json` is `elements/plottwist`.
