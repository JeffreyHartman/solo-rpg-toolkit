import type { Page } from '@playwright/test'
import { enterTable, expect, test } from './fixtures.ts'

/** Edits the demo state so that the party stands in a town with a shop, with a road to the dungeon map and back. */
function town(state: Record<string, any>): void {
  const map = state.maps[state.active_map]
  map.settlement = true
  map.stocker = null
  map.areas.gate.features = [{ label: "Marta's store", at: [10, 70], kind: 'shop' }]
  Object.assign(map.links[0], { area: 'gate', at: [10, 80], label: 'road' })
  Object.assign(state.maps['level-2'].links[0], { label: 'road home', target: { map: 'level-1', area: 'gate' } })
}

const dockOf = (page: Page) => page.locator('[data-dock="right"]')
const tabOf = (page: Page, title: string) => dockOf(page).getByRole('button', { name: title, exact: true })

test('the shop panel sells to the chosen buyer in a town with a shop, and it is gone on a dungeon map', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => {
      town(state)
      const [brannoc] = state.party.members
      brannoc.coins = { gp: 12 }
      state.party.members.push({ ...brannoc, id: 'c2', name: 'Aldo', coins: { gp: 1 } })
      state.party.coins = { gp: 3 }
    },
  })
  await page.goto(harness.url)
  await enterTable(page)

  await tabOf(page, 'Shop').click()

  const shop = page.locator('section.panel[data-panel="ose.shop"]')
  const gold = shop.getByLabel('Gold at hand')
  await expect(gold).toHaveText(/Buyer\s*12 gp\s*Party\s*3 gp/)
  await expect(shop.getByRole('table', { name: 'Gear' }).getByRole('row', { name: 'Torch' })).toContainText('×6')
  // A demo campaign uses the ascending AC rule.
  for (const [name, stat] of [['Sword', '1d8'], ['Chainmail', 'AC 14'], ['Shield', '+1 AC']]) {
    await expect(shop.getByRole('row', { name, exact: true })).toContainText(stat!)
  }
  await expect(shop.getByRole('button', { name: 'Buy Two-handed sword' })).toBeEnabled()
  await expect(shop.getByRole('button', { name: 'Buy Leather armour' })).toBeDisabled()

  await shop.getByRole('button', { name: 'Buy Sword', exact: true }).click()

  await expect(gold).toHaveText(/Buyer\s*2 gp\s*Party\s*3 gp/)
  await expect(page.locator('.card', { hasText: 'Brannoc buys 1 × sword for 10 gp. Brannoc equips it.' })).toBeVisible()
  await expect(shop.getByRole('button', { name: 'Buy Two-handed sword' })).toBeDisabled()

  await shop.getByRole('combobox', { name: 'Buyer' }).selectOption('Aldo')
  await expect(gold).toHaveText(/Buyer\s*1 gp\s*Party\s*3 gp/)
  await shop.getByRole('button', { name: 'Buy Torch' }).click()
  await expect(page.locator('.card', { hasText: 'Aldo buys 6 × torch for 1 gp.' })).toBeVisible()

  await tabOf(page, 'Party').click()
  await page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Brannoc/ }).click()
  await expect(page.getByRole('dialog', { name: 'Brannoc' }).getByLabel('Sword Quantity')).toHaveValue('1')
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'Take the road' }).click()

  await expect(page.locator('.status')).toContainText('The Undercroft')
  await expect(tabOf(page, 'Shop')).toHaveCount(0)
})

test('while the shop is closed the dock shows its first panel, and the Shop panel comes back unless the player chose another', async ({ page, launch }) => {
  const harness = await launch({ editState: town })
  await page.goto(harness.url)
  await enterTable(page)
  const panel = dockOf(page).locator('section.panel')
  const leave = () => page.getByRole('button', { name: 'Take the road', exact: true }).click()
  const comeBack = () => page.getByRole('button', { name: 'Take the road home' }).click()
  await tabOf(page, 'Shop').click()

  await leave()
  await expect(panel).toHaveAttribute('data-panel', 'party')
  await expect(tabOf(page, 'Party')).toHaveAttribute('aria-pressed', 'true')
  await comeBack()
  await expect(panel).toHaveAttribute('data-panel', 'ose.shop')

  await dockOf(page).getByRole('button', { name: 'Hide the right dock' }).click()
  await leave()
  await expect(page.locator('.status')).toContainText('The Undercroft')
  await expect(dockOf(page)).toHaveCount(0)
  await page.getByRole('button', { name: 'Show the right dock' }).click()
  await expect(panel).toHaveAttribute('data-panel', 'party')

  await panel.getByRole('button', { name: 'Close Party' }).click()
  await expect(panel).toHaveCount(0)
  await comeBack()
  await expect(tabOf(page, 'Shop')).toHaveAttribute('aria-pressed', 'false')
  await expect(panel).toHaveCount(0)

  await tabOf(page, 'Shop').click()
  await leave()
  await tabOf(page, 'Maps').click()
  await comeBack()
  await expect(tabOf(page, 'Shop')).toBeVisible()
  await expect(panel).toHaveAttribute('data-panel', 'maps')
})
