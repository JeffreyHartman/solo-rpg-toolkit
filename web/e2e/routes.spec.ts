import type { Page } from '@playwright/test'
import { enterTable, expect, test } from './fixtures.ts'

const map = (page: Page) => page.getByRole('application', { name: /^Map/ })

/** The demo map with the hall and the crypt explored, so the open north door makes a route from the gatehouse to the crypt. */
const explored = (state: Record<string, any>) => {
  const areas = state.maps[state.active_map].areas
  areas.hall.fog = 'explored'
  areas.crypt.fog = 'explored'
}

async function centre(page: Page, selector: string): Promise<{ x: number; y: number }> {
  const box = (await map(page).locator(selector).boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

test('a drag of the party token shows the route, and the drop runs it', async ({ page, launch }) => {
  const harness = await launch({ editState: explored, dice: [6, 6, 6, 6] })
  await page.goto(harness.url)
  await enterTable(page)
  await map(page).locator('[data-area="gate"]').waitFor()

  const from = await centre(page, '[data-token="party"]')
  const to = await centre(page, '[data-area="crypt"]')
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 8 })
  await expect(map(page).locator('[data-route="crypt"]')).toHaveCount(1)
  await page.mouse.up()

  await expect(map(page).locator('[data-route]')).toHaveCount(0)
  await expect(page.getByText('The party goes from Gatehouse to Crypt by way of Long Hall.')).toBeVisible()
  await expect(map(page).locator('[data-dim="crypt"]')).toHaveCount(0)
  await expect(map(page).locator('[data-dim="gate"]')).toHaveCount(1)
})

test('a drag onto an area behind a door that looks closed shows the reason of the engine, and the drop shows it as an error', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => {
      explored(state)
      state.maps[state.active_map].areas.cells.fog = 'explored'
    },
    dice: [6, 6, 6, 6],
  })
  await page.goto(harness.url)
  await enterTable(page)
  await map(page).locator('[data-area="gate"]').waitFor()

  const from = await centre(page, '[data-token="party"]')
  const to = await centre(page, '[data-area="cells"]')
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 8 })
  await expect(page.locator('[data-route-refused]')).toHaveText(/iron door is closed/)
  await page.mouse.up()

  await expect(page.getByText(/no open route leads to Cells/).last()).toBeVisible()
  await expect(map(page).locator('[data-dim="gate"]')).toHaveCount(0)
})

/** Level 2 of a FlexTale dungeon from a playtest save, with the party in Area 1. Area 3 is an L shaped hall to the east. */
const level2 = (state: Record<string, any>) => {
  const hidden = (name: string, shape: unknown[]) => ({ name, fog: 'hidden', shape })
  state.maps['level-2'] = {
    name: 'The Warren Depths', source: { kind: 'referee' }, fog: 'known', facts: {}, record: null, stocker: null, plugins: {},
    grid: { type: 'square', size: 10, distance: 10, units: 'ft', snap: true }, background: { kind: 'none' },
    size: [120, 180], ground: 'rock',
    areas: {
      'area-1': { ...hidden('Area 1', [{ rect: [10, 70, 40, 40] }, { rect: [25, 60, 10, 10] }, { rect: [50, 85, 10, 10] }, { rect: [25, 110, 10, 10] }]), fog: 'explored' },
      'area-2': hidden('Area 2', [{ rect: [10, 10, 40, 40] }, { rect: [50, 25, 10, 10] }, { rect: [25, 50, 10, 10] }]),
      'area-3': hidden('Area 3', [{ poly: [[85, 85], [95, 85], [95, 95], [95, 120], [85, 120], [85, 95], [60, 95], [60, 85]] }]),
    },
    connections: [
      { id: 'area-1-area-2', a: 'area-1', b: 'area-2', label: 'north door', door: { state: 'open' } },
      { id: 'area-1-area-3', a: 'area-1', b: 'area-3', label: 'east passage' },
    ],
    links: [],
    tokens: [{ id: 'party', kind: 'party', ref: 'party', area: 'area-1', x: 30, y: 90 }],
  }
  for (const [id, other] of Object.entries<any>(state.maps)) {
    if (id !== 'level-2') other.tokens = other.tokens.filter((t: any) => t.id !== 'party')
  }
  state.active_map = 'level-2'
}

/** The screen point of a point in map units. */
async function onScreen(page: Page, [x, y]: [number, number]): Promise<{ x: number; y: number }> {
  return map(page).locator('[data-view]').evaluate((g, [x, y]) => {
    const p = new (globalThis as any).DOMPoint(x, y).matrixTransform((g as any).getScreenCTM())
    return { x: p.x, y: p.y }
  }, [x, y])
}

async function tokenInArea(page: Page, area: string): Promise<boolean> {
  const circle = map(page).locator('[data-token="party"] circle')
  const at = [Number(await circle.getAttribute('cx')), Number(await circle.getAttribute('cy'))]
  return map(page).locator(`[data-area="${area}"]`).evaluate((path, [x, y]) => (path as any).isPointInFill(new (globalThis as any).DOMPoint(x, y)) as boolean, at)
}

async function openLevel2(page: Page, launch: any) {
  const harness = await launch({ editState: level2, dice: [6, 6, 6, 6] })
  await page.goto(harness.url)
  await enterTable(page)
  await map(page).locator('[data-gap="area-1-area-3"]').waitFor({ state: 'attached' })
}

test('a drop of the party token on the gap toward an unexplored area steps into it, and the token stands inside', async ({ page, launch }) => {
  await openLevel2(page, launch)

  const from = await centre(page, '[data-token="party"]')
  const to = await onScreen(page, [63, 90])
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 8 })
  await page.mouse.up()

  await expect(page.getByText('New area: Area 3.')).toBeVisible()
  await expect(map(page).locator('[data-area="area-3"]')).toHaveCount(1)
  expect(await tokenInArea(page, 'area-3')).toBe(true)
})

test('a click on the gap toward an unexplored area steps into it', async ({ page, launch }) => {
  await openLevel2(page, launch)

  const at = await onScreen(page, [63, 90])
  await page.mouse.click(at.x, at.y)

  await expect(page.getByText('New area: Area 3.')).toBeVisible()
  expect(await tokenInArea(page, 'area-3')).toBe(true)
})
