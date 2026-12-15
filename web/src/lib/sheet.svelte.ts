/** Which sheet is open over the map: a member's character sheet by member id, or the party sheet. It is not part of the saved layout. */
export const sheet = $state({ member: null as string | null, party: false })

export function openSheet(member: string): void {
  sheet.member = member
  sheet.party = false
}

export function openPartySheet(): void {
  sheet.member = null
  sheet.party = true
}

export function closeSheet(): void {
  sheet.member = null
  sheet.party = false
}
