# Engine time is one count of seconds, and the ruleset declares its units

The engine keeps one engine time for each campaign: a whole number of seconds since the campaign started, as Foundry VTT core keeps `worldTime`. The ruleset declares its time units as lengths in seconds, so units convert and an 8-hour rest burns 48 OSE dungeon turns of torch with no special code. A unit with no fixed length, such as a Mythic scene or an Ironsworn journey, is not engine time and stays plugin data. We depart from Foundry in one place: a correction does not change the game history. Foundry sends the same `updateWorldTime` hook for a rewind and for time that passes, but here set time is a separate operation that no trigger acts on.

## Considered options

- **Phase 2 dungeon clock.** OSE kept `state.dungeon.turn`, sent a `turn` event, and gave the status-line text with `setClock`. We replaced it because no other plugin could count or read time.
- **One counter for each unit.** Turns, days and scenes as separate counters with no conversion. Then a day of rest burns no torch.
- **Seconds plus engine counters for units with no length.** Then the engine holds a Mythic scene and an Ironsworn journey, which only one plugin reads.
- **A clock for each map, or the "site" model of the arc gap hunt.** ADR 0006 maps already cover a town, a dungeon level and a wilderness. A plugin that needs a time for one map stores a time stamp in `map.plugins`.
- **Time that only goes forward.** Then a wrong rest or a wrong march cannot be corrected.

## Consequences

- **Units.** Only the ruleset declares time units, as it declares coins (ADR 0011). A generator or a module adds none. The ruleset also gives the status-line text from engine time. OSE declares round (10 s), dungeon turn (600 s) and day (86400 s).
- **Pass time.** Pass time moves engine time forward because the fiction moved on. It is atomic and sends one `time_passed` event with `from`, `to`, the seconds, and the count of boundaries of each unit that the pass crossed. Plugin procedures and the Referee pass time. The player passes time only through a procedure, for example Rest. A plugin that wants to stop part-way passes time in steps, for example an OSE rest that stops at the first wandering monster.
- **Set time.** Set time puts engine time at any value, forward or back, as the pf2e world clock does with Advance and Retract. It sends one `time_set` event for the log and the status line, and no trigger acts on it. The player sets time as a direct action, and the Referee with a tool.
- **Light.** A light source keeps its time left in seconds and burns only on `time_passed`. The ruleset's `light_lit` gives the burn time in one of its units, and the engine converts it. The sheet shows the time left in the ruleset's unit. Set time does not burn or restore light.
- **OSE.** `state.dungeon` goes away. The dungeon turn number comes from engine time. `turns_since_rest` is OSE plugin data that goes up by the dungeon turn count of each `time_passed` and goes to 0 on Rest. Move, Search, Listen and Rest pass one dungeon turn. Combat passes one round at the end of each combat round, and the engine has no idea of a combat round. The darkness and wandering triggers act on `time_passed`.
- **Plugin counts.** The FlexTale backtrack count is a count of moves, not time, and stays FlexTale plugin data. The Mythic scene count is Mythic plugin data, with events from Start scene and End scene. In one delve, OSE passes dungeon turns and Mythic counts scenes, with no link between them.
- **Ironsworn.** Ironsworn declares no units, never passes engine time and shows no clock. A journey is a progress track.
- **Not in phase 3.** No calendar (months, dates, seasons). The names of `time_passed` and `time_set` follow the name rule of phase 3.
- **ADR 0006 and ADR 0009.** This ADR replaces the "turn clock" in the "Campaign state and map state" consequence of ADR 0006 and the burn of light on the turn clock in ADR 0009.

## Amendments

- Amended 2026-12-15: `setLightSources` takes the light that a new campaign starts with, `{source, amount}`. The engine seeds `state.light` with it, held by the first member, and gives an unheld source a bearer when a member is created. A ruleset no longer writes `state.light`.
- Amended 2026-12-27: this replaces the amendment above. A new campaign starts with no light, because it opens in a town, hours from the dungeon, and a lit torch burns out on the road. OSE names an unlit torch as starting gear (ADR 0011), and every light source has a bearer.
- Amended 2026-12-27: the `pass_time` command of the Referee takes `rest: true` for time that the party rests through, such as a night in a camp. Its `time_passed` event then carries `rested`, as that of a rest procedure does, so OSE puts `turns_since_rest` at 0 and FlexTale makes its rest roll. OSE has no procedure for a long rest outside a settlement: the Referee passes it this way and heals with its edit tool.
