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
