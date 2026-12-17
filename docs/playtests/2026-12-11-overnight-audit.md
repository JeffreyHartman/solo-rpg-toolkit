# Playtest 2026-12-11: the overnight audit, "The Barrow of Thornwick"

Build: `main` at `be9ebb6`. Campaign: a new OSE and FlexTale campaign, with the Agent SDK Referee. Player: an Opus agent (`nite-audit`), not the owner.
Result: 3 sessions and 67 player turns, with a server restart before session 3. The first character died on turn 8. Her cousin buried her, healed in town, and went down into the barrow.

The evidence is outside the repo, in `~/temp/solo-rpg-overnight/nite-audit/`:

- `report.md`: the full report, with the screenshot for each claim.
- `session-N-chat.txt`, `session-N-raw-log.md` and `session-N-note.md`: the chat, the raw log and the Referee's note for each session.
- `shots/`: 98 screenshots.
- `run/campaigns/the-barrow-of-thornwick/`: the campaign folder. The last section of `report.md` has the command that opens it.

## What worked

- The Referee tied an NPC's legend in town to a fresh mark under a grave slab two sessions later, with no prompt.
- Death and a new character kept the same story, map and loot.
- Listen, Search, Open door and Rest run as quiet direct actions. Light burns down by dungeon turns. A drag of the party token walks a whole route.
- A click on a citation opens the rule text.
- End session, the recap and a restart kept HP, gold, light, map and position.

## The "fully playable" bar

| Bar item | Verdict | Gaps |
|---|---|---|
| 1. Make a character, roll starting gold, buy gear | partial | G3, G5, G27 |
| 2. Start in a settlement with a reason to go somewhere | partial | G7 |
| 3. Travel to a site with one procedure | missing | G9 |
| 4. Delve with real inventory, light, encumbrance and combat | partial | G1, G3, G4, G15 |
| 5. Back to town: sell, heal, gain XP, level up | missing | G6, G8 |
| 6. End the session and start the next from saved state | met | G14 |

## Gaps

**Blocks play** stops a session or a bar item. **Hurts the fun** makes play wrong or tedious, and a workaround exists. **Polish** is cosmetic or small. "new" means no ticket covers the gap.

| # | Gap | Weight | Ticket |
|---|---|---|---|
| G1 | A wandering encounter ignores its reaction roll and distance. "Goblins, 50 feet away. Reaction: Neutral" starts melee at once, monsters first. It killed the first character on turn 8 with no choice. Kobolds at 70 feet did the same. | blocks play | new |
| G2 | A dead character keeps acting. She forces doors with her STR, bears the light and stays on the roster. | hurts the fun | #39 |
| G3 | Armour and weapons do nothing. Leather armour leaves AC at 9, and every hit is "1d6+1 STR, default die". The Referee cannot set AC or maximum HP. | hurts the fun | new |
| G4 | `templates/ose/data/bestiary.json` has 5 monsters. A gelatinous cube or a purple worm from the FlexTale tables gets HD 1, AC 9, 1d6. | hurts the fun | new |
| G5 | No starting gold and no shop. The Referee used a judgment call, then one edit card per coin change and per item. | hurts the fun | #20 |
| G6 | No XP and no levels. | blocks play | new |
| G7 | No settlement or town map. The village exists only in narration. | blocks play | new |
| G8 | A trip to town and days of rest happen only in narration. The token stays at the barrow door, the clock stays at turn 5, and the torch keeps burning. | hurts the fun | #166 |
| G9 | No travel procedure. The Referee drew a three-area approach map in its place. | blocks play | new |
| G10 | No thief skills. A search for traps ran the generic Search d6. | hurts the fun | new |
| G11 | No flee or fighting withdrawal. The engine refuses all movement in combat. | hurts the fun | new |
| G12 | The Referee leaks secrets. The recap and the session notes name a secret door the player never found. | hurts the fun | new |
| G13 | The context reached 239k against a 60k budget with no automatic compact. Session 1 used 9.8M cached input tokens. | hurts the fun | new |
| G14 | End session failed once because the Referee did not write the note. The retry worked. | hurts the fun | new |
| G15 | Each item moved costs one Referee edit card. Taking the dead character's gear made 14 cards. Counts live in item names, and lighting a torch uses none. | hurts the fun | #166 |
| G16 | A level 1 character can start with 1 HP, and the player cannot discard the roll. | hurts the fun | #36 |
| G17 | Raw `**` shows in some Referee text: creation ideas, option lists, a recap. | polish | #108 |
| G18 | The "Details" button wraps to "Det / ails" at the default chat width. | polish | #108 |
| G19 | The map does not follow the party. The token can sit under the chat panel, and a drag can land on the chat. | polish | new |
| G20 | The top bar clips its own text at 1440 px wide. | polish | new |
| G21 | Initiative ties go to the party. OSE says reroll or act at the same time. | polish | new |
| G22 | No darkness penalty, and lighting a torch in a fight takes no action. | polish | new |
| G23 | The session note and the recap miss the last direct actions, so they put the party in the wrong room. | polish | new |
| G24 | FlexTale encounter cards show raw table text ("31 • Use Context C: ..."). A treasure item gets the bare name "Healing". | polish | new |
| G25 | Two door actions can have the same label. | polish | new |
| G26 | Out-of-character answers hide in a collapsed note on a card. | polish | new |
| G27 | Character creation cannot bring in an existing character. | polish | new |

## Open decisions

The owner has not decided these. Nobody filed tickets for the gaps marked "new".

- **Tickets to file.** The audit proposed 12. The three with the most effect on play: encounters respect the reaction roll, distance and surprise (G1); a stat block for every monster the tables roll (G4); armour sets AC and a weapon sets its damage die (G3). The other nine: dead members leave play (G2), XP and level up (G6), a town map (G7), thief skills (G10), flee (G11), secrets out of recaps (G12), compact before the context runs over (G13), End session retries the note (G14), the map follows the party (G19).
- **When to fix G1.** A small ticket before phase 3, part of the phase 3 event work (ADR 0014), or phase 4. The audit recommends before phase 3, because until then any playtest can lose a character to a goblin that only wanted to talk.
- **How to fix G3 and G4.** Equipment and bestiary data, Referee tools to set AC, maximum HP and generic monster stats, or both. The audit recommends both: the tools are small and help now, and the data is the real fix, with #20.

## Other work from the same night

All five runs started from `be9ebb6`. Each has a worktree under `.worktrees/`. Nothing is merged.

| Work | Where | State |
|---|---|---|
| Character death (#39) | PR #170, branch `feat/character-death` | draft |
| Import the Advanced Player's Tome and the Classic Fantasy Rules Tome (#117) | PR #171, branch `feat/ose-tome-import` | draft |
| Three chat card designs (#108) | branch `prototype/chat-cards` | prototype, never merges |
| Module panel layouts (#131, #148) | branch `prototype/module-panel` | prototype, never merges |
| This audit | branch `chore/overnight-audit`, no commits | this note |

The reports and screenshots for all five are in `~/temp/solo-rpg-overnight/`. `walkthrough/index.html` there walks through all five and builds the prompt for the next session from the owner's choices.
