/**
 * The plugins that ship with the toolkit, by the name a `campaign.json` uses, ported from `plugins/__init__.py`.
 * The OSE ruleset and the FlexTale generator are stubs that register nothing until #155 and #157 port them, so a
 * campaign that names them still opens. The book importers of the Books screen are #160.
 */
import type { Plugin, PluginFactory, Registry } from '../registry.ts'
import { FakeRuleset } from './fake.ts'

/** A shipped plugin whose behavior is not ported yet: it registers nothing. */
class UnportedPlugin implements Plugin {
  readonly name: string
  readonly kind: 'ruleset' | 'generator' | 'module'

  constructor(name: string, kind: 'ruleset' | 'generator' | 'module') {
    this.name = name
    this.kind = kind
  }

  register(_registry: Registry): void {}
}

/** The shipped plugin factories. A plugin with `hidden`, such as the fake test ruleset, is left out of the plugin
 *  lists of the Main menu (#158). */
export function builtinPlugins(): Record<string, PluginFactory> {
  return {
    ose: () => new UnportedPlugin('ose', 'ruleset'),
    flextale: () => new UnportedPlugin('flextale', 'generator'),
    fake: () => new FakeRuleset(),
  }
}
