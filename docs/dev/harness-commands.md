# Commands, Referee tools and messages

## How a command runs

- Every change goes through `Engine.act(command, actor)`, with the actor `player` or `referee` (ADR 0003, ADR 0005). `command.type` names the command.
- A player command whose events hold a wake starts a Referee turn. Any other player command is a quiet direct action.
- The fields of a command are in the doc comment of its module. The tables below name the module.
- The doc comment of `packages/shared/src/protocol.ts` lists the WebSocket messages, both ways.

## Add an engine command

1. Write the handler in a command family, a module under `packages/server/src/commands/` that exports one `CommandFamily`. Give the command and its fields in the doc comment of the module.
2. A new family joins `ENGINE_COMMANDS` in `packages/server/src/engine.ts`.
3. A command that only one actor can send gets an entry in `ACTOR_COMMANDS` of `engine.ts`. With no entry, both actors can send it.
4. A command that the party takes as a whole, which a fallen party cannot take, joins `PARTY_COMMANDS` in `packages/server/src/death.ts`.
5. Add the command to the table below.

## Add a plugin command

1. Register it in the plugin with `registry.addCommand(type, handler, starters, tool)`.
2. The type carries the plugin prefix, such as `ose.start_fight`. The registry refuses a name with another prefix and a name that is already registered (ADR 0016).
3. `starters` names the actors that can send it. The default is both, so a player-only command passes `[PLAYER]`.
4. A command with the Referee in its starters passes a `CommandTool` as `tool`, which makes it a Referee tool (see below).
5. For a button, add an `ActionProvider` with `registry.addActionProvider`. Actions with the same `group.label` show as one menu of the action bar.
6. Add an OSE command to the table below.

## Referee tools

The Referee gets these tools, in this order (`RefereeTools` in `packages/server/src/referee/tools.ts`):

1. `ENGINE_TOOLS` of `referee/tools.ts`.
2. `pass_time` and `set_time` of `referee/time-tools.ts`. A ruleset with no time units gets neither.
3. `resolve_check` of `referee/check-tools.ts`. A campaign with a plugin that answers `check_requested` does not get it.
4. One tool for each plugin command with the Referee in its starters, which `referee/command-tools.ts` makes.

A new engine tool is an `EngineTool` in `ENGINE_TOOLS`. Add its arguments to the table `ARGUMENTS` of `packages/server/test/referee-sdk-values.test.ts`, which checks its schema. `packages/server/test/data/referee-values.json` holds its description, so change that with the tool.

A plugin command tool:

- Its name writes the dot as `-`, such as `ose-monster_action`. The name after the prefix has only lower-case letters, digits and `_`.
- Calling it runs the command as the Referee, with the tool input as the command fields.
- Its `CommandTool` has a `description`, `inputs` (a JSON Schema of type `object` with `properties`, and no property named `type`), and an optional `label` for the chat.
- The registry throws `PluginError` for a missing `CommandTool` and for a bad name.

## Member and item ids

- A command names a party member by its member id, such as `c1` (ADR 0012). `addMember` of `party.ts` gives the id, and `member` looks it up and refuses a name. A procedure input of type `member` takes one.
- A command names an item by its item id, such as `i1` (ADR 0011). `addItem` of `items.ts` gives the id, and `item` looks it up and refuses a name.
- The player changes the items of a sheet with `set_field` on the field `items`, which `itemEdit` of `items.ts` runs.

## Engine commands

The modules are in `packages/server/src/commands/`.

| Command | Who may send it | What it does | Module |
| :--- | :--- | :--- | :--- |
| `move` | both | One step: to an area, or through a link | `moves.ts` |
| `drop` | player | Drops the party token at a point: a step or a route | `drop.ts` |
| `door` | both | A door action on a connection or a link | `doors.ts` |
| `set_field` | both | An edit of a character sheet or the party sheet | `fieldedits.ts` |
| `light` | player | Lights a light source, or changes one that burns | `light.ts` |
| `give` | player | Gives an item or coins to another carrier | `give.ts` |
| `leave_behind` | player | Leaves the body of a dead member behind | `bodies.ts` |
| `take_gear` | player | Takes the items and coins of a body | `bodies.ts` |
| `edit` | both, some changes only the Referee | One change to a member, a foe, or the party's items and coins. `light` uses gear and the turn, except with `correction` | `edits.ts` |
| `set_time` | both | Puts engine time at a value, to fix a mistake | `time.ts` |
| `pass_time` | Referee | Passes story time, as a rest with `rest` | `time.ts` |
| `procedure` | the starters of the procedure | Runs a procedure | `procedures.ts` |
| `propose` | Referee | Proposes a procedure to the player | `proposals.ts` |
| `answer_proposal` | player | Answers a proposal | `proposals.ts` |
| `judgment` | Referee | Raises a judgment call | `judgments.ts` |
| `answer_judgment` | player | Answers a judgment call | `judgments.ts` |
| `make_map` | Referee | Makes a map, by hand or with a generator | `mapmake.ts` |
| `place_party` | Referee | Puts the party in an area of a map | `mapmake.ts` |
| `set_map` | Referee | One change to a map | `mapedits.ts` |
| `token` | Referee | Places, moves or removes a monster or NPC token | `tokens.ts` |
| `resolve_check` | Referee | Resolves a check request that no plugin answers | `checks.ts` |

## OSE commands

The modules are in `plugins/ose/server/`. `openService` of `services.ts` says whether the party's map has an open inn, shop or temple.

| Command | Who may send it | What it does | Module |
| :--- | :--- | :--- | :--- |
| `ose.roll_scores` | player | Rolls the ability scores for the creation form | `character.ts` |
| `ose.start_fight` | both | Starts a fight against monster tokens in the party's area | `combat.ts` |
| `ose.monster_action` | Referee | Takes the turn of a monster that waits for the Referee | `combat.ts` |
| `ose.hold` | player | Ends the party's phase of a fight | `combat.ts` |
| `ose.withdraw` | player | Leaves a fight after one more turn of each monster | `combat.ts` |
| `ose.run` | player | Leaves a fight at once, and each monster attacks | `combat.ts` |
| `ose.monster_hp` | Referee | Changes the hit points that a group keeps after a fight | `kept-hp.ts` |
| `ose.level_up` | player | Gives a member with the XP its next level | `levels.ts` |
| `ose.rest_days` | player | Rests at the inn for a day, or until healed | `services.ts` |
| `ose.visit_temple` | player | Goes to the temple, and wakes the Referee | `services.ts` |
| `ose.buy` | player | Buys from the equipment list at the shop | `services.ts` |
