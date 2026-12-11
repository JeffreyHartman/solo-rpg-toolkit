/**
 * PROTOTYPE (#108), never merge. The chat design on show: `current` is the chat of `main`, and the others are the
 * three designs of the prototype. The URL parameter `?design=<id>` holds the choice, so a reload keeps it. With no
 * parameter the chat of `main` shows, so the browser tests of `main` see what they expect.
 */
export const DESIGNS = [
  { id: 'current', name: 'Current chat', idea: 'The chat as it is on main.' },
  { id: 'ledger', name: 'Ledger', idea: 'A turn reads as rows in a log, and a round is one score table.' },
  { id: 'heraldry', name: 'Heraldry', idea: 'A turn reads as an exchange of cards between two sides.' },
  { id: 'marginalia', name: 'Marginalia', idea: 'A turn reads as a page of story, with the dice as notes under it.' },
] as const

export type DesignId = (typeof DESIGNS)[number]['id']

function fromUrl(): DesignId {
  const asked = new URLSearchParams(location.search).get('design')
  return DESIGNS.find((d) => d.id === asked)?.id ?? 'current'
}

export const design = $state({ id: fromUrl() })

export function setDesign(id: DesignId): void {
  design.id = id
  const url = new URL(location.href)
  url.searchParams.set('design', id)
  history.replaceState(null, '', url)
}

/** Shows the design `step` places after the one on show, and wraps at each end. */
export function cycleDesign(step: number): void {
  const at = DESIGNS.findIndex((d) => d.id === design.id)
  setDesign(DESIGNS[(at + step + DESIGNS.length) % DESIGNS.length].id)
}
