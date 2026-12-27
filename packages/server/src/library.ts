/**
 * The folder of saved campaigns, ported from `library.py`: list them, create one, open one. Each campaign is a
 * subfolder named by an id made from its name.
 */
import type { CampaignSummary, PluginsByKind, UnreadableCampaign } from '@solo-rpg/shared/protocol'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { CampaignPaths, createCampaign, loadJson, loadState } from './campaign.ts'
import type { Engine } from './engine.ts'
import { openCampaign } from './engine.ts'
import { CampaignFileError, PluginError } from './errors.ts'
import { byCodePoint, checkHashable, pyDict, pyGet, pyPath, pyStr, pyStrip, type PyDict, type PyValue } from './python.ts'
import type { Referee } from './referee/base.ts'
import type { PluginFactory } from './registry.ts'
import type { DiceSource } from './rng.ts'

export const KINDS = ['ruleset', 'module'] as const

/** Builds the Referee for an opened campaign. */
export type RefereeFactory = (engine: Engine, paths: CampaignPaths) => Referee

export interface NewCampaignForm {
  ruleset: unknown
  modules: unknown[]
  premise?: string
}

function listed(id: string, paths: CampaignPaths): CampaignSummary | UnreadableCampaign {
  let name = id
  try {
    const settings = loadJson<{ name?: string; plugins?: string[] }>(paths.settings)
    name = settings.name ?? id
    const state = loadState(paths)
    return { id, name, plugins: [...(settings.plugins ?? [])], members: state.party.members.map((m) => m.name), session: state.session }
  } catch (error) {
    return { id, name, reason: error instanceof Error ? error.message : String(error) }
  }
}

export class Library {
  readonly root: string
  private readonly factories: Record<string, PluginFactory>
  private readonly dice: () => DiceSource
  private readonly refereeFactory: RefereeFactory | null
  private readonly rulesDir: string | null

  /** `dice` gives each campaign that `open` opens its own dice. With no `refereeFactory`, no Referee runs. */
  constructor(
    root: string, factories: Record<string, PluginFactory>, dice: () => DiceSource, refereeFactory: RefereeFactory | null = null,
    rulesDir: string | null = null,
  ) {
    this.root = pyPath(root)
    this.factories = factories
    this.dice = dice
    this.refereeFactory = refereeFactory
    this.rulesDir = rulesDir
  }

  /** The installed plugin names, by kind, without the hidden ones. */
  installed(): PluginsByKind {
    const byKind = pyDict<string[]>(KINDS.map((kind) => [kind, []]))
    for (const name of Object.keys(this.factories).sort(byCodePoint)) {
      const plugin = this.factories[name]!()
      if (plugin.hidden) continue
      if (!Object.hasOwn(byKind, plugin.kind)) byKind[plugin.kind] = []
      byKind[plugin.kind]!.push(name)
    }
    return byKind as unknown as PluginsByKind
  }

  /**
   * Each saved campaign, by folder name. One that cannot be read is an `UnreadableCampaign` with the reason. A missing
   * folder reads as empty.
   */
  campaigns(): (CampaignSummary | UnreadableCampaign)[] {
    const folders = existsSync(this.root) && statSync(this.root).isDirectory() ? readdirSync(this.root).sort(byCodePoint) : []
    return folders
      .map((id) => ({ id, paths: new CampaignPaths(pyPath(this.root, id)) }))
      .filter(({ paths }) => existsSync(paths.settings))
      .map(({ id, paths }) => listed(id, paths))
  }

  /**
   * Create a campaign with an empty party and no map, and return its id. The Referee's opening turn makes the maps.
   * Each plugin must be installed and of the right kind. A hidden plugin counts as installed.
   */
  create(name: string, form: NewCampaignForm): string {
    name = pyStrip(name)
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    if (!id) throw new CampaignFileError('a campaign needs a name')
    const installed = this.installed() as unknown as Record<string, string[]>
    const chosen: [unknown, string][] = [[form.ruleset, 'ruleset'], ...form.modules.map((m): [unknown, string] => [m, 'module'])]
    for (const [plugin, kind] of chosen) {
      checkHashable(plugin)
      const factory = typeof plugin === 'string' ? pyGet(this.factories, plugin) : undefined
      if (factory === undefined || factory().kind !== kind) {
        const offered = (Object.hasOwn(installed, kind) ? installed[kind]! : []).join(', ') || 'none'
        throw new PluginError(`'${pyStr(plugin)}' is not an installed ${kind} (installed: ${offered})`)
      }
    }
    const names = chosen.map(([plugin]) => plugin as string)
    const settings = pyDict<PyDict>()
    for (const plugin of names) {
      for (const [section, values] of Object.entries(this.factories[plugin]!().campaignSettings ?? {})) {
        if (!Object.hasOwn(settings, section)) settings[section] = pyDict()
        for (const [key, value] of Object.entries(values)) settings[section]![key] = value as PyValue
      }
    }
    createCampaign(pyPath(this.root, id), names, { party: [], name, settings, premise: form.premise ?? '' })
    return id
  }

  /** The engine and the Referee of the campaign `id`. Throws `CampaignFileError` for an id that names no campaign. */
  open(id: string): [Engine, Referee | null] {
    const folder = pyPath(this.root, id)
    if (id.includes('/') || id.startsWith('.') || !existsSync(new CampaignPaths(folder).settings)) {
      throw new CampaignFileError(`no campaign '${id}'`)
    }
    const engine = openCampaign(folder, this.dice(), this.factories, this.rulesDir, this.refereeFactory !== null)
    const referee = this.refereeFactory === null ? null : this.refereeFactory(engine, new CampaignPaths(folder))
    return [engine, referee]
  }
}
