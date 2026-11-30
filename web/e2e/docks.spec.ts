import type { Page } from '@playwright/test'
import { enterTable, expect, test } from './fixtures.ts'

const dock = (page: Page, side: 'left' | 'right') => page.locator(`[data-dock="${side}"]`)
const tab = (page: Page, side: 'left' | 'right', title: string) =>
  dock(page, side).getByRole('button', { name: title, exact: true })
const panel = (page: Page, id: string) => page.locator(`section.panel[data-panel="${id}"]`)

async function open(page: Page, launch: any) {
  const harness = await launch()
  await page.goto(harness.url)
  await enterTable(page)
  await page.getByText('Gatehouse').first().waitFor()
}

test('a tab click shows its panel, and each side shows one panel', async ({ page, launch }) => {
  await open(page, launch)
  await expect(tab(page, 'left', 'Chat')).toHaveAttribute('aria-pressed', 'true')
  await expect(tab(page, 'right', 'Party')).toHaveAttribute('aria-pressed', 'true')
  await expect(dock(page, 'right').locator('section.panel')).toHaveCount(1)

  await tab(page, 'right', 'Context').click()
  await expect(panel(page, 'context')).toBeVisible()
  await expect(panel(page, 'party')).toHaveCount(0)
  await expect(dock(page, 'right').locator('section.panel')).toHaveCount(1)

  await tab(page, 'right', 'Context').click()
  await expect(dock(page, 'right').locator('section.panel')).toHaveCount(0)
  await expect(tab(page, 'right', 'Context')).toHaveAttribute('aria-pressed', 'false')
})

/** Drags with the mouse in small steps, so the page sees pointer moves the way a hand makes them. */
async function dragTo(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 12 })
  await page.mouse.up()
}

async function centre(locator: ReturnType<Page['locator']>) {
  const box = (await locator.boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

const tabOrder = (page: Page, side: 'left' | 'right') =>
  dock(page, side).locator('[data-tab]').evaluateAll((tabs) => tabs.map((t) => (t as any).dataset.tab))

test('a tab moves to a new place, to the other side, and floats; a floating panel docks again', async ({ page, launch }) => {
  await open(page, launch)
  expect(await tabOrder(page, 'right')).toEqual(['party', 'maps', 'reader', 'context'])

  // Reorder: Context above Party.
  const party = await centre(tab(page, 'right', 'Party'))
  await dragTo(page, await centre(tab(page, 'right', 'Context')), { x: party.x, y: party.y - 10 })
  await expect.poll(() => tabOrder(page, 'right')).toEqual(['context', 'party', 'maps', 'reader'])
  await expect(tab(page, 'right', 'Party')).toHaveAttribute('aria-pressed', 'true')

  // To the other side: the panel opens there.
  await dragTo(page, await centre(tab(page, 'right', 'Party')), await centre(tab(page, 'left', 'Chat')))
  await expect.poll(() => tabOrder(page, 'left')).toEqual(['party', 'chat'])
  await expect(dock(page, 'left').locator('section.panel[data-panel="party"]')).toBeVisible()
  await expect(dock(page, 'right').locator('section.panel')).toHaveCount(0)

  // Onto the map: the panel floats where the tab dropped.
  await dragTo(page, await centre(tab(page, 'left', 'Party')), { x: 640, y: 400 })
  await expect(page.locator('section.panel.floating[data-panel="party"]')).toBeVisible()
  expect(await tabOrder(page, 'left')).toEqual(['chat'])

  // Its header to the right edge: it docks there and opens.
  const header = page.locator('section.panel.floating[data-panel="party"] header h2')
  await dragTo(page, await centre(header), { x: 1278, y: 300 })
  await expect(page.locator('section.panel.floating')).toHaveCount(0)
  expect(await tabOrder(page, 'right')).toEqual(['context', 'maps', 'reader', 'party'])
  await expect(tab(page, 'right', 'Party')).toHaveAttribute('aria-pressed', 'true')

  // A docked panel's header drags it out to float.
  await dragTo(page, await centre(panel(page, 'party').locator('header h2')), { x: 600, y: 300 })
  await expect(page.locator('section.panel.floating[data-panel="party"]')).toBeVisible()
})

test('each side collapses, tabs included, and comes back', async ({ page, launch }) => {
  await open(page, launch)
  await page.getByRole('button', { name: 'Hide the left dock' }).click()
  await expect(dock(page, 'left')).toHaveCount(0)
  await expect(panel(page, 'chat')).toHaveCount(0)
  await page.getByRole('button', { name: 'Hide the right dock' }).click()
  await expect(dock(page, 'right')).toHaveCount(0)

  await page.getByRole('button', { name: 'Show the left dock' }).click()
  await expect(tab(page, 'left', 'Chat')).toHaveAttribute('aria-pressed', 'true')
  await expect(panel(page, 'chat')).toBeVisible()
  await page.getByRole('button', { name: 'Show the right dock' }).click()
  await expect(panel(page, 'party')).toBeVisible()
})

test('a dock resizes by its inner edge, and its content does not clip', async ({ page, launch }) => {
  await open(page, launch)
  const area = dock(page, 'left').locator('section.panel')
  const before = (await area.boundingBox())!.width
  const edge = await centre(dock(page, 'left').getByRole('separator', { name: 'Resize the left dock' }))
  await dragTo(page, edge, { x: edge.x + 150, y: edge.y })
  await expect.poll(async () => (await area.boundingBox())!.width).toBeGreaterThan(before + 140)

  await dragTo(page, { x: edge.x + 150, y: edge.y }, { x: 0, y: edge.y })
  const narrow = (await area.boundingBox())!.width
  expect(narrow).toBeGreaterThanOrEqual(230)
  expect(narrow).toBeLessThan(before)
  const clipped = (locator: ReturnType<Page['locator']>) =>
    locator.evaluate((el) => el.scrollWidth > el.clientWidth + 1)
  expect(await clipped(area.locator('.body'))).toBe(false)

  const right = dock(page, 'right').getByRole('separator', { name: 'Resize the right dock' })
  const r = await centre(right)
  await dragTo(page, r, { x: 1279, y: r.y })
  expect(await clipped(panel(page, 'party').locator('.body'))).toBe(false)
  expect((await panel(page, 'party').boundingBox())!.width).toBeGreaterThanOrEqual(230)
})
