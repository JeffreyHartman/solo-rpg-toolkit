/**
 * The FlexTale module, ported from `plugins/flextale/__init__.py`: its `dungeon` make procedure rolls a whole
 * level, and as a stocker it rolls what an area holds.
 *
 * The kind of each area of a FlexTale map lives in the plugin-only data of the map, `plugins.flextale.kinds`.
 */
import { pyPath } from '../../../packages/server/src/python.ts'
import type { Plugin, Registry } from '../../../packages/server/src/registry.ts'
import * as checks from './checks.ts'
import * as encounters from './encounters.ts'
import * as layout from './layout.ts'
import * as outcomes from './outcomes.ts'
import { RULES } from './rule-index.ts'
import * as simpleAi from './simple-ai.ts'
import { CONTEXT_FACT, CONTEXTS } from './tabledata.ts'
import * as treasure from './treasure.ts'

export const REFEREE_GUIDE = `## Generator: FlexTale

- Make a dungeon level with \`make_map\`, source \`generator\`, plugin \`flextale\`, procedure \`dungeon\`. It rolls the whole layout: \`count\` areas (default 12), and with \`down\` a "stairs down" link with no target in the area farthest from the entrance. The result names the entrance area.
- On a map whose stocker is \`flextale\` (the default for a map that FlexTale makes), the engine rolls what an area holds when the party first enters it, on a rest, and on every fourth backtrack. A map you make by hand has no stocker unless you name one. Read \`encounter.current\` in the state and describe exactly that: do not add traps, obstacles, secrets or monsters.
- A trap or obstacle with status \`open\` waits for a check. Propose \`encounter_check\` for the character; the engine sets the target number from the DC table.
- Monsters act through the engine's Simple AI. Never decide what a monster does or how much damage it deals.
- Treasure comes only from the \`treasure\` procedure, and the engine puts it into the party gear and coins.
`

export class FlextalePlugin implements Plugin {
  readonly name = 'flextale'
  readonly kind = 'module' as const
  private readonly dataDir: string
  private readonly ruleset: string

  /** `dataDir` holds the imported tables. `ruleset` is the importer's suffix for per-ruleset tables. */
  constructor(dataDir: string, ruleset = 'osr') {
    this.dataDir = dataDir
    this.ruleset = ruleset
  }

  register(registry: Registry): void {
    const dataDir = this.dataDir
    registry.addMakeProcedure(this, 'dungeon', (request) => layout.makeDungeon(dataDir, request), {
      label: 'Roll a FlexTale dungeon level', params: layout.MAKE_PARAMS,
    })
    registry.addRefereeGuide(REFEREE_GUIDE)
    registry.addRules(RULES)
    outcomes.register(registry)
    checks.register(registry)
    treasure.register(registry, dataDir, this.ruleset)
    simpleAi.register(registry, dataDir)
    registry.addStateDefault('encounter', encounters.initialEncounter)
    registry.addSetting('difficulty', 'context', 'Difficulty context', CONTEXTS, 'A')
    registry.addMapFact(
      this, CONTEXT_FACT, null, `The FlexTale difficulty context of the map (${CONTEXTS.join(', ')}), or null for the campaign setting.`,
    )
    registry.addStocker(this, {
      area_revealed: encounters.revealTrigger(dataDir, this.ruleset),
      turn: encounters.restTrigger(dataDir, this.ruleset),
      moved: encounters.backtrackTrigger(dataDir, this.ruleset),
    })
  }
}

/**
 * The folder the FlexTale importer writes, `default_output_dir` of `flextale_import.py`:
 * `$XDG_DATA_HOME/solo-rpg-toolkit/flextale`, which is `~/.local/share/solo-rpg-toolkit/flextale` by default.
 */
export function defaultDataDir(env: Readonly<Record<string, string | undefined>>, home: string): string {
  const base = env.XDG_DATA_HOME ? env.XDG_DATA_HOME : pyPath(home, '.local', 'share')
  return pyPath(base, 'solo-rpg-toolkit', 'flextale')
}
