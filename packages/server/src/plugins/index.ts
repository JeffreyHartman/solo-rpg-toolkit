/** The plugins and the book importers that ship with the toolkit, ported from `plugins/__init__.py`. */
import type { BookImporter } from '../books.ts'
import { FlextaleImporter } from '../flextale-books.ts'
import { ADVANCED, CLASSIC, OseImporter, TOMES_ROW } from '../ose-import/importer.ts'
import { TOMES } from '../ose-import/spec.ts'
import type { PluginFactory } from '../registry.ts'
import { FakeImporter, FakeRuleset } from './fake.ts'
import { FlextalePlugin } from '../../../../plugins/flextale/server/index.ts'
import { MythicPlugin } from '../../../../plugins/mythic/server/index.ts'
import { OsePlugin } from '../../../../plugins/ose/server/index.ts'

/**
 * The shipped plugin factories. `flextaleData` is the folder the FlexTale importer wrote, `oseData` the folder
 * that holds `tables/ose/`, `templates/ose/data` of the checkout, `mythicData` the folder that holds
 * `charts/mythic-fate.json`, `data` of the checkout, `mythicText` the Mythic bundled rule text, `plugins/mythic/rules` of
 * the checkout, and `rulesDir` the rules library. A plugin with `hidden`, such as the fake test ruleset, is left out of the
 * plugin lists of the Main menu.
 */
export function builtinPlugins(
  flextaleData: string, oseData: string, mythicData: string, mythicText: string, rulesDir: string,
): Record<string, PluginFactory> {
  return {
    ose: () => new OsePlugin(oseData, rulesDir),
    flextale: () => new FlextalePlugin(flextaleData),
    mythic: () => new MythicPlugin(mythicData, mythicText),
    fake: () => new FakeRuleset(),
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
    ['ose-tomes', new OseImporter(TOMES_ROW, TOMES, rulesDir)],
    ['flextale', new FlextaleImporter(flextaleData)],
    ['fake', new FakeImporter(rulesDir)],
  ])
}
