import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { chooseTheme, enterTable, expect, mapOption, test } from './fixtures.ts'

const themeOf = (page: Page) => page.evaluate(() => (globalThis as any).document.documentElement.dataset.theme)
const variable = (page: Page, name: string) =>
  page.evaluate((n) => (globalThis as any).getComputedStyle((globalThis as any).document.documentElement).getPropertyValue(n).trim(), name)
/** The saved preferences, or an empty object until the server has written the file. */
const saved = (campaign: string) => {
  const file = join(campaign, 'preferences.json')
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
}

async function openTable(page: Page, url: string) {
  await page.goto(url)
  await enterTable(page)
  await page.getByText('Gatehouse').first().waitFor()
}

test('the theme menu offers three themes, and each one changes the panels and the map', async ({ page, launch }) => {
  const harness = await launch()
  await openTable(page, harness.url)
  await page.getByRole('button', { name: 'Menu', exact: true }).click()
  const menu = page.getByRole('combobox', { name: 'Theme' })
  await expect(menu.locator('option')).toHaveText(['Lantern', 'Survey ink', 'Cyanotype'])

  const seen: Record<string, { page: string; map: string; panel: string }> = {}
  for (const theme of ['lantern', 'survey', 'cyanotype']) {
    await menu.selectOption(theme)
    expect(await themeOf(page)).toBe(theme)
    seen[theme] = {
      page: await variable(page, '--page'),
      map: await page.locator('svg').first().evaluate((svg) => (globalThis as any).getComputedStyle(svg).backgroundColor),
      panel: await page.locator('[data-dock="left"] section.panel').first().evaluate((el) => (globalThis as any).getComputedStyle(el).fontFamily),
    }
  }
  const values = Object.values(seen)
  for (const key of ['page', 'map', 'panel'] as const) expect(new Set(values.map((v) => v[key])).size).toBe(3)
})

test('after a reload the layout, the display options, and the theme are as the player left them', async ({ page, launch }) => {
  const harness = await launch()
  await openTable(page, harness.url)
  await chooseTheme(page, 'cyanotype')
  await (await mapOption(page, 'Numbered key')).check()
  await (await mapOption(page, 'Area names')).uncheck()
  await page.getByRole('button', { name: 'Float Party' }).click()
  await page.locator('[data-tab="context"]').click()
  await expect.poll(() => saved(harness.campaign).theme).toBe('cyanotype')
  await expect.poll(() => saved(harness.campaign).layout?.floating.map((f: any) => f.id)).toEqual(['party'])
  await expect.poll(() => saved(harness.campaign).map_options).toEqual({ names: false, key: true, hover: true, doorIcons: false })

  await openTable(page, harness.url)

  expect(await themeOf(page)).toBe('cyanotype')
  // The floating Party panel covers the button, so it opens from the keyboard.
  await page.getByRole('button', { name: 'Menu', exact: true }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('combobox', { name: 'Theme' })).toHaveValue('cyanotype')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Map options' }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('checkbox', { name: 'Numbered key' })).toBeChecked()
  await expect(page.getByRole('checkbox', { name: 'Area names' })).not.toBeChecked()
  await expect(page.locator('section.panel[data-panel="party"]')).toBeVisible()
  await expect(page.locator('[data-dock="right"] section.panel[data-panel="context"]')).toBeVisible()
})

test('the snap to grid of the active map is saved for that map and stays after a reload', async ({ page, launch }) => {
  const harness = await launch()
  await openTable(page, harness.url)
  const snap = (await mapOption(page, 'Snap to grid'))
  await expect(snap).toBeChecked()

  await snap.uncheck()
  await expect.poll(() => Object.values(saved(harness.campaign).map_snap ?? {})).toEqual([false])

  await openTable(page, harness.url)
  await expect((await mapOption(page, 'Snap to grid'))).not.toBeChecked()
})
