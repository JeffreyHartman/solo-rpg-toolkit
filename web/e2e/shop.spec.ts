import { enterTable, expect, test } from './fixtures.ts'

test('the shop panel sells to the chosen buyer in a town with a shop, and it is gone on a dungeon map', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => {
      const town = state.maps[state.active_map]
      town.settlement = true
      town.stocker = null
      town.areas.gate.features = [{ label: "Marta's store", at: [10, 70], kind: 'shop' }]
      const [brannoc] = state.party.members
      brannoc.coins = { gp: 12 }
      state.party.members.push({ ...brannoc, id: 'c2', name: 'Aldo', coins: { gp: 1 } })
      state.party.coins = { gp: 3 }
      Object.assign(town.links[0], { area: 'gate', at: [10, 80], label: 'road' })
    },
  })
  await page.goto(harness.url)
  await enterTable(page)
  const dock = page.locator('[data-dock="right"]')

  await dock.getByRole('button', { name: 'Shop', exact: true }).click()

  const shop = page.locator('section.panel[data-panel="ose.shop"]')
  const gold = shop.getByLabel('Gold at hand')
  await expect(gold).toHaveText(/Buyer\s*12 gp\s*Party\s*3 gp/)
  await expect(shop.getByRole('table', { name: 'Gear' }).getByRole('row', { name: 'Torch' })).toContainText('×6')
  await expect(shop.getByRole('button', { name: 'Buy Two-handed sword' })).toBeEnabled()
  await expect(shop.getByRole('button', { name: 'Buy Leather armour' })).toBeDisabled()

  await shop.getByRole('button', { name: 'Buy Sword', exact: true }).click()

  await expect(gold).toHaveText(/Buyer\s*2 gp\s*Party\s*3 gp/)
  await expect(page.locator('.card', { hasText: 'Brannoc buys a sword for 10 gp.' })).toBeVisible()
  await expect(shop.getByRole('button', { name: 'Buy Two-handed sword' })).toBeDisabled()

  await shop.getByRole('combobox', { name: 'Buyer' }).selectOption('Aldo')
  await expect(gold).toHaveText(/Buyer\s*1 gp\s*Party\s*3 gp/)
  await shop.getByRole('button', { name: 'Buy Torch' }).click()
  await expect(page.locator('.card', { hasText: 'Aldo buys 6 torches for 1 gp.' })).toBeVisible()

  await dock.getByRole('button', { name: 'Party', exact: true }).click()
  await page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Brannoc/ }).click()
  await expect(page.getByRole('dialog', { name: 'Brannoc' }).getByLabel('Sword Quantity')).toHaveValue('1')
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'Take the road' }).click()

  await expect(page.locator('.status')).toContainText('The Undercroft')
  await expect(dock.getByRole('button', { name: 'Shop', exact: true })).toHaveCount(0)
})
