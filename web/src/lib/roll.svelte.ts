/** The roll form open over the map: a procedure from the menu or a roll button, with the inputs it fills in. */
export const roll = $state({
  procedure: null as string | null,
  filled: {} as Record<string, string | number>,
  menuOpen: false,
})

export function openRoll(procedure: string, filled: Record<string, string | number> = {}): void {
  roll.procedure = procedure
  roll.filled = filled
  roll.menuOpen = false
}

export function closeRoll(): void {
  roll.procedure = null
  roll.filled = {}
}
