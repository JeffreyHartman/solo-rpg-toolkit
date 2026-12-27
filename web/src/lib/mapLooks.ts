// The look of each terrain tag and the icon of each feature kind that the styled map render knows.

export type Pattern = 'flag' | 'speckle' | 'ripple' | 'tuft' | 'hatch' | 'plank'

/** `wall`: the area draws a wall along its outline. The fill comes from `--map-<look>` in the theme. */
export interface Look {
  look: string
  wall: boolean
  pattern?: Pattern
}

const LOOKS: Record<string, Omit<Look, 'look'>> = {
  floor: { wall: true },
  stone: { wall: true, pattern: 'flag' },
  cavern: { wall: true, pattern: 'speckle' },
  wood: { wall: true, pattern: 'plank' },
  water: { wall: false, pattern: 'ripple' },
  grass: { wall: false, pattern: 'tuft' },
  rock: { wall: false, pattern: 'hatch' },
  chasm: { wall: false },
}

const ALIASES: Record<string, string> = { sea: 'water', pool: 'water', deck: 'wood', cave: 'cavern', meadow: 'grass' }

/** The look of a terrain tag; an unknown tag or no tag draws as plain floor. */
export function lookOf(terrain: string | undefined): Look {
  const name = terrain ? (ALIASES[terrain] ?? terrain) : 'floor'
  return name in LOOKS ? { look: name, ...LOOKS[name] } : { look: 'floor', ...LOOKS.floor }
}

export const FEATURE_KINDS = ['pillar', 'statue', 'altar', 'chest', 'well', 'fire', 'tree', 'pit', 'stairs', 'shop', 'inn', 'temple'] as const
export type FeatureIcon = (typeof FEATURE_KINDS)[number] | 'mark'

/** The icon of a feature kind; an unknown kind or no kind draws as a plain mark. */
export function iconOf(kind: string | undefined): FeatureIcon {
  return (FEATURE_KINDS as readonly string[]).includes(kind ?? '') ? (kind as FeatureIcon) : 'mark'
}
