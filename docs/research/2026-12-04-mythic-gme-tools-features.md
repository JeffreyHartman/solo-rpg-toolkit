# Mythic GME Tools, feature by feature

Date: 2026-12-04

Ticket: [Research: what Mythic GME Tools does, feature by feature (#128)](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/128)

Map: [Phase 3 map: Engine seams, on the Foundry split (#118)](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/118)

Question: what does Mythic GME Tools (`saif-ellafi/foundryvtt-mythic-gme`) do, feature by
feature? What does each feature need from the harness, and what does the toolkit already
have?

## Method and limits

- Source: the public repo at version 2.13.0, commit `b929b4f`, cloned on 2026-12-04. The
  note reads the README, `module.json`, the changelog, every file under `src/` and
  `template/`, the macro pack and the English language file. The [Sources](#sources) list
  gives a tag for each file.
- License: CC BY-NC 4.0. The module ships Mythic content with permission of the Mythic
  author. The note copies no code, no table entries and no fate chart values. It gives
  feature names, setting keys, table names and table sizes as facts.
- Table packs: the note reads them only for the table kind (dice formula, entry count,
  replacement). Some pack files are compressed LevelDB. For those, the note confirms the
  table names and formulas that a text search finds, not every table.
- No claim needs a running Foundry world. Behavior comes from reading code, not from a test.
- The note does not repeat the state, time, event and name facts of the
  [systems and modules note](https://github.com/JeffreyHartman/solo-rpg-toolkit/blob/research/foundry-systems-and-modules/docs/research/2026-12-04-foundry-systems-and-modules.md)
  (#120). It adds the feature detail.
- Words: harness words follow `GLOSSARY.md`. "Mythic scene" means the Mythic unit of story.
  "Panel" means the Foundry window of the module. "Chat card" means a Foundry chat message.

## Summary

1. **The module is an oracle panel, not a game rules module.** Every feature is a button
   that rolls dice or a roll table and posts one chat card. Only the chaos factor and the
   lists keep state between rolls [MGME-CORE] [MGME-2E].
2. **Mythic 2e is one tab of five.** The other tabs are three Unfolding Machine oracles
   (PUM, SUM, GUM) and the GameMaster's Apprentice cards. An optional sixth tab draws other
   card decks [MGME-PANEL].
3. **The module has no Mythic scene.** It has no scene count, no scene list and no end of
   scene step. The player moves the chaos factor by hand [MGME-CORE].
4. **The toolkit already has most of the Mythic math and tables.** The 2e fate chart in
   `data/charts/mythic-fate.json` matches the module's 2e chart in all 81 cells. The toolkit
   has the same 45 element tables. It lacks the Scene Adjustment table and every non-Mythic
   oracle.
5. **Version 2.11.0 removed Mythic 1e and the Variations features.** The README still
   describes behavior checks and statistic checks, but the 2.13.0 code has neither
   [MGME-CL] [MGME-README].
6. **Three features test a Phase 3 seam directly.** Random events from doubles test the
   event seam. Several yes/no oracles in one campaign test the provider setting. Every
   table oracle tests the generator contract.

## The Mythic 2e tab

### 1. Fate check (the "Fate Chart" button)

- **Player and result.** A dialog asks for the odds (a list), the chaos factor (a list from
  the minimum to the maximum, current value selected) and an optional question. The module
  rolls 1d100 and reads the target from the 2e fate chart. The chat card shows the question,
  the odds, and Exceptional Yes, Yes, No or Exceptional No. With "Show dice roll details" on,
  it also shows the roll and the chaos factor [MGME-CORE].
- **Exceptional bands.** Exceptional Yes is a roll at or below one fifth of the target.
  Exceptional No is a roll above the target plus four fifths of the range above it
  [MGME-CORE].
- **Doubles.** Doubles are a roll above 10 with two equal digits, or a roll of 100. When
  the digit is at or below the chaos factor, the card adds "Doubles!". The module then runs a random
  event (feature 2) at once, after the 3D dice stop when Dice So Nice runs [MGME-CORE].
- **State.** None. It reads `currentChaos`, `minChaos` and `maxChaos`. The chaos value in
  the dialog applies to this roll only.
- **Tables.** None. The chart is a constant in the code: 9 odds by 9 chaos values for 2e
  [MGME-REF].
- **Other Foundry modules.** Dice So Nice, optional.
- **Harness needs.** A procedure with four outcomes and their tones, the chaos factor track
  as an input, and a chat card. A doubles result emits an engine event.
- **Seam.** Provider setting. GUM and PUM have their own yes/no oracles (features 19 and
  21). Thus a campaign can hold more than one answer to "yes or no?".
- **Who starts it.** Both. The player asks about the world. The Referee asks when the world
  must answer a question that the fiction leaves open.
- **Toolkit.** Has it. `charts.fate_check` and `solo-roll fate-check` use a chart equal to the
  module's. Two edge cases differ. At a target of 99, the module makes a roll of 100 an
  Exceptional No, and `charts.py` gives no Exceptional No. A roll of 100 is a doubles event
  in the module, and `charts.is_random_event` excludes it.
- **Observation.** The code picks the dialog template the wrong way round. With the 2e tab
  on, the dialog lists the 11 Mythic 1e odds, and five of them have no row in the 2e chart.
  This is from reading the code, not from a test.

### 2. Random event and the event focus

- **Player and result.** The "Random Event" button opens a dialog with an optional reason and
  an event focus list. The list has "random" (the focus table) and each focus of that table.
  The module rolls the focus, then the action table and the subject table. The chat card
  grows one line at a time: focus, first word, second word [MGME-ORACLE] [MGME-REF].
- **Automatic events.** Doubles on a fate check and an interrupted scene check start an event
  with no dialog. Those cards carry the heading "Unexpected Random Event" or "Interruption
  Event" [MGME-CORE] [MGME-REF].
- **Settings.** `focusTable` (default the 2e Event Focus table), `actionTable` and
  `subjectTable` (default Action 1 and Action 2 of 2e). The setting lists show only tables
  whose names start with "Mythic" [MGME-CORE].
- **Tables.** A weighted d100 focus table, and two d100 word tables of 100 entries each
  [MGME-PACKS].
- **Other Foundry modules.** Dice So Nice. With `randomEvents3DDelay` above 0, each roll
  shows its 3D dice and the card waits that many seconds before the next line
  [MGME-ORACLE].
- **Harness needs.** A procedure of three table rolls, a chat card, and a trigger that
  answers the doubles event and the interrupt event. The Referee interprets the words.
- **Seam.** Events: two procedures (fate check, scene check) raise one event, and one
  responder (the random event) answers it.
- **Who starts it.** The engine starts the automatic ones from the event. The Referee
  starts a manual one. The player can start one too.
- **Toolkit.** Has the tables (`mythic/event-focus`, 12 weighted ranges, and the word tables)
  and the steps in `skills/mythic-gme/SKILL.md`. The skill pairs `action1` with
  `descriptor1` for the event meaning (`solo-roll meaning-pair` default). The module pairs
  Action 1 with Action 2.

### 3. Event focus check (the "Event Focus" button)

- **Player and result.** The same dialog as feature 2. It rolls the focus only, with no word
  pair [MGME-REF].
- **State, tables, modules.** As feature 2, focus table only.
- **Harness needs.** A procedure of one table roll and a chat card.
- **Seam.** Generator contract.
- **Who starts it.** Both.
- **Toolkit.** Has it: `solo-roll table mythic/event-focus`.

### 4. Scene check (the "Scene Alteration" button)

- **Player and result.** A dialog asks for the chaos factor. The module rolls 1d10. A roll
  above the chaos factor gives "Scene Proceeds Normally". An odd roll at or below it gives
  "Scene was altered". An even roll at or below it gives "Scene was interrupted"
  [MGME-CORE].
- **Interrupts.** With `autoInterrupt` on (default), an interrupted scene runs a random event
  at once [MGME-CORE].
- **Altered scenes.** The module rolls nothing more. The player can press "Scene Adjust"
  (feature 9) by hand.
- **State.** None. The module does not count Mythic scenes or record a scene start.
- **Tables.** None.
- **Harness needs.** A procedure with three outcomes, the chaos factor track as an input, an
  event on an interrupt, and a chat card.
- **Seam.** Time. A scene check runs at the start of each Mythic scene. The harness must
  decide if a Mythic scene is a plugin time unit with a clock event, or only a procedure
  that someone starts.
- **Who starts it.** The Referee, because the pace of the world is the Referee's. The
  player can start it when the player frames a new Mythic scene.
- **Toolkit.** The skill has the rule (Scene Test). `solo-roll` has no scene check command.

### 5. Chaos factor

- **Player and result.** The tab shows the current value between "Increase" and "Decrease"
  buttons. Each press changes the value by 1 and posts a card ("Chaos increased to N"). At
  the limit, the card says the value is at its maximum or minimum. A "Chaos Rank Check"
  macro posts the current value [MGME-CORE] [MGME-MACROS].
- **State.** World setting `currentChaos` (default 5). World settings `minChaos` (default 1)
  and `maxChaos` (default 9), each from 1 to 9. A new minimum or maximum clamps the current
  value. A minimum at or above the maximum resets both to 1 and 9 [MGME-CORE].
- **Tables.** None.
- **Harness needs.** A track with a minimum and a maximum that the campaign settings set, and
  a chat card for each change.
- **Seam.** Names: the value is plugin data under the plugin prefix. Time: Mythic changes it
  at the end of a Mythic scene, but the module leaves the timing to the player.
- **Who starts it.** A judgment call. The Referee suggests up or down at the end of a Mythic
  scene, and the player decides.
- **Toolkit.** The skill keeps the value in `mythic-state.md`. `charts.fate_check` checks the
  range 1 to 9. No code changes the value.

### 6. Threads list

- **Player and result.** Two buttons. One opens the list. The other draws one entry and
  posts the core Foundry draw card [MGME-2E].
- **State.** A core roll table "Threads List" in a roll table folder "Mythic Lists". The
  module makes both when they are missing [MGME-JOURNAL].
- **Padding.** Before each open or draw, the module pads the table to a multiple of 5
  entries with "choose, or roll again" entries. Then it normalizes the ranges [MGME-2E].
- **Weights.** The player adds an entry more than once, or gives it a larger range, to make
  it more likely. The README calls this "weighted lists".
- **Harness needs.** A list of entries with a count for each, an edit view, and a draw
  procedure. Each entry can link to a record.
- **Seam.** Names: the list is plugin data under the plugin prefix.
- **Who starts it.** Both. The player and the Referee add and close threads. A draw is a
  procedure that either actor starts.
- **Toolkit.** The skill keeps the list in `mythic-state.md`. No draw code.

### 7. Characters list

- **Player and result, state, padding.** As feature 6, with the table "NPCs List" in the same
  folder [MGME-2E].
- **Harness needs, seam, starter.** As feature 6. An entry can link to an NPC record in the
  vault.
- **Toolkit.** As feature 6.

### 8. Meaning tables: Actions and Descriptions

- **Player and result.** "Actions" rolls the action table and the subject table. "Descriptions"
  rolls the two description tables. One chat card shows the two words [MGME-2E].
- **Settings.** `actionTable`, `subjectTable`, `descriptionsAdvTable` and
  `descriptionsAdjTable`. A player can import a table from the pack, edit it, and keep the
  name, and the module then reads the edited copy [MGME-COMMON] [MGME-README].
- **Tables.** Four d100 word tables of 100 entries each.
- **Harness needs.** A procedure of two table rolls and a chat card.
- **Seam.** Generator contract. The plugin reads the player's own tables, as `solo-roll` does.
- **Who starts it.** Both.
- **Toolkit.** Has the four tables (`action1`, `action2`, `descriptor1`, `descriptor2`) and
  `solo-roll meaning-pair --tables`.

### 9. Scene Adjustment table

- **Player and result.** "Scene Adjust" rolls one table and posts the result [MGME-2E].
- **Tables.** One d10 table [MGME-PACKS].
- **Harness needs.** A procedure of one table roll and a chat card. The harness can chain
  it after an altered scene check.
- **Seam.** Generator contract.
- **Who starts it.** The Referee after an altered scene. The player can also start it.
- **Toolkit.** Does not have it. The skill tells the Referee to reframe the scene or roll a
  meaning pair.

### 10. Element meaning tables

- **Player and result.** The tab groups 45 buttons under Characters, Locations, Monsters,
  Sensory, Objects and Miscellaneous. Each button rolls one element table two times. The
  card shows the element name and the two words [MGME-2E] [MGME-TPL-2E].
- **Tables.** 45 d100 tables, one for each element [MGME-PACKS].
- **Harness needs.** One procedure for each table, or one procedure with a table input.
- **Seam.** Generator contract and names: 45 table names must not clash with tables of
  another plugin.
- **Who starts it.** Both.
- **Toolkit.** Has the same 45 subjects under `data/tables/elements/`. `solo-roll table` rolls
  a table once. `data/quicksets/` chains several tables (NPC, location, creature).
- **Observation.** "Animal Actions" rolls the animal table, then the alien species table.
  This looks like a slip in the code.

## Tools for any oracle

### 11. The oracle panel

- **Player and result.** On `ready`, the module opens one panel window with a tab for each
  oracle system. "Configure" picks the tabs. "Export" runs feature 13 [MGME-PANEL].
- **Settings.** `panelKeys` (client, the list of tabs, default all but the Decks tab).
  `panelPermission` (world, GM only or everyone, default GM only). A legacy client setting
  `panelKey` migrates to `panelKeys` [MGME-CORE] [MGME-MACROS].
- **Harness needs.** A dock panel for a plugin, with its own buttons. Each button starts a
  procedure.
- **Seam.** None. It is a web app question.
- **Who starts it.** The player.
- **Toolkit.** None.

### 12. Chat cards and Automatic Adventure Logging

- **Player and result.** Every oracle posts a chat card. The flavor line names the oracle.
  The heading carries the player's question or reason. Multi-step oracles add one line at
  a time [MGME-ORACLE].
- **Speaker.** Some oracles speak as the selected token, for example the fate check and a
  manual random event [MGME-CORE] [MGME-ORACLE].
- **Settings.** `mythicAutolog` (default off) appends each oracle card to a journal page.
  The page name is the date plus "Autolog", in the journal "Mythic Adventure Log".
  `mythicRollPrivately` (default off) whispers every oracle card to the GM.
  `mythicRollDebug` (default off) shows the dice [MGME-JOURNAL] [MGME-COMMON].
- **Harness needs.** The harness already has chat cards and the raw log. A private roll maps
  to a Referee roll that the player does not see.
- **Seam.** None.
- **Who starts it.** Not applicable. It is how every feature reports.
- **Toolkit.** The harness raw log and session note cover the journal part.

### 13. Export chat to journal

- **Player and result.** A dialog asks for a journal name and four options: highlight flavor,
  actor portraits, timestamps, clear chat after export. The module writes every chat message
  into the last page of that journal [MGME-EXTRAS].
- **State.** User flag `mgmeLastExportConfig` keeps the last options.
- **Harness needs.** None. The session note at End session does this job.
- **Seam.** None.
- **Who starts it.** The player.

### 14. Formatted message

- **Player and result.** A dialog takes text, a style, a color and a speaker. The styles are
  normal, title, subtitle, bold, italic and underline. The speaker is the user or a token
  on the active Foundry scene. It posts the text as a chat card [MGME-EXTRAS].
- **Harness needs.** None beyond chat.
- **Seam.** None.
- **Who starts it.** The player.

### 15. Flavored roll table

- **Player and result.** A dialog takes a question and up to five rows. Each row picks any
  roll table, a count and an optional formula. One card shows every draw under the question
  [MGME-EXTRAS].
- **Harness needs.** A procedure that rolls any table of any plugin by name, with a count and
  a formula.
- **Seam.** Names and generator contract: a table name must say which plugin owns it.
- **Who starts it.** Both.
- **Toolkit.** `solo-roll table <name>` rolls one table once.

### 16. External roll table

- **Player and result.** The first dialog takes a table name, a formula (default 1d100) and a
  count, and rolls. The second dialog shows the totals. The player types the result from a
  book or a PDF. The card shows the table name, the question and the typed result
  [MGME-EXTRAS].
- **Harness needs.** A dice roll and a chat card with player text.
- **Seam.** None.
- **Who starts it.** The player.
- **Toolkit.** `solo-roll roll`.

### 17. Oracle Builder

- **Player and result.** A dialog takes an oracle name and an "ask a question" option. It
  also takes up to five rows of label, table and draw count (1 to 5). "Test" runs it. "Save" makes a hotbar
  macro that runs it later. The card shows each label with its draws [MGME-BUILDER].
- **State.** User flag `mgmeLastCustomOracle` keeps the last design. A saved oracle lives in
  the macro command.
- **Other.** The repo file `macros/tables-from-plaintext` is a script that makes a roll table
  from pasted lines. The pack does not ship it.
- **Harness needs.** A procedure that the player defines from table steps, saved in the
  campaign.
- **Seam.** Generator contract.
- **Who starts it.** The player defines it. Both can run it.
- **Toolkit.** Quicksets are the same idea: a JSON chain of labelled table steps. The player
  cannot make one in play.

### 18. Card decks

- **Player and result.** A button draws one card from a deck. A dialog shows the card image,
  turned upside down half the time for the Mythic and Adventure Crafter decks. Buttons
  show it to all users, post it to chat, shuffle the deck, or close [MGME-CARDS].
- **Decks.** The GMA tab has ten GameMaster's Apprentice decks. The optional Decks tab has
  the Mythic GME deck, The Adventure Crafter deck and three Countdown decks [MGME-PANEL].
- **State.** Each deck is a roll table with no replacement (56 to 120 entries)
  [MGME-PACKS]. The drawn marks on the table are the deck state. An empty deck resets and
  shows a notice.
- **Settings.** `deckPath` (default `decks`), the folder of the card images. The module ships
  no images. The player buys them and unzips them there [MGME-README].
- **Harness needs.** A deck: a list with draw without replacement and a reset, plus an image
  in a chat card. Images come from the player's own files.
- **Seam.** Names: the deck state is plugin data under the plugin prefix.
- **Who starts it.** Both.
- **Toolkit.** None.

## Other oracle systems

### 19. Plot Unfolding Machine v8 (PUM tab)

- **Player and result.** 27 table oracles post one card each. Examples are a random prompt, a
  modified proposal, scene catalysts, three kinds of yes/no question and a disruption check.
  Others answer who, what, where, why and how, give quantifiers, or describe senses. Three yes/no
  questions and three quantifiers take a bias: 1d10, 2d10 keep low, or 2d10 keep high
  [MGME-PUM] [MGME-PANEL].
- **Lists.** Four plot node lists ("Game or world elements", "Meaningful encounters",
  "Things to be found", "Pending questions") in a folder "PUM Plot Nodes". They pad as the
  Mythic lists do [MGME-PUM].
- **Tables.** A pack of PUM tables. The README says the shipped version is a free, older one.
- **Harness needs.** Procedures with a bias input, four lists, chat cards.
- **Seam.** Provider setting (its own yes/no oracle) and generator contract.
- **Who starts it.** Both.
- **Toolkit.** None.

### 20. Scene Unfolding Machine v7 (SUM tab)

- **Player and result.** 15 table oracles about NPCs and scenes, for example first reaction,
  intervention check and scene opener. A bias choice changes 1d20 or 1d100 to two dice,
  keep low (favorable) or keep high (unfavorable) [MGME-SUM] [MGME-PANEL].
- **Harness needs.** Procedures with a bias input, chat cards.
- **Seam.** Generator contract.
- **Who starts it.** Both.
- **Toolkit.** None.

### 21. Game Unfolding Machine v2 (GUM tab)

- **Player and result.** A yes/no question has three odds buttons. Each rolls 1d20 against a
  threshold of 14, 10 or 6. The card shows Strong Yes, Yes, Weak Yes, Weak No, No or Strong
  No. A roll of 1, 20 or the threshold also rolls the Intervention table. 44 more table
  oracles cover world building: exploration, combat, plot, NPCs, motives, characters,
  creatures, locations, objects, factions and prompts [MGME-GUM] [MGME-PANEL].
- **Harness needs.** A procedure with six outcomes, an event on the intervention numbers,
  chat cards.
- **Seam.** Provider setting (a third yes/no oracle) and events (intervention).
- **Who starts it.** Both.
- **Toolkit.** None.

### 22. Dice So Nice and roll display settings

- **Player and result.** With Dice So Nice, each table roll shows 3D dice. The module holds
  the chat notice on screen until a multi-step card ends [MGME-ORACLE].
- **Settings.** `randomEvents3DDelay` (0 to 10 seconds) and `v2ChaosDieColor`. Both register
  only when Dice So Nice is active. The code reads the second one nowhere [MGME-CORE].
- **Harness needs.** None for Phase 3. The harness shows its own dice.
- **Seam.** None.

## Removed features

Version 2.11.0 removed Mythic 1e, the free PUM, SUM and GUM editions, Location Crafter and
the Mythic deck macros [MGME-CL]. Earlier versions had Variations 1 and 2 features [MGME-CL].
These were behavior checks, statistics checks, detail checks and backstory generation.
They also had a d8 scene check and a "doubles ignore chaos" option. The README still lists behavior and
statistic checks stored on actor tokens [MGME-README]. The 2.13.0 code has none of them.
Some traces remain: `backstoryFocusTable` is a registered setting that no code reads. The
language file still holds the d8 and doubles setting names. `PROPS_TEMPLATES` still holds
unused templates for complex, description and action questions [MGME-CORE] [MGME-REF]
[MGME-LANG]. `module.json` names packs in its folders that it does not declare
[MGME-MANIFEST].

## What this means for the Mythic plugin

These are observations, not decisions.

- **State is small.** The plugin needs one track (chaos factor), two lists (threads,
  characters) and optional decks. All of it fits plugin data under the plugin prefix.
- **The plugin needs no item, coin or map data.** No feature reads a map, a token position
  or an item.
- **A Mythic scene is the open question.** The module has none. The Mythic rules tie the
  scene check and the chaos change to the start and end of a Mythic scene. The time ticket
  decides if that is a plugin time unit with clock events.
- **Doubles and interrupts are the event test.** A ruleset or a second generator must not
  also answer them.
- **Three yes/no oracles show the provider question.** Mythic, PUM and GUM each answer "yes
  or no?". A campaign that loads two needs a provider setting for the question.
- **Tables stay the player's.** Every table oracle reads a table by name. The plugin can read
  the player's own JSON tables, as `solo-roll` does, and ship none.

## Feature table

| # | Feature | Needs from the harness | Phase 3 seam | Who starts it | Toolkit has |
|---|---|---|---|---|---|
| 1 | Fate check | Procedure, 4 outcomes, chaos track input, chat card, event on doubles | Provider setting | Both | Math and chart (`charts.py`), 2 edge cases differ |
| 2 | Random event | Procedure of 3 table rolls, trigger on doubles and interrupt | Events | Engine event, Referee, or player | Tables and skill steps, different word pair |
| 3 | Event focus check | Procedure of 1 table roll | Generator contract | Both | Table (`mythic/event-focus`) |
| 4 | Scene check | Procedure, 3 outcomes, chaos track input, event on interrupt | Time | Referee (player can frame) | Rule in the skill, no code |
| 5 | Chaos factor | Track with min and max, campaign setting for the range, chat card | Names, time | Judgment call | Skill and `mythic-state.md`, no code |
| 6 | Threads list | List with weights, edit view, draw procedure | Names | Both | Skill and `mythic-state.md`, no code |
| 7 | Characters list | List with weights, edit view, draw procedure, record links | Names | Both | Skill and `mythic-state.md`, no code |
| 8 | Actions and Descriptions | Procedure of 2 table rolls | Generator contract | Both | Tables and `meaning-pair` |
| 9 | Scene Adjustment | Procedure of 1 d10 table roll | Generator contract | Referee, or player | No |
| 10 | Element meaning (45 tables) | Procedure with a table input | Generator contract, names | Both | Same 45 tables, quicksets |
| 11 | Oracle panel | Dock panel with plugin buttons | None | Player | No |
| 12 | Chat cards and autolog | Chat card, raw log, hidden Referee rolls | None | Not applicable | Harness raw log and session note |
| 13 | Export chat to journal | None (session note) | None | Player | Harness session note |
| 14 | Formatted message | None (chat) | None | Player | Harness chat |
| 15 | Flavored roll table | Procedure that rolls any table by name, count, formula | Names, generator contract | Both | `solo-roll table` |
| 16 | External roll table | Dice roll, chat card with player text | None | Player | `solo-roll roll` |
| 17 | Oracle Builder | Player-defined procedure of table steps, saved in the campaign | Generator contract | Player defines, both run | Quicksets (not editable in play) |
| 18 | Card decks | Deck list with draw without replacement, reset, image card | Names | Both | No |
| 19 | PUM v8 (27 oracles, 4 lists) | Procedures with bias input, lists | Provider setting, generator contract | Both | No |
| 20 | SUM v7 (15 oracles) | Procedures with bias input | Generator contract | Both | No |
| 21 | GUM v2 (yes/no and 44 oracles) | Procedure with 6 outcomes, event on intervention | Provider setting, events | Both | No |
| 22 | Dice So Nice display | None | None | Not applicable | Not applicable |

## Not confirmed

- The 2e table pack is compressed LevelDB. A text search confirms 42 table formulas (41
  d100, 1 d10) and most table names. The note did not decode every entry count.
- The 2e Event Focus table size is not confirmed. The legacy pack has an 11-result d100
  focus table. The toolkit table has 12 ranges.
- The fate check dialog fault (feature 1) and the Animal Actions slip (feature 10) come from
  reading the code. The note did not run the module.
- PUM, SUM and GUM oracle names come from code and panel templates. The note did not read
  their tables or booklets.

## Sources

| Tag | Source |
|---|---|
| MGME-README | `README.md` |
| MGME-CL | `CHANGELOG.md` |
| MGME-MANIFEST | `module.json` (version 2.13.0, Foundry 14) |
| MGME-CORE | `src/logic/mgme-core.js` (settings, fate check, chaos, scene check) |
| MGME-2E | `src/logic/mgme-core-2e.js` (lists, meaning, scene adjustment, elements) |
| MGME-REF | `src/utils/mgme-reference.js` (chart shape, odds keys, event templates) |
| MGME-ORACLE | `src/utils/mgme-oracle-utils.js` (multi-step cards, event dialog, Dice So Nice timing) |
| MGME-COMMON | `src/utils/mgme-common.js` (table lookup, private rolls) |
| MGME-JOURNAL | `src/utils/mgme-chat-journal.js` (autolog, list tables) |
| MGME-EXTRAS | `src/logic/mgme-chat-extras.js` (export, formatted message, flavored and external tables) |
| MGME-BUILDER | `src/logic/mgme-oracle-builder.js` |
| MGME-CARDS | `src/logic/mgme-cards.js` |
| MGME-PUM | `src/logic/pum-v8-core.js` |
| MGME-SUM | `src/logic/sum-v7-core.js` |
| MGME-GUM | `src/logic/gum-v2-core.js` |
| MGME-PANEL | `src/app/panel-registry.js`, `src/app/panel-base.js` |
| MGME-MACROS | `src/mgme-macros.js`, `packs/mythic-gme-macros.db` |
| MGME-TPL-2E | `template/panel-mythic-gme-2e.hbs` |
| MGME-PACKS | `packs/` (kind and size only) |
| MGME-LANG | `lang/en.json` (setting and button names only) |

All tags point into [saif-ellafi/foundryvtt-mythic-gme](https://github.com/saif-ellafi/foundryvtt-mythic-gme)
at commit `b929b4f`, license CC BY-NC 4.0, distributed with permission of the Mythic author.

Toolkit files read: `src/solo_roll/charts.py`, `src/solo_roll/cli.py`,
`src/solo_roll/harness/registry.py`, `data/charts/mythic-fate.json`, `data/tables/`,
`data/quicksets/`, `skills/mythic-gme/SKILL.md`.
