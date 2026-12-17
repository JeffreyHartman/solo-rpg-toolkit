# Party members have a stable id

The engine gives each party member an id, such as `c1`, when the character is created, and never reuses it. Commands, events, the protocol and every engine list that names a member use the id: the item carrier (ADR 0011), the light bearer and the combat rows. The name is only a field that the player can change. We chose this over the phase 2 pattern, in which each list held the member name and a `member_renamed` trigger updated it. With that pattern, each new list that names a member needs its own rename trigger, and phase 3 adds item carriers and plugins that can forget it.

## Consequences

- **No screen shows the id.** The web app sends it in each message. The Referee reads it in the JSON of the `state` tool, as it reads a monster row id now.
- **Names are refused.** A command that names a member by name, not by id, is refused. The error lists each member with their id.
- **Renames.** The `member_renamed` event stays for the log and for plugins. No engine list needs it.
- **ADR 0009.** The light `bearer` is a member id, not a member name.
- **Prefix.** Member ids start with `c`, since the foe rows of a fight already use `m1`, `m2`, and the `edit` command takes either.
