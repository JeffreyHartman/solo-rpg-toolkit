# Items are engine records with ruleset data

The engine keeps every item as one record in one list, with an id, a name, a quantity, a kind, ruleset data and a carrier, which is a party member or the party. The ruleset declares the item kinds and their fields, as a Foundry VTT system declares its item sub-types. We depart from Foundry in two places. Foundry core has no quantity, but here the engine owns it, because a generator that does not know the ruleset reports "Agate x2", and a give moves part of a stack. Foundry embeds the items in each actor and moves an item with a copy and a delete, but here one list with a carrier field makes a give one change, so an item cannot exist twice or vanish.

## Considered options

- **Phase 2 party gear (ADR 0009).** The engine owned `party.gear`, a list of `{name, quantity}` rows that no member carried, and OSE declared its own `items` field on each member. We replaced it because no member could carry an item that the engine knew about.
- **A list on each holder, the Foundry model.** `party.items` and `member.items`. A give then takes from one list and adds to the other.
- **Quantity in ruleset data.** Then `gear_found` and a give need a count that only the ruleset can read.
- **Coins as items, as OSE and pf2e do in Foundry.** Then every sum and every give handles one special kind of item.
- **Coins only as a ruleset field.** Then a generator cannot report found coins, because it does not know the ruleset.

## Consequences

- **The record.** An item is `{id, name, quantity, carrier, kind, data}` in `state.items`. The engine gives each item an id such as `i1` and never reuses it. `carrier` is a member id (ADR 0012) or `party`.
- **Kinds.** The ruleset declares its item kinds, each with field specs in the format of ADR 0009, and names one default kind. An item from `gear_found` or from `add_item` gets the default kind with default data. The player or the Referee changes the kind or the data later.
- **No join.** The engine never joins two items. Each add makes a new record, and a quantity of 0 removes the record.
- **Coins.** The engine keeps a `coins` map on the party and on each member, with the denominations that the ruleset names with `setCoins`. A coin that the ruleset does not name becomes an item. A ruleset that names no coins shows no coins group.
- **Found treasure.** The `gear_found` event keeps its name and its shape: `coins` as a map, and `items` as `{name, quantity}`. Its items go to the party.
- **Give.** One `give` command moves an item, `{item, quantity, to}`, or coins, `{coin, amount, to}`. `to` is a member id or `party`. With no quantity, the whole item moves. A part moves as a new record at the receiver, with the same kind and data. A give is a direct action, and it emits `item_given` or `coins_given`.
- **Edits.** The `edit` command `add_item` makes a new record, and `remove_item` takes an item id and a quantity. The `coins` change works on a member too. The engine refuses `add_item` and `remove_item` on a monster.
- **Sheets.** The engine owns the items section and the coins group of each character sheet and of the party sheet. The engine refuses a ruleset field named `items` or `coins`. An item row shows its name and quantity and opens to the fields of its kind. No screen shows an item id.
- **Not in phase 3.** Containers wait for phase 4. Then a carrier can name a container item, with no new record shape. Monsters carry no item records. The light list stays separate from the items, and the use of torches, oil and rations waits for phase 4.
- **OSE.** An OSE `weapon` item has `damage` and `equipped` in its data. An attack reads the damage die from the equipped weapon of the attacker, or uses the default die when no weapon is equipped. `member.weapon` and the OSE `items` field go away.
- **Ironsworn.** Assets are items of an `asset` kind, with quantity 1 and data for abilities and a condition meter. Ironsworn names no coins, so no sheet shows a coins group. Supply is a ruleset track on the party sheet, not an item.
- **ADR 0009.** This ADR replaces its "Party gear" consequence.

## Amendments

- Amended 2026-12-15: a coin give is `{coin, amount, from, to}`. A coin has no record that names its holder, as an item has its carrier, so the command names the giver.
- Amended 2026-12-15: an item kind field takes two keys beyond ADR 0009. `dice: true` on a `string` field holds dice notation such as `1d8`, or nothing, and the engine refuses other text. `one_per_carrier: true` on a `boolean` field lets one item of the kind on each carrier have it: setting it clears it on the others, and a given item arrives with it cleared. OSE marks `damage` and `equipped` with them.
- Amended 2026-12-27: the ruleset can declare an item catalogue with its kinds, a function from an item name to a kind and its data. An item that is added with no kind gets what the catalogue gives for its name, and the default kind only when the catalogue does not know the name. Data that comes with no kind goes over the data of the catalogue, field by field. An item that is added with a kind keeps its kind and data. OSE answers from its equipment list (ADR 0023), so a "Sword" from the character sheet, the Referee or `gear_found` is a weapon with its damage die.
- Amended 2026-12-27: OSE has the kinds `armour`, with `ac` and `worn`, and `shield`, with `bonus` and `worn`. They are two kinds, so that `one_per_carrier` gives each member one worn armour and one worn shield.
- Amended 2026-12-27: a ruleset can use up items when it answers `light_requested`. OSE takes one torch, or one oil flask for a lantern that stays, from the bearer or else from the party gear. Its equipment list says which gear is a light source and which gear feeds one. The Referee's `light` change of the `edit` command uses up the same, and nothing with `correction: true`.
- Amended 2026-12-27: the ruleset names the starting gear of a new campaign with `setStartingGear`, a list of item names. The engine puts one of each in the party gear, with the kind and data of the item catalogue. OSE names one torch.
- Amended 2026-12-27: a third key of an item kind field, `mirrored: {section, key, label, sum}` on an `integer` field, makes the sheet and the shop show `sum` less the value, under another label, while a campaign option is on. The state keeps one form of the number. OSE marks the `ac` of an armour with it for the ascending AC rule.
