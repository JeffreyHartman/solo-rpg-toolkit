// The top bar is slim; the session controls, Settings and the theme are in its menu.
import { enterTable, expect, test } from './fixtures.ts'

test('the top bar shows the menu button, the campaign name and the context reading, and the rest is in the menu', async ({ page, launch }) => {
  const harness = await launch()
  await page.goto(harness.url)
  await enterTable(page)
  await page.getByText('Gatehouse').first().waitFor()

  const bar = page.locator('header.bar')
  await expect(bar.getByRole('button', { name: 'Menu', exact: true })).toBeVisible()
  await expect(bar.getByRole('button', { name: /^Context/ })).toBeVisible()
  await expect(bar.getByRole('button', { name: 'Compact' })).toHaveCount(0)
  await expect(bar.getByRole('combobox')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Campaigns' })).toHaveCount(0)

  await bar.getByRole('button', { name: 'Menu', exact: true }).click()
  const menu = page.getByRole('menu', { name: 'Menu' })
  await expect(menu.getByRole('menuitem')).toHaveText(['Main menu', 'New session', 'End session', 'Compact', 'Settings'])
  await expect(menu.getByRole('combobox', { name: 'Theme' })).toBeVisible()
})

test('the menu closes on Escape and on a click outside, and the arrow keys move through it', async ({ page, launch }) => {
  const harness = await launch()
  await page.goto(harness.url)
  await enterTable(page)
  await page.getByText('Gatehouse').first().waitFor()
  const button = page.getByRole('button', { name: 'Menu', exact: true })
  const menu = page.getByRole('menu', { name: 'Menu' })

  await button.focus()
  await page.keyboard.press('Enter')
  await expect(menu).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: 'Main menu' })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(menu.getByRole('menuitem', { name: 'New session' })).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(menu.getByRole('menuitem', { name: 'Main menu' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(button).toBeFocused()

  await button.click()
  await expect(menu).toBeVisible()
  await page.mouse.click(800, 600)
  await expect(menu).toHaveCount(0)
})

test('Settings opens the settings menu with the Referee model and effort and the FlexTale settings, and Main menu leaves the campaign', async ({ page, launch }) => {
  const harness = await launch()
  await page.goto(harness.url)
  await enterTable(page)
  await page.getByText('Gatehouse').first().waitFor()

  await page.getByRole('button', { name: 'Menu', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Settings' }).click()
  const settings = page.locator('section.settings')
  await expect(settings.getByLabel('Model')).toBeVisible()
  await expect(settings.getByLabel('Effort')).toBeVisible()
  await expect(settings.getByLabel('Difficulty context')).toHaveValue('A')
  await expect(settings.getByLabel('Table family')).toHaveValue('osr')

  await page.getByRole('button', { name: 'Menu', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Main menu' }).click()
  await expect(page.getByRole('heading', { name: 'Open campaign' })).toBeVisible()
})
