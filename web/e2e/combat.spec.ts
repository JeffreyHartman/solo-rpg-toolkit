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

test('in a fight the action bar lists the attacks right after Ask the Referee and Roll', async ({ page, launch }) => {
  const harness = await launch({ editState: (state) => { twoGroupFight(state); state.party.members = [{ id: 'c1', name: 'Brannoc', hp: { value: 6, max: 6 }, abilities: { STR: 14 } }] } })
  await page.goto(harness.url)
  await enterTable(page)

  const names = await page.locator('nav.actions').getByRole('button').allInnerTexts()
  const attacks = names.flatMap((name, i) => (/ attacks /.test(name) ? [i] : []))
  expect(attacks.map((i) => names[i])).toEqual(['Brannoc attacks goblin m1 (4 HP)', 'Brannoc attacks ogre m3 (9 HP)'])
  expect(names.slice(2, 4)).toEqual(attacks.map((i) => names[i]))
})
