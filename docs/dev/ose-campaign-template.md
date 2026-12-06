# Adding to the OSE campaign template
`templates/ose/` is the engine plus the OSE system layer. It must stay
module-neutral: nothing in `CLAUDE.md`, `rules/`, or the output style may name a
published adventure. Module specifics belong in the campaign's own `module.md`
and `dungeon/`. `docs/dungeon-schema.md` is the contract a per-module conversion
script writes against.
