# The player's files hold only the player view

Every file that the player can open holds only what the player view allows (ADR 0006). The player view decides what the browser gets, and the vault follows the same rule, because the player opens the vault in Obsidian. The engine writes the raw log from the events that `playerEvents` keeps, so a hidden event and a wake leave no line in it. The hidden events go to the Referee log, a file for each session in the Referee folder.

The Referee turns that write or retell the story for the player follow the rule too. A write-up and a recap get the player view of the state, and the write-up of End session runs in a new Referee conversation, so the writer of the session note never saw a secret.

We chose this after the playtest of 2026-12-11. The raw log held the roll of a secret door that the party had not found, and the Referee copied it from there into the session note. The system prompt already told the Referee to keep secrets in the Referee folder, and that rule alone did not hold.

## Considered options

- **A prompt rule only.** It did not hold in the playtest, and the raw log still shows the secrets in Obsidian.
- **One raw log in the vault with a mark on each hidden line.** The Referee can then leave the marked lines out, but the player still reads them.

## Consequences

- **One filter.** `playerEvents` is the one answer to what the player may see of a list of events, for the browser, the raw log and the player's copy of the digest.
- **The Referee log.** `referee/logs/Session NNN.md` gets one line for each hidden event, in play order. The first hidden event of a session makes the file. Only the engine writes it. A wake goes to neither log.
- **The Referee gets the hidden rolls of the party's area only.** Text about a secret of another area got into the narration, although the system prompt told the Referee to keep it. A plugin cuts the Referee's copy of its data with `addRefereeView`, so the state in each prompt and the `state` tool agree, and engine state keeps every roll. The card of a hidden roll names its map and area in `rolled_in`, and `refereeEvents` leaves it out of the digest and out of the turn input of a waking command when the party is in another area. The Referee log still has every hidden roll, and the system prompt tells the Referee to open it only when the story needs an earlier hidden event again. The conversation also remembers what earlier turns told it.
- **The mark.** `refereeLine` gives the line of an event for the Referee. A hidden event ends with "(hidden from the player)", in the turn input of a waking command and in the digest. In the digest a hidden event has its own line, so the mark never covers something that the player saw. The system prompt tells the Referee to keep a marked line, and what the state marks as hidden, out of all that the player reads until the party finds the secret. That includes an out-of-character answer: the raw log keeps it, so the session note, the records and the recap repeat what it gives away.
- **Nothing looks like something hidden.** An encounter roll that finds nothing is hidden too, and so is the card of a "Roll Twice" that brings nothing visible. So an unfound trap or secret and an empty area give the player the same line, no card and no Referee turn, and a wake names only what the player may see.
- **The write-up and the recap.** In these turns the `state` tool also returns the player view, and the path guard refuses the Referee folder. The session's own conversation knows the secrets, so a write-up runs outside it. When the write-up fails, the next turn of play resumes the session's conversation. The recap runs in the conversation of the session that starts, and the first turn of play after it gets the full state.
- **The compact.** A compact replaces the conversation with a summary that the Referee reads in every later turn, so the request for it leaves out every hidden fact. The state gives a secret again when the party is in its area. The engine cannot check the summary, since the model writes it in its own words.
- **An open session.** A session is still open when its raw log exists (ADR 0007), so a command with only hidden events makes the raw log with no line for them.
- **Old logs.** A raw log written before this decision keeps its hidden lines.
