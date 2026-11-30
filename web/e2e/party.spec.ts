import { enterTable, expect, test } from './fixtures.ts'

const withGear = (state: Record<string, any>) => {
  state.party.members = [{ name: 'Brannoc', hp: { value: 6, max: 6 } }]
  state.party.coins = { cp: 0, sp: 12, ep: 0, gp: 40, pp: 0 }
  state.party.gear = [{ name: 'Agate', quantity: 2 }, { name: 'Silver chalice', quantity: 1 }]
}

test('the party card shows the coins and the item count, and opens the party sheet', async ({ page, launch }) => {
  const harness = await launch({ editState: withGear })
  await page.goto(harness.url)
  await enterTable(page)

  const card = page.getByTestId('party-card')
  await expect(card.getByTestId('party-coins')).toHaveText(/12 sp\s*40 gp/)
  await expect(card.getByTestId('party-items')).toHaveText('3')
  await card.click()

  const sheet = page.getByRole('dialog', { name: 'Party' })
  await expect(sheet.locator('section[data-field="gear"]').getByLabel('Agate Quantity')).toHaveValue('2')
  await expect(sheet.getByLabel('Coins Gold')).toHaveValue('40')
  await sheet.getByRole('button', { name: 'Close the party sheet' }).click()
  await expect(sheet).toHaveCount(0)
})

test('the player edits a coin and a gear row on the party sheet, each with a Player edit card', async ({ page, launch }) => {
  const harness = await launch({ editState: withGear })
  await page.goto(harness.url)
  await enterTable(page)
  await page.getByTestId('party-card').click()
  const sheet = page.getByRole('dialog', { name: 'Party' })

  await sheet.getByLabel('Coins Gold').fill('55')
  await sheet.getByLabel('Coins Gold').press('Enter')
  await expect(page.locator('.card', { hasText: 'Player edit' }).filter({ hasText: 'Party: Coins Gold 40 → 55' })).toBeVisible()
  await expect(page.getByTestId('party-coins')).toContainText('55 gp')

  await sheet.getByLabel('Agate Quantity').fill('5')
  await sheet.getByLabel('Agate Quantity').press('Enter')
  await expect(page.locator('.card', { hasText: 'Party: Party gear Agate Quantity 2 → 5' })).toBeVisible()
  await expect(page.getByTestId('party-items')).toHaveText('6')
})
