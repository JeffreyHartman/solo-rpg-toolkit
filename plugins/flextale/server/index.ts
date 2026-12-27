/**
 * The FlexTale module, ported from `plugins/flextale/__init__.py`: its `dungeon` make procedure rolls a whole
 * level, and as a stocker it rolls what an area holds.
 *
 * The kind of each area of a FlexTale map lives in the plugin-only data of the map, `plugins.flextale.kinds`. The
 * plugin data of a campaign lives in `state.flextale`.
 */
import { BROADCAST } from '../../../packages/server/src/events.ts'
import { pyPath } from '../../../packages/server/src/python.ts'
import type { Plugin, Registry } from '../../../packages/server/src/registry.ts'
import * as checks from './checks.ts'
import * as encounters from './encounters.ts'
import * as layout from './layout.ts'
import * as outcomes from './outcomes.ts'
import { RULES } from './rule-index.ts'
import * as simpleAi from './simple-ai.ts'
import { CONTEXT_FACT, CONTEXTS, DEFAULT_FAMILY, SETTINGS, tableFamilies } from './tabledata.ts'
import * as treasure from './treasure.ts'

export const REFEREE_GUIDE = `## Generator: FlexTale

- Make a dungeon level with \`make_map\`, source \`generator\`, plugin \`flextale\`, procedure \`flextale.dungeon\`. It rolls the whole layout: \`count\` areas (default 12), and with \`down\` a "stairs down" link with no target in the area farthest from the entrance. The result names the entrance area.
- On a map whose stocker is \`flextale\` (the default for a map that FlexTale makes), the engine rolls what an area holds when the party first enters it, on a rest, and on every fourth backtrack; an area that holds monsters gets no rest or backtrack roll. A map you make by hand gets the ruleset as its stocker when the ruleset is one, so name \`flextale\` to have FlexTale stock it. In the state, \`flextale.encounter.rolls\` has the roll of the party's area and of no other area. Describe what it holds: do not add traps, obstacles, secrets or monsters. With no roll there, the area holds nothing more. You get the roll of another area when the party is there, so do not say what that area holds. An outcome with \`hidden: true\` is a secret: describe the area as if it held nothing of the kind, with no hint, until the party finds it. The outcome \`none\` carries the mark too, so do not say that an area is empty or safe.
- An obstacle with status \`open\` waits for a check: propose \`flextale.trap_check\` for the character who faces it. A trap with status \`open\` is hidden, and the check shows it to the player, so propose the check only when the party searches the area or does something that would set the trap off. The engine sets the difficulty from the DC table, the ruleset rolls the check, and the player picks the ability or save.
- In a fight, monsters act through the engine's Simple AI: never decide what a monster does or how much damage it deals. Outside a fight, you play the monsters.
- Treasure comes only from the \`flextale.treasure\` procedure, and the engine puts it into the party gear and coins. The party collects the treasure of a room in that room, and the treasure of a room with monsters unlocks when they are beaten or gone.
`

export class FlextalePlugin implements Plugin {
  readonly name = 'flextale'
  readonly kind = 'module' as const
  private readonly dataDir: string

  /** `dataDir` holds the imported tables. */
  constructor(dataDir: string) {
    this.dataDir = dataDir
  }

  register(registry: Registry): void {
    const dataDir = this.dataDir
    registry.addMakeProcedure(this, 'flextale.dungeon', (request) => layout.makeDungeon(dataDir, request), {
      label: 'Roll a FlexTale dungeon level', params: layout.MAKE_PARAMS,
    })
    registry.addRefereeGuide(REFEREE_GUIDE)
    registry.addRules(RULES)
    outcomes.register(registry)
    checks.register(registry)
    treasure.register(registry, dataDir)
    simpleAi.register(registry, dataDir)
    registry.addStateDefault('flextale', (state) => ({ encounter: encounters.initialEncounter(state) }))
    registry.addPlayerView('flextale', encounters.playerView)
    registry.addRefereeView('flextale', encounters.refereeView)
    registry.addStateNoteSection('flextale.encounter', encounters.stateNoteSection)
    registry.addEvent('flextale.encounter', BROADCAST, 'The encounter roll of an area found what it holds.')
    registry.addTrigger('encounter_ended', encounters.encounterEndTrigger)
    registry.addSetting(SETTINGS, 'difficulty_context', 'Difficulty context', CONTEXTS, 'A')
    registry.addSetting(SETTINGS, 'table_family', 'Table family', tableFamilies(dataDir), DEFAULT_FAMILY)
    registry.addMapFact(
      this, CONTEXT_FACT, null, `The FlexTale difficulty context of the map (${CONTEXTS.join(', ')}), or null for the campaign setting.`,
    )
    registry.addStocker(this, {
      area_revealed: encounters.revealTrigger(dataDir),
      time_passed: encounters.restTrigger(dataDir),
      moved: encounters.backtrackTrigger(dataDir),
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
