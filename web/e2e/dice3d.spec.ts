import { enterTable, expect, test } from './fixtures.ts'

const BRANNOC = { id: 'c1', name: 'Brannoc', hp: { value: 6, max: 6 }, abilities: { STR: 14, INT: 9, WIS: 10, DEX: 12, CON: 11, CHA: 8 } }

test('with 3D dice on, a roll throws the dice on the dice layer and its card shows after them', async ({ page, launch }) => {
  const harness = await launch({ dice: [9], editState: (state) => (state.party.members = [BRANNOC]) })
  await page.goto(harness.url)
  await enterTable(page)
  await page.getByRole('button', { name: 'Menu', exact: true }).click()
  await expect(page.getByRole('combobox', { name: '3D dice' })).toHaveValue('off')
  await page.getByRole('combobox', { name: '3D dice' }).selectOption('bronze')
  await page.keyboard.press('Escape')

  await page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Brannoc/ }).click()
  await page.getByRole('dialog', { name: 'Brannoc' }).getByRole('button', { name: 'Ability check STR' }).click()
  await page.getByRole('dialog', { name: 'Ability check' }).getByRole('button', { name: 'Roll', exact: true }).click()

  await expect(page.locator('#dice-3d canvas')).toHaveCount(1)
  const card = page.locator('article.card').filter({ hasText: 'Brannoc checks STR' })
  await expect(card.locator('.outcome')).toHaveText('Success', { timeout: 20_000 })
  await expect(page.locator('#dice-3d')).toBeHidden()
})

test('the 3D dice choice stays after a reload', async ({ page, launch }) => {
  const harness = await launch()
  await page.goto(harness.url)
  await enterTable(page)
  await page.getByRole('button', { name: 'Menu', exact: true }).click()
  await page.getByRole('combobox', { name: '3D dice' }).selectOption('dragons')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(600)

  await page.reload()
  await enterTable(page)
  await page.getByRole('button', { name: 'Menu', exact: true }).click()
  await expect(page.getByRole('combobox', { name: '3D dice' })).toHaveValue('dragons')
})
