/** The plugins and the book importers that ship with the toolkit, ported from `plugins/__init__.py`. */
import type { BookImporter } from '../books.ts'
import { FlextaleImporter } from '../flextale-books.ts'
import { ADVANCED, CLASSIC, OseImporter } from '../ose-import/importer.ts'
import type { PluginFactory } from '../registry.ts'
import { FakeImporter, FakeRuleset } from './fake.ts'
import { FlextalePlugin } from './flextale/index.ts'
import { OsePlugin } from './ose/index.ts'
import { ItemPiles } from './prototype/item-piles.ts'
import { CritFumble, MidiQol } from './prototype/midi-qol.ts'
import { CombatNotes, DiceSoNice, MonksCombat, ProtoTools } from './prototype/others.ts'

/**
 * The shipped plugin factories. `flextaleData` is the folder the FlexTale importer wrote, and `oseData` the folder
 * that holds `tables/ose/`, `templates/ose/data` of the checkout. A plugin with `hidden`, such as the fake test
 * ruleset, is left out of the plugin lists of the Main menu.
 */
export function builtinPlugins(flextaleData: string, oseData: string): Record<string, PluginFactory> {
  return {
    ose: () => new OsePlugin(oseData),
    flextale: () => new FlextalePlugin(flextaleData),
    fake: () => new FakeRuleset(),
    item_piles: () => new ItemPiles(),
    midi_qol: () => new MidiQol(),
    crit_fumble: () => new CritFumble(),
    dice_so_nice: () => new DiceSoNice(),
    monks_combat: () => new MonksCombat(),
    combat_notes: () => new CombatNotes(),
    proto_tools: () => new ProtoTools(),
  }
}

/**
 * The book importers of the Books screen, by id, in row order. The OSE ones write to the rules library at `rulesDir`,
 * and the FlexTale one to the data folder `flextaleData`. The hidden `fake` importer has a row only when
 * `solo-harness serve --test-importers` asks for it.
 */
export function builtinImporters(rulesDir: string, flextaleData: string): Map<string, BookImporter> {
  return new Map<string, BookImporter>([
    ['ose-classic', new OseImporter('OSE Classic Fantasy', CLASSIC, rulesDir)],
    ['ose-advanced', new OseImporter('OSE Advanced Fantasy', ADVANCED, rulesDir)],
    ['flextale', new FlextaleImporter(flextaleData)],
    ['fake', new FakeImporter(rulesDir)],
  ])
}
