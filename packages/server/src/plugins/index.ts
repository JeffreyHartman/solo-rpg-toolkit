/**
 * The plugins that ship with the toolkit, by the name a `campaign.json` uses, ported from `plugins/__init__.py`.
 * The book importers of the Books screen are #160.
 */
import type { PluginFactory } from '../registry.ts'
import { FakeRuleset } from './fake.ts'
import { FlextalePlugin } from './flextale/index.ts'
import { OsePlugin } from './ose/index.ts'

/**
 * The shipped plugin factories. `flextaleData` is the folder the FlexTale importer wrote, and `oseData` the folder
 * that holds `tables/ose/`, `templates/ose/data` of the checkout. A plugin with `hidden`, such as the fake test
 * ruleset, is left out of the plugin lists of the Main menu (#158).
 */
export function builtinPlugins(flextaleData: string, oseData: string): Record<string, PluginFactory> {
  return {
    ose: () => new OsePlugin(oseData),
    flextale: () => new FlextalePlugin(flextaleData),
    fake: () => new FakeRuleset(),
  }
}
