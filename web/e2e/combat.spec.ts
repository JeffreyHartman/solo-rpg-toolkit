import type { Page } from '@playwright/test'
import { enterTable, expect, test } from './fixtures.ts'
import { twoGroupFight } from './data/fights.ts'

const panel = (page: Page) => page.locator('.panel.combat')
const token = (page: Page, id: string) => page.getByRole('application', { name: /^Map/ }).locator(`[data-token="${id}"]`)

test('the combat panel draws each row from the engine frame and the ruleset columns', async ({ page, launch }) => {
  const harness = await launch({ editState: twoGroupFight })
  await page.goto(harness.url)
  await enterTable(page)

  await expect(panel(page)).toContainText('round 1 · party acts')
  await expect(panel(page).locator('[data-row="m1"]')).toContainText('goblin m1 · HP 4/4 · Status alive')
  await expect(panel(page).locator('[data-row="m2"]')).toHaveClass(/gone/)
  await expect(panel(page).locator('[data-row="m3"]')).toContainText('HP 9/12')
})

test('a hover on a row lights up its group token on the map', async ({ page, launch }) => {
  const harness = await launch({ editState: twoGroupFight })
  await page.goto(harness.url)
  await enterTable(page)

  await panel(page).locator('[data-row="m3"]').hover()
  await expect(token(page, 'monster-2')).toHaveClass(/lit/)
  await expect(token(page, 'monster-1')).not.toHaveClass(/lit/)

  await panel(page).locator('[data-row="m1"]').hover()
  await expect(token(page, 'monster-1')).toHaveClass(/lit/)
  await expect(token(page, 'monster-2')).not.toHaveClass(/lit/)
})
