import type { Page } from '@playwright/test'
import { enterTable, expect, test } from './fixtures.ts'

const BRANNOC = {
  id: 'c1', name: 'Brannoc', class: 'Fighter', level: 1, hp: { value: 6, max: 6 }, ac_modifier: 4, hit_die: 'd8',
  abilities: { STR: 14, INT: 9, WIS: 10, DEX: 12, CON: 11, CHA: 8 },
  saves: { death: 12, wands: 13, paralysis: 14, breath: 15, spells: 16 },
}

const maps = (page: Page) => page.locator('section.panel[data-panel="maps"]')
const map = (page: Page) => page.getByRole('application', { name: /^Map/ })

/** The party stands in the crypt of the first map, at the stairs down. */
const atTheStairs = (state: Record<string, any>) => {
  state.party.members = [BRANNOC]
  const keep = state.maps['level-1']
  keep.areas.crypt.fog = 'explored'
  Object.assign(keep.tokens.find((t: { kind: string }) => t.kind === 'party'), { area: 'crypt', x: null, y: null })
}

async function openList(page: Page) {
  await page.locator('[data-dock="right"]').getByRole('button', { name: 'Maps', exact: true }).click()
  await expect(maps(page)).toBeVisible()
}

test('the list holds a map after the party goes to it, and marks the active map', async ({ page, launch }) => {
  const harness = await launch({ editState: atTheStairs })
  await page.goto(harness.url)
  await enterTable(page)
  await openList(page)

  await expect(maps(page).locator('[data-map]')).toHaveCount(1)
  await expect(maps(page).getByRole('button', { name: /The Old Keep/ })).toHaveAttribute('aria-current', 'true')
  await expect(maps(page)).not.toContainText('The Undercroft')

  await map(page).getByRole('button', { name: 'stairs down' }).click()
  await expect(maps(page).locator('[data-map]')).toHaveCount(2)
  await expect(maps(page).getByRole('button', { name: /The Undercroft/ })).toHaveAttribute('aria-current', 'true')
  await expect(maps(page).getByRole('button', { name: /The Old Keep/ })).not.toHaveAttribute('aria-current', 'true')
})

test('a map that the Referee set to known is in the list, and a hidden one is not', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => {
      state.party.members = [BRANNOC]
      state.maps['level-2'].fog = 'known'
      state.maps['level-2'].areas.landing.fog = 'known'
      state.maps.cellar = { ...structuredClone(state.maps['level-2']), name: 'The Secret Cellar', fog: 'hidden' }
    },
  })
  await page.goto(harness.url)
  await enterTable(page)
  await openList(page)

  await expect(maps(page).locator('[data-map]')).toHaveCount(2)
  await expect(maps(page)).toContainText('The Undercroft')
  await expect(maps(page)).not.toContainText('Secret Cellar')
})

