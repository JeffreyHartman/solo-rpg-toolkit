/**
 * PROTOTYPE (#169). The client half of Dice So Nice: it fills `dice.roll` and throws 3D dice that land on the numbers
 * the engine rolled. The 3D library is a raw import, and its full-screen layer goes on `document.body`, both in the
 * open tier (A1). Its textures and sounds come from the plugin's asset folder (G6).
 */
import type { ClientApi, DiceGroup } from '../../plugin-api/api.svelte'

interface Box {
  initialize(): Promise<void>
  roll(notation: string): Promise<unknown>
  updateConfig(config: Record<string, unknown>): Promise<void>
  clearDice(): void
}

const SHOW_AFTER_MS = 700

let box: Box | null = null
let layer: HTMLDivElement | null = null
let colorset = ''

/** `1d20+2d8@20,5,3`: the dice of each group, then every result in order, for the forced roll of the library. */
export function notation(groups: DiceGroup[]): string {
  const dice = groups.map((g) => `${g.results.length}d${g.faces}`).join('+')
  return `${dice}@${groups.flatMap((g) => g.results).join(',')}`
}

async function ready(api: ClientApi): Promise<Box> {
  const wanted = api.setting('dice_so_nice', 'colorset') ?? 'bronze'
  if (box) {
    if (wanted !== colorset) {
      colorset = wanted
      await box.updateConfig({ theme_colorset: wanted })
    }
    return box
  }
  layer = document.createElement('div')
  layer.id = 'dice-so-nice'
  Object.assign(layer.style, { position: 'fixed', inset: '0', zIndex: '50', pointerEvents: 'none', display: 'none' })
  document.body.append(layer)
  api.openTier('document.body.append(full-screen layer)')
  const { default: DiceBox } = await import('@3d-dice/dice-box-threejs')
  api.openTier("import('@3d-dice/dice-box-threejs')")
  colorset = wanted
  layer.style.display = 'block'
  const made = new DiceBox('#dice-so-nice', {
    assetPath: api.assets() ?? '/', theme_colorset: wanted, theme_surface: 'green-felt', sounds: true, volume: 40,
    shadows: true, theme_material: 'glass', gravity_multiplier: 400, baseScale: 90, strength: 1.2,
  }) as unknown as Box
  await made.initialize()
  box = made
  return made
}

export function register(api: ClientApi): void {
  api.addDiceRoll(async (card) => {
    if (api.setting('dice_so_nice', 'enabled') === 'off') return
    const dice = await ready(api)
    layer!.style.display = 'block'
    await dice.roll(notation(card.dice_groups))
    await new Promise((resolve) => setTimeout(resolve, SHOW_AFTER_MS))
    dice.clearDice()
    layer!.style.display = 'none'
  })
}
