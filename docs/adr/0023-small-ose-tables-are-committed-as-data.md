# Small OSE tables are committed as data

The repo holds the small tables of the OSE rules as names and numbers: the equipment list, the class tables for XP, THAC0 and hit points, the thief skill table, and the coin values. The engine needs them to run the rules, and a player who has imported no book needs them too. A name of a game thing and its number are not book text, so ADR 0008 still holds: the prose of a rule stays in the rules library on the player's machine.

## Considered options

- **Read every table from the rules library.** Then a sword has no damage die until the player imports the book, and the engine depends on how one import set each table.
- **Commit the monster stat blocks too.** They are most of a monster book, not a small table.

## Consequences

- **What is committed.** Names and numbers only, with no description and no sentence of a book.
- **Monsters.** No stat block of a book is in the repo, a test or a fixture. The OSE plugin reads the stat blocks at run time from the rules library. The one exception is `templates/ose/data/bestiary.json`, which is older than this ADR: it holds the AC, hit dice, THAC0 and one damage die of the goblin, the kobold, the skeleton, the giant rat and the ogre, so that a player with no imported book has monsters to fight.
- **The source of a number.** Every committed number comes from the owner's copy of the book: the rules library, or the PDFs under `reference/tomes/`. Nobody writes one from memory. A value that cannot be read there stays out, and the pull request lists it.
- **The equipment list.** It is `templates/ose/data/equipment.json`, beside the OSE tables, and `plugins/ose/server/equipment.ts` owns it. The item catalogue of ADR 0011 reads it.
