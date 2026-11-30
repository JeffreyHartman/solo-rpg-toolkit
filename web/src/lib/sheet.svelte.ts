/** Which character sheet is open over the map, by member name. It is not part of the saved layout. */
export const sheet = $state({ member: null as string | null })

export function openSheet(member: string): void {
  sheet.member = member
}

export function closeSheet(): void {
  sheet.member = null
}
