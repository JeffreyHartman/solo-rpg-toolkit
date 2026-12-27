# Solo RPG Toolkit

Tools for solo tabletop play. A player runs a campaign alone, with procedures and an AI referee in place of a human game master.

## Play

**Harness**:
A virtual tabletop (VTT) for solo play, with an AI Referee: map, chat, and state in one place.
_Avoid_: app, client

**Engine**:
The part of the harness that owns all mechanical state and all dice: HP, position, the map, engine time, and inventory counts. Every player action and Referee action that changes mechanical state goes through it.
_Avoid_: backend, game server

**Engine time**:
The one count of seconds since a campaign started. The engine keeps it, and every plugin reads the same value.
_Avoid_: world time, game time, clock (alone)

**Time unit**:
A named length of engine time that the ruleset declares, for example an OSE dungeon turn of 10 minutes. A ruleset that declares none, such as Ironsworn, never passes engine time.
_Avoid_: turn (alone; a Referee turn is not time), tick

**Campaign**:
One continuous game with its state, journal, and the plugins it uses.
_Avoid_: game, save, world

**Premise**:
One line that says what the first story of a campaign is about, for example "Find the lost bell in the drowned abbey". The player can write it when the campaign is created. If the player leaves it empty, the Referee writes it.
_Avoid_: hook (a hook is a story lead found in play), pitch, prompt

**Party**:
The player characters of a campaign. It can hold one character or several.
_Avoid_: group, team, PC (when it means all of them)

**Character sheet**:
The full view of one party member in the harness: the fields that the ruleset defines, with their values and the member's items. The player opens it from the character card, edits it, and starts checks from it.
_Avoid_: sheet, character panel, stat block

**Character card**:
The small read-only summary of one party member in the dock, for example name, class, HP, and AC. A click opens the character sheet.
_Avoid_: mini sheet, portrait, member card

**Dead character**:
A party member with the `dead` condition. The ruleset's rule for 0 HP decides when a character dies, and the engine then marks it dead. The engine runs no procedure for a dead character, but the Referee can still narrate it and edit it, for example as a ghost.
_Avoid_: down (a character at 0 HP under a rule that allows dying), KO

**Fallen party**:
A party that has members, all of them dead. The harness offers the player a new character or the end of the session, and forces neither. An empty party before character creation is not a fallen party.
_Avoid_: wiped party, game over (play goes on)

**Body**:
The token that a dead character leaves in the area where it died, when a new character joins the party or when the player leaves the body behind. It holds the character as it died, and the dead character stays the carrier of its items until a living member takes them.
_Avoid_: corpse token, grave

**Item**:
One thing, or one stack of the same thing, that a carrier holds, for example a sword, 20 arrows, or an Ironsworn asset. It has a name and a quantity. The ruleset gives it all other details, for example weight, cost, or a damage die.
_Avoid_: gear (when it means one item), object, equipment

**Item kind**:
The sort of an item, for example a weapon, which decides the fields that the ruleset gives it, for example a damage die and whether it is equipped. The ruleset declares its kinds and names one default kind.
_Avoid_: item type, sub-type, category