test('a click shows another map with its fog, no command reaches the engine, and Back to the party returns', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => {
      atTheStairs(state)
      const next = state.maps['level-2']
      next.fog = 'known'
      next.areas.landing.fog = 'explored'
      next.areas.ossuary.fog = 'known'
      // Ids that the first map's actions also use, so a click on this map would reach an action if the view did not hold it back.
      next.areas.hall = { ...structuredClone(next.areas.cistern), name: 'Echo Hall', fog: 'explored' }
      next.links.push({ id: 'crypt-down', area: 'hall', label: 'echo stairs', at: [80, 80], target: { map: 'level-1', area: 'crypt' } })
    },
  })
  const sent: string[] = []
  page.on('websocket', (socket) => socket.on('framesent', (frame) => sent.push(String(frame.payload))))
  await page.goto(harness.url)
  await enterTable(page)
  await openList(page)
  await expect(map(page)).toHaveAttribute('aria-label', 'Map The Old Keep')
  sent.length = 0

  await maps(page).getByRole('button', { name: /The Undercroft/ }).click()
  await expect(map(page)).toHaveAttribute('aria-label', 'Map The Undercroft')
  await expect(map(page).locator('[data-dim="ossuary"]')).toHaveAttribute('data-fog', 'known')
  await expect(map(page).locator('[data-dim="landing"]')).toHaveAttribute('data-fog', 'explored')
  await expect(map(page).locator('[data-token-kind="party"]')).toHaveCount(0)
  await expect(page.locator('.status')).toContainText('The Old Keep')
  await expect(maps(page).getByRole('button', { name: /The Undercroft/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(maps(page).getByRole('button', { name: /The Old Keep/ })).toHaveAttribute('aria-current', 'true')
  await expect(page.getByRole('button', { name: 'Take the stairs down' })).toBeVisible()

  // Nothing on the other map moves the party: not an area, and not a link.
  await map(page).locator('[data-area="hall"]').click({ force: true })
  await map(page).getByRole('button', { name: 'echo stairs' }).click({ force: true })
  await expect(map(page)).toHaveAttribute('aria-label', 'Map The Undercroft')

  await page.getByRole('button', { name: 'Back to the party' }).click()
  await expect(map(page)).toHaveAttribute('aria-label', 'Map The Old Keep')
  await expect(map(page).locator('[data-token-kind="party"]')).toHaveCount(1)
  await expect(page.getByRole('button', { name: 'Back to the party' })).toHaveCount(0)
  // A layout save of the Maps tab that `openList` opened can arrive late, and it is no command.
  expect(sent.filter((frame) => !frame.includes('"type":"set_preferences"'))).toEqual([])
})

test('the party taking a link while the player views another map returns the view to the party', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => {
      atTheStairs(state)
      state.maps['level-2'].fog = 'known'
      state.maps['level-2'].areas.landing.fog = 'known'
    },
  })
  await page.goto(harness.url)
  await enterTable(page)
  await openList(page)
  await maps(page).getByRole('button', { name: /The Undercroft/ }).click()
  await page.getByRole('button', { name: 'Take the stairs down' }).click()
  await expect(page.locator('.status')).toContainText('The Undercroft')
  await expect(map(page)).toHaveAttribute('aria-label', 'Map The Undercroft')
  await expect(page.getByRole('button', { name: 'Back to the party' })).toHaveCount(0)
})

test('a link with a time shows it on the map and in the action, and the party arrives after it', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => {
      atTheStairs(state)
      state.maps['level-1'].links[0].time = 4 * 3600
    },
  })
  await page.goto(harness.url)
  await enterTable(page)
  await expect(map(page).locator('[data-link="crypt-down"]')).toHaveText('stairs down (4 hours)')
  await expect(page.locator('.status')).toContainText('Day 1, turn 1')

  await page.getByRole('button', { name: 'Take the stairs down (4 hours)' }).click()

  await expect(page.getByText('The party travels for 4 hours.')).toBeVisible()
  await expect(page.locator('.status')).toContainText('The Undercroft')
  await expect(page.locator('.status')).toContainText('Day 1, turn 25')
})

test('the party token on another map in view does not lift, and a drag of it sends no drop', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => {
      atTheStairs(state)
      const next = state.maps['level-2']
      next.fog = 'known'
      next.areas.landing.fog = 'explored'
      // A party token on the map in view, so the test can try to drag it.
      next.tokens.push({ ...structuredClone(state.maps['level-1'].tokens.find((t: { kind: string }) => t.kind === 'party')), area: 'landing', x: null, y: null })
    },
  })
  const sent: string[] = []
  page.on('websocket', (socket) => socket.on('framesent', (frame) => sent.push(String(frame.payload))))
  await page.goto(harness.url)
  await enterTable(page)
  await openList(page)
  await maps(page).getByRole('button', { name: /The Undercroft/ }).click()
  await expect(map(page)).toHaveAttribute('aria-label', 'Map The Undercroft')

  const token = map(page).locator('[data-token-kind="party"]')
  await expect(token).toHaveCount(1)
  await expect(token).not.toHaveClass(/\blift\b/)
  const box = (await token.boundingBox())!
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + 80, from.y + 40, { steps: 8 })
  await expect(map(page).locator('[data-carry]')).toHaveCount(0)
  await page.mouse.up()
  expect(sent.filter((f) => f.includes('"drop"'))).toEqual([])
})
