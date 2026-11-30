# Foundry VTT character sheet and inventory study

Date: 2026-11-29

Ticket: [#62](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/62). It unblocks [#58](https://github.com/JeffreyHartman/solo-rpg-toolkit/issues/58).

Question: how do Foundry VTT and its game systems show a character and that character's gear, and which of those patterns fit this harness?

Sources: the Foundry knowledge base, the dnd5e system repo (branch `6.1.x`, release 6.1.2), the OSE system repo by VTT Red (branch `main`), and the READMEs of four common modules. I read the system source to learn the layout and the data shape. This note copies no code. It quotes no OSE rules text.

## Summary

1. Foundry has no single small character view. The core gives a Token HUD on the map. The systems and modules add the rest: a party sheet with one card per member, item tooltips, and a panel of action buttons.
2. Both systems put gear in one **Inventory tab** of the full sheet. Inside the tab, gear is grouped into sections by item type. Containers show their contents nested under them.
3. A row shows the item image, the name, a few columns (quantity, weight, cost or price), and controls (equip, edit, delete). A click on the name expands a summary in place.
4. An owned item is a copy that lives inside the actor. Quantity, weight, equipped, and container are plain fields on the item.
5. A drag from one actor to another **copies** the item by default. A move needs a modifier key in dnd5e, or a module.
6. Party gear needs a holder. dnd5e has a Group actor with its own inventory. OSE has a party sheet with no inventory. Modules such as Item Piles fill the gap.

## 1. Two views of one character

### Core Foundry

- **Token HUD.** A right click on a token opens a HUD. It has resource bars with inputs, status effects, elevation, target, and a combat toggle. The bar inputs take a number to add or subtract. Source: https://foundryvtt.com/article/tokens/
- **Bars belong to the actor.** The token's Resources tab cannot set bar values, because "those are controlled by the Actor." Source: https://foundryvtt.com/article/tokens/
- **Actors directory.** The sidebar lists actors in folders. The sheet "depends on the system being used." Source: https://foundryvtt.com/article/actors/
- **A player's character.** A user picks one default character in User Configuration, from the actors they can control. Source: https://foundryvtt.com/article/users/
- **Ownership sets what a sheet shows.** None hides the actor. Limited shows "limited (but not full) details" and gives no token control. Observer can open the sheet but change nothing. Owner has full control. Sources: https://foundryvtt.com/article/actors/ and https://foundryvtt.com/article/users/

So the core has a read-only view (Observer) and a reduced view (Limited) of the same sheet. These are permission levels, not a separate small layout.

### dnd5e

- **Group actor, Members tab.** Each member is a card. The card shows the portrait, the name, the classes, a hit point bar with value and max, hit dice, armor class, speed, and three passive skills. A click on the name opens the full sheet. Sources: https://github.com/foundryvtt/dnd5e/blob/6.1.x/templates/actors/group/member.hbs and https://github.com/foundryvtt/dnd5e/blob/6.1.x/module/applications/actor/group-sheet.mjs
- **Group actor, Inventory tab.** A side column lists one small card per member: portrait, name, an encumbrance bar, and coins. The body is the group's own inventory. Source: https://github.com/foundryvtt/dnd5e/blob/6.1.x/templates/actors/group/inventory.hbs
- **Primary party.** A world setting holds one Group actor as the primary party. Awards and currency transfers use it, for example `/award party 500gp`. Sources: https://github.com/foundryvtt/dnd5e/blob/6.1.x/module/data/settings/primary-party-setting.mjs and https://github.com/foundryvtt/dnd5e/wiki/Awards
- **Token HUD.** dnd5e changes only the status icons, to show condition levels. It adds no character fields. Source: https://github.com/foundryvtt/dnd5e/blob/6.1.x/module/applications/hud/token-hud.mjs
- **Edit and Play modes.** The full sheet has two modes. Play mode allows equip and attune. Edit mode changes the data. Source: https://github.com/foundryvtt/dnd5e/releases/tag/release-3.0.0

### OSE system

- **Party sheet.** A button in the Actors sidebar opens a party window. It is an application, not an actor. A character is in the party when a flag on that character is true. Sources: https://github.com/vttred/ose/blob/main/src/module/party/party.js and https://github.com/vttred/ose/blob/main/src/module/helpers-party.js
- **One row per member.** A row shows health, armor class, attack values, movement, encumbrance, and saves. It has buttons to open the full sheet and to remove the member. A drop of an actor or a folder adds members. The sheet also deals XP to the party. Sources: https://github.com/vttred/ose/blob/main/src/templates/apps/party-sheet.html and https://github.com/vttred/ose/blob/main/src/module/party/party-sheet.js
- **Item drops on the party sheet** are marked as work in progress in the source. Source: https://github.com/vttred/ose/blob/main/src/module/party/party-sheet.js

### Modules

- **Token Action HUD Core.** "A repositionable HUD of actions for a selected token." It makes rolls and uses items without the sheet. It needs a companion module per system. It does not edit actor data. Source: https://github.com/Larkinabout/fvtt-token-action-hud-core
- **Party Sheet (EddieDover).** A GM table of actors with their key stats. It is "system agnostic", and a JSON template file defines each system. A click on a portrait opens the sheet. Source: https://github.com/EddieDover/fvtt-party-sheet

## 2. Where the inventory sits

### dnd5e

- The character sheet has tabs: Details, Inventory, Features, Spells, Effects, Biography, and two optional tabs. Source: https://github.com/foundryvtt/dnd5e/blob/6.1.x/module/applications/actor/character-sheet.mjs
- The Inventory tab starts with an encumbrance card and a row of container cards. The item list follows. Source: https://github.com/foundryvtt/dnd5e/blob/6.1.x/templates/actors/tabs/character-inventory.hbs
- **Sections come from item types.** Each item type declares its own inventory section: an id, an order, a label, a group key, and a list of column ids. The sections are weapons, equipment, consumables, tools, and loot, plus a contents section. Sources: https://github.com/foundryvtt/dnd5e/blob/6.1.x/module/data/item/weapon.mjs and https://github.com/foundryvtt/dnd5e/blob/6.1.x/module/applications/actor/api/base-actor-sheet.mjs
- **Columns are descriptors.** Each column has an id, a width, an order, and a priority. Examples are price, weight, quantity, charges, and controls. When the list gets narrow, the sheet hides the columns that no longer fit. Source: https://github.com/foundryvtt/dnd5e/blob/6.1.x/module/applications/components/inventory.mjs
- The tab can be searched, filtered, sorted, and shown grouped or ungrouped. Source: https://github.com/foundryvtt/dnd5e/releases/tag/release-3.0.0
- Coins sit on the actor, not as items. The inventory shows them with the list. Source: https://github.com/foundryvtt/dnd5e/blob/6.1.x/module/applications/actor/api/base-actor-sheet.mjs

### OSE system

- The character sheet has tabs: attributes, abilities, spells (only when spells are on), inventory, and notes. Source: https://github.com/vttred/ose/blob/main/src/templates/actors/character-sheet.html
- The inventory tab has five fixed sections: weapons, armor, containers, miscellaneous items, and treasure. Each section header has an add button for that type. Source: https://github.com/vttred/ose/blob/main/src/templates/actors/partials/character-inventory-tab.html
- A weapon row shows the image, the name, quality tags, and a weight or slot value that depends on the encumbrance setting. Armor rows show the armor class. Each row has equip, edit, and delete controls for the owner. Source: same file.
- A container row lists its contents nested under it. A contained row can show uses left. Source: same file.
- An encumbrance bar sits under the list, with value, max, and breakpoint marks. The world can turn encumbrance off. Source: same file.
- The sheet sorts items into sections in the actor data, not in the template. Source: https://github.com/vttred/ose/blob/main/src/module/actor/character-sheet.js

## 3. The data shape

### Core Foundry

- An Item added to an Actor becomes an embedded document, an Owned Item. It "is separate from the original item." It can be viewed and changed only through the actor's sheet. Source: https://foundryvtt.com/article/items/
- A drop of an item from the Items directory onto a sheet "creates a copy of the item." The system decides which section it goes to. Source: https://foundryvtt.com/article/items/
- The API has `_onDropItem` on the actor sheet as the drop hook. Systems override it. Source: https://foundryvtt.com/api/classes/foundry.applications.sheets.ActorSheetV2.html

### dnd5e physical item fields

All gear types share a physical item template. Source: https://github.com/foundryvtt/dnd5e/blob/6.1.x/module/data/item/templates/physical-item.mjs

- `quantity`: an integer, default 1, minimum 0.
- `weight`: a value and a unit.
- `price`: a value and a currency.
- `container`: the id of the container item. The child points to its parent.
- `rarities`: a set of rarity keys.
- Containers nest at most five deep.

Gear that can be worn adds `equipped`, `attunement`, and `attuned`. Source: https://github.com/foundryvtt/dnd5e/blob/6.1.x/module/data/item/templates/equippable-item.mjs

A container adds a capacity (count, volume, or weight) and has a quantity of exactly 1. Source: https://github.com/foundryvtt/dnd5e/blob/6.1.x/module/data/item/container.mjs

### OSE system item fields

Source: https://github.com/vttred/ose/blob/main/src/module/item/data-model-item.js

- `quantity`: a value and a max. A max above zero shows as uses.
- `weight`, `cost`, `itemslots`: numbers. Totals multiply by quantity.
- `equipped`, `treasure`: booleans. Treasure is a flag on a plain item, not its own type.
- `containerId`: the id of the container item.
- `tags`: a list of tag objects.

A container also keeps `itemIds`, a list of its contents. So the link is stored in both directions, and the sheet must update both. Source: https://github.com/vttred/ose/blob/main/src/module/item/data-model-container.js

### Moving an item to another actor

- **dnd5e.** A drop inside the same actor defaults to move. A drop from another actor defaults to copy. Shift (or the OS key) forces a move. Ctrl or Alt forces a copy. A move creates the item on the target and then deletes it from the source. Sources: https://github.com/foundryvtt/dnd5e/blob/6.1.x/module/applications/actor/api/base-actor-sheet.mjs, https://github.com/foundryvtt/dnd5e/blob/6.1.x/module/applications/api/drag-drop-mixin.mjs, and https://github.com/foundryvtt/dnd5e/blob/6.1.x/module/settings.mjs
- **dnd5e containers.** A container moves with its contents. A move between containers on different actors copies. Source: https://github.com/foundryvtt/dnd5e/releases/tag/release-3.0.0
- **dnd5e Group sheet.** A drop of an item onto a member card creates the item on that member. Source: https://github.com/foundryvtt/dnd5e/blob/6.1.x/module/applications/actor/group-sheet.mjs
- **OSE system.** A drop from another actor creates a copy. The source keeps its item. A drop onto a container row puts the item in that container. Source: https://github.com/vttred/ose/blob/main/src/module/actor/actor-sheet.js

## 4. Party gear

- **dnd5e Group actor.** The group has its own inventory and coins. Its sheet can also show the inventory of a primary vehicle. Source: https://github.com/foundryvtt/dnd5e/blob/6.1.x/module/applications/actor/group-sheet.mjs
- **dnd5e currency.** A coins button sends currency between a group and its members. Source: https://github.com/foundryvtt/dnd5e/releases/tag/release-3.0.0
- **Party Stash module.** It exists because a drag into the Group inventory "left a duplicate behind." It makes drags between the stash and a member move the item. It splits stacks and posts a chat receipt for each transfer. Source: https://github.com/Txpple/fvtt-mod-partystash
- **Party Inventory module.** It lists items that characters carry and have flagged as party items. A scratchpad holds loot that no one carries yet. A drag from the scratchpad onto a character creates the item and removes it from the scratchpad. It also splits coins. Source: https://github.com/teroparvinen/foundry-party-inventory
- **Item Piles module.** A pile is a token that holds items. A vault is a shared grid inventory, with per-player access such as deposit only. It also trades items between two players' characters. It needs a companion module per system. Sources: https://github.com/fantasycalendar/FoundryVTT-ItemPiles, https://github.com/fantasycalendar/FoundryVTT-ItemPiles/blob/master/docs/vaults.md, https://github.com/fantasycalendar/FoundryVTT-ItemPiles/blob/master/docs/trading.md, and https://foundryvtt.com/packages/item-piles
- **OSE system.** It has no party inventory. Its party sheet holds members only.

Three party gear models appear:

1. A party actor that owns items like a character (dnd5e Group, Item Piles vault).
2. A view over items that members carry and flag (Party Inventory).
3. A list of unowned loot that waits for a carrier (Party Inventory scratchpad).

## Fit for this harness

ADR 0009 says plugins describe the sheet as data and the web app draws it with no game code. The dock shows a small read-only character card, and a full sheet opens elsewhere.

Patterns that fit:

- **Sections as data.** dnd5e already describes each inventory section as data: id, order, label, a group key, and column ids. A ruleset plugin can declare the same shape in the registry. OSE would declare weapons, armor, containers, items, and treasure. The web app draws any section list.
- **Columns as data, with priority.** dnd5e columns carry a width and a priority, and narrow lists drop low-priority columns. One list spec can then serve the dock card and the full sheet. The card shows name and quantity. The sheet adds weight and the other columns.
- **A row is a fixed set of existing field types.** Both systems' rows are a name plus scalars (quantity, weight, cost) and one boolean (equipped). These map to the ADR 0009 types `string`, `integer`, and `boolean`. Quantity with a max maps to `track`. A list field whose row is a fixed set of those types covers both systems for phase 2.
- **Container as a field on the row.** dnd5e stores only the child's link to its container. That gives one source of truth. OSE stores it in both directions, and its sheet must keep the two in sync. A single `container` id on the row is the safer save format for phase 3.
- **Treasure as a flag.** OSE marks treasure with a boolean, not a type. A section's group key can match a field value, as dnd5e matches on type.
- **The member card.** The dnd5e member card (portrait, name, class, HP bar, AC, speed) and the OSE party row (health, AC, attack values, movement, encumbrance) are the small read-only view this harness wants in the dock. A plugin can mark which fields go on the card. A click opens the full sheet, as in both systems.
- **Read-only by view, not by field.** Foundry makes a view read-only with ownership levels and dnd5e Play mode, not per field. The dock card can be read-only as a whole. ADR 0005 edit kinds then apply only on the full sheet.
- **Coins apart from items.** dnd5e keeps coins on the actor, not as items. A `group` of named integers in ADR 0009 already fits coins.

Patterns that do not fit:

- **Drawing code per system.** Both systems draw sheets with their own templates and scripts. ADR 0009 rejected this model.
- **Drag to transfer with copy as the default.** A copy duplicates gear, and Party Stash exists to undo that. In this harness the engine owns state. A transfer should be one engine action that moves the item, logged as a card, not a drag that creates and deletes.
- **Party membership as a flag on each character** (OSE). The harness state already holds the party, so it needs no flag.
- **The Token HUD as the small view.** It shows bars and status icons on the map token only. The harness dock is a better home for the card than the map.

Open choices for #58:

- Party gear: a party-level list field (model 1) is the closest to the dnd5e Group inventory and fits ADR 0009 party fields. Model 3 (unowned loot) can be the same list with no carrier.
- Phase 2 can ship name, quantity, and equipped. Weight, slots, and encumbrance can wait for phase 3, as columns the ruleset adds later.
