# Plugins describe the character sheet as data, and the web app draws it

A plugin describes its character sheet, its creation form, and its result cards as data in the registry, and the web app draws all of them from that data with no code for any one game. No plugin ships web code. We chose this over the Foundry VTT model, where each game system draws its own character sheet in JavaScript, because one person writes every plugin here, the plugins are Python on the server, and the Referee needs the same typed data that the web app draws. The cost is a closed set of field types: a game that needs a new display gets one new generic type in the web app, not its own drawing code. A plugin web component for one panel stays open as a later option.

## Consequences

- **Field types.** The closed set is `string`, `text`, `integer`, `boolean`, `choice` (with a `choices` list), `group` (a row of named integers, for example ability scores), and `track`. Lists come with the inventory view.
- **Tracks.** A track is stored as one object, `{value, max}`, and the field spec gives the minimum. OSE `hp` and `max_hp` become `hp: {value, max}`. A track spec can mark `max` as derived, for a ruleset that calculates it.
- **Owners.** Only the ruleset defines member fields (the character sheet) and party fields. Any plugin can define campaign fields, kept under its own name in the state, for example the Mythic chaos factor.
- **Edit kinds.** Every field spec states its edit kind from ADR 0005 (`free`, `correction`, or `derived`), with no default. One kind covers a whole track. The engine refuses an edit to a `derived` field.
- **Creation form.** The ruleset marks one procedure as its creation procedure, and the web app draws the form from its inputs. Input `choices` are static. The engine checks a choice against the state, for example a class against the rolled scores.
- **Outcomes.** A procedure registers its outcomes in order, each with an `id`, a `label`, and a default `tone` (`good`, `mixed`, or `bad`). A card carries the `outcome`, the `tone` of this roll from the party's side, an optional `target` (`{value, compare}`), optional `flags` (for example a Mythic random event), and optionally the number range of each outcome for this roll. The free `result` string goes away. The web app colors the card by tone.
- **Roll buttons.** A field spec can name a procedure and the input that each sub-field fills, so a click on STR starts an ability check for STR. A menu lists every procedure whose `starters` include `player`. The player confirms the form, and the roll is a direct action.
- **Mechanical block.** The mechanical block in the character note draws from the same field specs, as text, for example `Hit points: 7/9`. A state key with no field spec prints with its raw key.
- **Proof.** A fake test ruleset with one track and one roll with three outcomes ships in the package, hidden from the library and available by name. A unit test and a Playwright spec show its character sheet and its card with no change to the web app.
- **Not yet covered.** The combat panel and the dungeon light line still read OSE shapes. Both need a list type.