**Equipment list**:
The ruleset's list of gear, with the kind, the price and the numbers of each piece.
_Avoid_: price list, shop list, catalogue (the engine's function that reads the list)

**AC modifier**:
A number on the character sheet that makes the armour class of one member better, for example for a magic ring, or worse when it is negative, for a curse.
_Avoid_: AC bonus (the bonus of a shield)

**Carrier**:
The party member who holds an item, or the party when no one member holds it.
_Avoid_: owner, holder, bearer (a bearer holds a light source)

**Party gear**:
The coins and items that the party holds and no one member carries, for example treasure that the party found.
_Avoid_: stash, loot, party inventory

**Starting gear**:
The items that a new campaign holds in the party gear, which the ruleset names, for example one unlit torch in OSE.
_Avoid_: starting light, starting equipment

**Party sheet**:
The full view of the party gear. The player opens it from the party card in the dock and edits it there.
_Avoid_: party actor, group sheet

**Track**:
A value between a minimum and a maximum that play moves up and down, for example hit points, Ironsworn momentum, or the Mythic chaos factor.
_Avoid_: bar, meter, resource

**List**:
A named list of short entries that the player and the Referee add to and remove from during play, for example the Mythic threads or the Mythic characters.
_Avoid_: tracker, roster, table (a table is rolled on)

**Session**:
The span of play between two End session actions. It is usually one sitting, but only the player ends it. The harness resumes one Referee conversation for it until End session.
_Avoid_: game night, run, sitting

**Recap**:
The Referee's short retelling of the story so far, at the start of a new session.
_Avoid_: summary, previously-on

**Campaign settings**:
The choices for one campaign that the player can change at any time during play, for example the confirm level of a procedure or who decides a judgment call.
_Avoid_: config, preferences

**Table preferences**:
The panel layout, the display options of the map, and the theme of one campaign. The server saves them in the campaign folder, and a change is not engine state.
_Avoid_: settings, config (campaign settings are the rules choices above)

**Referee**:
The AI role in the harness. It narrates, interprets free text, proposes procedures, and writes records. It changes mechanical state only through the engine.
_Avoid_: GM, DM, narrator, AI

**Procedure**:
A fixed sequence of rule steps that the engine runs, for example an Ironsworn move, a dungeon turn, or a FlexTale room roll. A plugin defines it.
_Avoid_: move (except for Ironsworn moves), routine, flow

**Proposal**:
A procedure with its inputs, offered by the Referee for the player to confirm, change, or reject before the engine runs it.
_Avoid_: suggestion, request

**Confirm level**:
A campaign setting of each procedure. An Auto procedure that the Referee proposes runs at once; a Confirm procedure waits as a proposal for the player.
_Avoid_: approval mode

**Target number**:
The number a roll must meet, for example an ability score, a save, a DC, or an AC. It comes from plugin data when the data exists; otherwise it is a proposal input. Every mechanics card carries a citation.
_Avoid_: difficulty (when it means the number)

**Thief skill**:
What only a thief can try with a roll against the chance of its level, for example to open locks. When the thief cannot judge how well it went, as in moving silently, only the Referee gets the result.
_Avoid_: ability, talent, proficiency

**Outcome**:
One of the named results that the roll of a procedure can get, for example Success or Failure, or the four answers of a Mythic fate check. Each outcome has a tone from the side of the party: good, mixed, or bad.
_Avoid_: result (when it means the band), band, degree of success

**Citation**:
The rule that a mechanics card or the Referee points to: the book, the section, and the pages, or "no page" when the toolkit builds the procedure. A click on it opens the rule text.
_Avoid_: source (when it means the rule), reference

**Rule index**:
The list of rules that a plugin can cite, each with its book, section, and pages. It holds no book text.
_Avoid_: rules list, table of contents

**Rules library**:
The player's own markdown copy of the rule books, one folder for each plugin, on the player's machine. The harness reads rule text from it. It is never in the toolkit or in a campaign.
_Avoid_: rules folder, reference

**Bundled rule text**:
Rule text that a plugin ships in its own folder because the book's license allows it, for example the Mythic 2e pages under CC BY-NC 4.0. The harness reads that plugin's rules from it in place of the rules library.
_Avoid_: built-in rules, shipped library

**Book import**:
The conversion of a book that the player owns into local data that the toolkit reads, for example rule text for the rules library, or FlexTale tables. It needs the player's own copy of the book.
_Avoid_: ingest, extraction (when it means the whole step)

**Tome**:
A one-volume OSE book that holds the text of several booklets, with its own page numbers. The toolkit imports the Advanced Player's Tome and the Classic Fantasy Rules Tome, and the panel reads a rule from a tome only when its booklet is not imported.
_Avoid_: omnibus, compendium

**Books screen**:
The screen where the player picks the PDFs of a book they own on the machine that runs the harness, checks the pick, and starts a book import. It has one row for each importer.
_Avoid_: import page, library screen

**Judgment call**:
A step in a procedure, or in the answer of a plugin to an event, that needs a human decision, for example "does this action mark progress?". The Referee suggests an answer, and the player decides.
_Avoid_: gut call, ruling

**Record**:
A story fact that play established, kept as a markdown note in the campaign vault: an NPC, a place, a thread, a clue, or a session log entry. The Referee and the player write records freely. A new session learns the story from records, not from old chat.
_Avoid_: memory, lore, note (when it means a record)

**Vault**:
The Obsidian folder that holds the records of one campaign. The player can open it in Obsidian outside the harness.
_Avoid_: journal (when it means the folder), notes folder

**Raw log**:
The engine's record of the play of one session as the player saw it: events and chat, in play order. Nobody edits it.
_Avoid_: transcript, session log

**Referee log**:
The engine's record of the hidden events of one session, in play order, in the Referee folder. Nobody edits it.
_Avoid_: secret log, hidden log

**Session note**:
The Referee's short story of one session, written from the raw log at End session, with links to the records.
_Avoid_: summary, write-up (when it means the note)

**Mechanical block**:
The part of a character note that the engine rewrites after every action, between the `%% engine:begin %%` and `%% engine:end %%` markers. It shows the character's mechanical state in Obsidian. The Referee cannot change it.
_Avoid_: stat block (when it means this), character sheet (the view in the harness)

**Referee folder**:
The folder beside the vault, outside it, where the Referee keeps secrets the player has not found. Neither the harness nor Obsidian shows it.
_Avoid_: GM notes, secrets vault

**Map**:
One set of areas, the connections between them, and what the player knows about each one, for example one dungeon level or one town. A campaign holds many maps. Distance and position are narrative unless a ruleset adds tactical movement.
_Avoid_: scene (Mythic GME uses Scene for a narrative unit), dungeon (when it means the map), level

**Active map**:
The map that the party is on now. The harness shows it, and the Referee or a link (for example a staircase) changes it.
_Avoid_: current scene, current level

**Settlement**:
A map where the party is safe, for example a town or a village. No stocker runs on it, and the ruleset's dungeon rules do not apply there.
_Avoid_: town (when it means any settlement), safe zone, base

**Service**:
What a settlement offers the party through a feature of the kind `shop`, `inn` or `temple`, wherever the party stands on that map, for example a rest at the inn.
_Avoid_: facility, building

**Link**:
A way from an area of one map to an area of another map, for example a staircase or a dungeon entrance. A link goes one way. Taking it moves the party to the other map, which becomes the active map.
_Avoid_: portal, exit (when it means a way to another map), teleport

**Link time**:
The engine time that a link takes, for example 4 hours for a road from a town to a dungeon. It passes before the party arrives. Light burns through it, but no stocker runs and the ruleset's dungeon rules do not apply. A link with no link time is instant.
_Avoid_: travel time, trip, journey

**Way**:
A connection or a link out of an area, for example an arch or a staircase. Its name is its label, or else its side of the area, for example "west door". An open way has no door, or an open one.
_Avoid_: exit, carrier (a carrier holds an item)

**Door**:
A door on a connection between two areas, or on a link. It is open, closed, or locked. It can also be secret and it can be trapped. A connection with no door is an open way, for example an arch.
_Avoid_: exit (when it means a door), portal, gate (when it means any door)

**Map fact**:
A value that a map carries and that procedures read, for example the dungeon level or how often wandering monsters come.
_Avoid_: map setting, map property, tag

**Token**:
The mark of the party, a group of monsters, an NPC, or a body on a map. A token stands in one area. The player moves only the party token.
_Avoid_: piece, mini, avatar

**Encounter**:
The time from when the party and a group of monsters meet until the monsters are beaten or gone. It has a distance, a reaction and surprise. A fight is one way that an encounter goes on.
_Avoid_: combat (for an encounter with no fight)

**Stat block**:
The numbers that a monster fights with, for example its AC, hit dice, THAC0 and attacks. They come from the player's own books. A monster with no stat block there fights with generic numbers.
_Avoid_: monster stats, profile

**XP award**:
The moment when the experience points (XP) that the party has earned are shared among the living members: when the party comes to a settlement, and when a session ends.
_Avoid_: XP gain, payout, reward

**House rule**:
A rule of the harness that the book of the ruleset does not give, such as the -4 to hit in darkness. The card or the line that applies it says "house rule".
_Avoid_: homebrew, custom rule, optional rule (the book gives an optional rule)

**Hold**:
To do nothing in one round of a fight. When the player ends the party's turn, each member who has not acted holds.
_Avoid_: pass, wait, skip

**Withdraw**:
To leave a fight after each monster has had one more turn. The party goes through one way out of its area, and the Referee decides whether the monsters follow.
_Avoid_: retreat, fall back

**Run**:
To leave a fight at once, through one way out of the area. Each monster in the fight first gets one attack with a bonus.
_Avoid_: flee (for one of the two; the party flees when it withdraws or runs)

**Step**:
One move of the party token along one connection, or through one link, from the area of the party. Each step emits one `moved` event.
_Avoid_: hop, single move

**Route**:
The steps that the engine runs, in one command, when the player drops the party token on an area that is not next to the party. A route goes through explored areas and passes only open ways. It stops after a step that raises a wake.
_Avoid_: path (when it means a route), travel, auto-move

**Area**:
One place on a map, for example a room, a corridor, or a chasm. The party can stand only in an area that a connection or a link reaches.
_Avoid_: room (when it means any area), node, tile

**Fog**:
What the player knows of each area of a map. An area is hidden (the player sees nothing), known (the player knows that it exists, for example from a rumor), or explored (the party saw it, or the map starts it explored). The area that holds the party is visible.
_Avoid_: vision (a later system that decides what each token sees), reveal state

**Available action**:
An action that the engine offers for the current state, for example "go through the north door". The player can start it with a click. Free text is always available beside it.
_Avoid_: option, command

**Direct action**:
A change that the player makes to their own party through the engine, for example an edit to the character sheet, a move of gear, a check, or a move of the party token. It gets no Referee turn unless it raises a wake.
_Avoid_: manual edit, override

**Referee turn**:
One reply of the Referee: narration, rulings, or moves of the world, after which it waits for the player.
_Avoid_: GM turn, AI turn

**Wake**:
An event that tells the harness that the world must answer, so a Referee turn starts. For example, the party enters an unexplored area, or a wandering-monster check finds a monster.
_Avoid_: trigger (a Trigger is plugin code), interrupt

**Out-of-character message**:
A chat message from the player or the Referee about the game, not inside the fiction, for example the player's interpretation of a meaning roll. The Referee takes an interpretation from the player as a fact of the fiction.
_Avoid_: OOC note (alone), meta message, table talk

**Digest**:
The lines that a Referee turn gets before the player input: one short line for each direct action or other command whose events the Referee did not see, and one for each hidden event. The engine keeps a cursor at the last event that the Referee saw.
_Avoid_: recap (the Referee's retelling at the start of a session), changelog, summary

**Actor**:
Who sends an engine command: the player, from the web app, or the Referee, from a Referee tool. The server sets it, and the client cannot change it.
_Avoid_: user, source

**Starters**:
The actors that can start a procedure or a plugin command. The default is both. A monster action has the Referee only.
_Avoid_: permissions, owner (an owner decides a judgment call)

## Plugins

**Plugin**:
A part of the toolkit that adds rules, content, or tools to the harness. Each plugin is a ruleset or a module. Every plugin ships in the toolkit, and the owner writes it.
_Avoid_: extension, add-on, system

**Plugin prefix**:
The plugin name and a dot at the start of each name that a plugin adds, for example `mythic.fate_check` or the setting `flextale.difficulty_context`. A name with no prefix belongs to the engine.
_Avoid_: namespace, scope

**Plugin data**:
The state that one plugin keeps for a campaign, in one place under the plugin name. Any plugin can read it, and only its own plugin changes it.
_Avoid_: flags, plugin state (alone)

**Trigger**:
Plugin code that the engine runs on a broadcast event, for example the OSE darkness check after each dungeon turn with no light.
_Avoid_: hook, listener

**Responder**:
Plugin code that answers a one-responder event, for example the FlexTale Simple AI that picks the action of a monster. A one-responder event has at most one responder.
_Avoid_: handler, provider

**Engine event**:
A record of one thing in play that the engine keeps in the chat history, for example a step of the party token or a pass of time. Triggers run on it. It is a broadcast event or a one-responder event.
_Avoid_: hook (a hook is a story lead), message (a message goes between the server and the web app)

**Hidden event**:
An engine event that the player must not see, for example the roll of a secret door that the party has not found. The Referee gets its line with the mark "(hidden from the player)".
_Avoid_: secret event, private event

**Plugin event**:
An engine event that one plugin declares, with a name under the plugin prefix, for example `flextale.encounter`. The engine declares every other event.
_Avoid_: custom event

**Broadcast event**:
An engine event that tells what happened. Every trigger on it runs, and an event with no trigger is correct.
_Avoid_: notification, callAll

**One-responder event**:
An engine event that asks for an answer, for example a monster's turn in a fight. Exactly one responder answers it, or the Referee answers it.
_Avoid_: request, question (a question goes to a generator or the Referee)

**Check request**:
A one-responder event, `check_requested`, in which a module asks the ruleset for a check of one member at a difficulty step, for example the FlexTale trap check. The ruleset rolls it in its own terms, and the player picks the ability or save when the check needs one. With no ruleset answer, the engine keeps the request and the Referee resolves it with `resolve_check`. The outcome goes out in `check_resolved`.
_Avoid_: check call, roll request

**Difficulty step**:
How hard a check request is, in words that every ruleset reads: easy, normal, hard, very hard or extreme. The ruleset changes the step to its own terms, for example a d20 modifier in OSE.
_Avoid_: DC (a DC is a number of one ruleset), difficulty class

**Provider setting**:
The campaign setting that picks which plugin, or the Referee, answers a one-responder event that two or more plugins can answer.
_Avoid_: handler, priority

**Ruleset**:
A plugin that holds the mechanics for the player character: stats, checks, combat, rest. A campaign has exactly one.
_Avoid_: system, game system

**Generator**:
A module that holds procedures which make content or answer questions from tables. Mythic GME, FlexTale, and the Ironsworn oracles are generators.
_Avoid_: oracle (when it means the whole plugin), table pack

**Stocker**:
The plugin that makes every encounter roll on a map during play: what a room holds when the party enters it, a rest encounter, and the wandering monster check. A map has zero or one stocker, and the Referee can change it.
_Avoid_: populator, filler, encounter generator

**Module**:
A plugin that is not the ruleset. It can make content from tables, hold an adventure, or add tools such as a quest log, and it can do more than one of these. A campaign has zero or more.
_Avoid_: extension, add-on, generator (when it means any module)

**Adventure**:
A module that holds fixed, authored content, for example a published dungeon with its map and key.
_Avoid_: scenario, module (when it means authored content)

**Mythic scene**:
The Mythic GME unit of story, from Start scene to End scene. A scene check at its start can alter or interrupt it, and the chaos factor can change at its end.
_Avoid_: scene (alone), map (a map is a set of areas)

**Main menu**:
The screen that lists the saved campaigns and holds the form for a new one. A player reaches it when the harness starts, and from the menu button at the table.
_Avoid_: library, landing screen
