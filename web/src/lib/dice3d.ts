/**
 * The 3D dice: a full-screen layer where the dice of a mechanics card roll and land on the numbers that the engine
 * already rolled. The library loads on the first roll.
 */
import type { MechanicsCard } from '@solo-rpg/shared/protocol'

interface Box {
  initialize(): Promise<void>
  roll(notation: string): Promise<unknown>
  updateConfig(config: Record<string, unknown>): Promise<void>
  clearDice(): void
}

/** The color sets of the dice menu, by the library's id. */
export const DICE_SETS = [
  { id: 'bronze', name: 'Bronze' },
  { id: 'white', name: 'White' },
  { id: 'black', name: 'Black' },
  { id: 'bloodmoon', name: 'Blood moon' },
  { id: 'dragons', name: 'Dragons' },
  { id: 'astralsea', name: 'Astral sea' },
]

const FACES = new Set([4, 6, 8, 10, 12, 20])
/** How long the dice stay on the table after they stop. */
const SHOW_AFTER_MS = 700
/** The longest a throw may hold the chat, in case the library never resolves. */
const ROLL_LIMIT_MS = 10_000

let loading: Promise<Box> | null = null
let layer: HTMLDivElement | null = null
let colorset = ''

/**
 * The forced-result notation of the library for the dice of `cards`, for example `1d20+1d8@17,5`, or null when no
 * card has dice the library can throw. A card it cannot throw, such as a d3, or "3d6 x6" whose rolls are sums over
 * the faces, is left out.
 */
export function notation(cards: MechanicsCard[]): string | null {
  const groups: string[] = []
  const results: number[] = []
  for (const card of cards) {
    const faces = Number(/d(\d+)/.exec(card.dice ?? '')?.[1] ?? 0)
    if (!FACES.has(faces) || !card.rolls.length || card.rolls.some((r) => !Number.isInteger(r) || r < 1 || r > faces)) continue
    groups.push(`${card.rolls.length}d${faces}`)
    results.push(...card.rolls)
  }
  return groups.length ? `${groups.join('+')}@${results.join(',')}` : null
}

async function ready(wanted: string): Promise<Box> {
  loading ??= load(wanted).catch((error) => {
    loading = null
    throw error
  })
  const box = await loading
  if (wanted !== colorset) {
    colorset = wanted
    await box.updateConfig({ theme_colorset: wanted })
  }
  return box
}

async function load(wanted: string): Promise<Box> {
  if (!layer) {
    layer = document.createElement('div')
    layer.id = 'dice-3d'
    Object.assign(layer.style, { position: 'fixed', inset: '0', zIndex: '50', pointerEvents: 'none' })
    document.body.append(layer)
  }
  // The library sizes its canvas from the layer, so the layer shows before the library starts.
  layer.style.display = 'block'
  // A setup that failed before may have left its canvas here.
  layer.replaceChildren()
  const { default: DiceBox } = await import('@3d-dice/dice-box-threejs')
  colorset = wanted
  const made = new DiceBox('#dice-3d', {
    assetPath: '/dice/', theme_colorset: wanted, theme_surface: 'green-felt', sounds: true, volume: 40,
    shadows: true, theme_material: 'glass', gravity_multiplier: 400, baseScale: 90, strength: 1.2,
  }) as unknown as Box
  await made.initialize()
  return made
}

function hide(): void {
  if (layer) layer.style.display = 'none'
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Throws the dice of `cards` together in the color set `wanted`, and resolves when they have landed. They leave the
 * table when `signal` aborts, also in the middle of the throw. A failure throws nothing.
 */
export async function roll3d(cards: MechanicsCard[], wanted: string, signal: AbortSignal): Promise<void> {
  const dice = notation(cards)
  if (!dice) return
  try {
    const box = await ready(wanted)
    if (signal.aborted) return hide()
    signal.addEventListener('abort', () => {
      box.clearDice()
      hide()
    })
    layer!.style.display = 'block'
    await Promise.race([box.roll(dice), wait(ROLL_LIMIT_MS)])
    await wait(SHOW_AFTER_MS)
  } catch (error) {
    console.warn('The 3D dice could not roll.', error)
    hide()
  }
}
