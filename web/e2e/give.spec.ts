import { enterTable, expect, giveItems, litTorch, test } from './fixtures.ts'

const FIGHTER = {
  class: 'Fighter', level: 1, hp: { value: 6, max: 6 }, ac_modifier: 4, hit_die: 'd8',
  abilities: { STR: 14, INT: 9, WIS: 10, DEX: 12, CON: 11, CHA: 8 },
  saves: { death: 12, wands: 13, paralysis: 14, breath: 15, spells: 16 },
}

test('"Give to..." moves part of a stack to a member, and a whole item to the party with no count asked', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => {
      state.party.members = [{ id: 'c1', name: 'Aldric', ...FIGHTER }, { id: 'c2', name: 'Brena', ...FIGHTER }]
      giveItems(state, 'c1', [['Torch', 6], ['Rope', 1]])
    },
  })
  await page.goto(harness.url)
  await enterTable(page)
  const party = page.locator('section.panel[data-panel="party"]')
  const rows = (sheet: string) => page.getByRole('dialog', { name: sheet }).locator('section[data-field="items"] tbody tr')

  await party.getByRole('button', { name: /Aldric/ }).click()
  const aldric = page.getByRole('dialog', { name: 'Aldric' })
  await aldric.getByRole('button', { name: 'Give Torch to…' }).click()
  await expect(aldric.getByRole('menu', { name: 'Give Torch to' }).getByRole('menuitem')).toHaveText(['The party', 'Brena'])
  await aldric.getByLabel('How many Torch').fill('2')
  await aldric.getByRole('menuitem', { name: 'Brena' }).click()
  await expect(rows('Aldric').getByLabel('Torch Quantity')).toHaveValue('4')

  await aldric.getByRole('button', { name: 'Give Rope to…' }).click()
  await expect(aldric.getByLabel('How many Rope')).toHaveCount(0)
  await aldric.getByRole('menuitem', { name: 'The party' }).click()
  await expect(rows('Aldric')).toHaveCount(1)
  await expect(page.getByTestId('party-items')).toHaveText('1')

  await party.getByRole('button', { name: /Brena/ }).click()
  await expect(rows('Brena')).toHaveCount(1)
  await expect(rows('Brena').getByLabel('Torch Quantity')).toHaveValue('2')
})

test('each character sheet shows its coins, and "Give to..." on the coins line moves an amount of one coin', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => {
      state.party.members = [{ id: 'c1', name: 'Aldric', ...FIGHTER }, { id: 'c2', name: 'Brena', ...FIGHTER }]
      state.party.coins = { cp: 0, sp: 0, ep: 0, gp: 30, pp: 0 }
      litTorch(state)
    },
  })
  await page.goto(harness.url)
  await enterTable(page)
  const party = page.locator('section.panel[data-panel="party"]')

  await party.getByRole('button', { name: /Aldric/ }).click()
  const aldric = page.getByRole('dialog', { name: 'Aldric' })
  await expect(aldric.getByLabel('Coins Gold')).toHaveValue('0')
  await expect(aldric.getByRole('button', { name: 'Give Gold to…' })).toHaveCount(0)
  await aldric.getByRole('button', { name: 'Close the character sheet' }).click()

  await page.getByTestId('party-card').click()
  const sheet = page.getByRole('dialog', { name: 'Party' })
  await expect(sheet.getByRole('button', { name: /^Give .* to…$/ })).toHaveCount(1)
  await sheet.getByRole('button', { name: 'Give Gold to…' }).click()
  await expect(sheet.getByRole('menu', { name: 'Give Gold to' }).getByRole('menuitem')).toHaveText(['Aldric', 'Brena'])
  await sheet.getByLabel('How many Gold').fill('12')
  await sheet.getByRole('menuitem', { name: 'Aldric' }).click()
  await expect(sheet.getByLabel('Coins Gold')).toHaveValue('18')

  await party.getByRole('button', { name: /Aldric/ }).click()
  await expect(aldric.getByLabel('Coins Gold')).toHaveValue('12')
  await aldric.getByRole('button', { name: 'Give Gold to…' }).click()
  await aldric.getByRole('menuitem', { name: 'Brena' }).click()
  await expect(aldric.getByLabel('Coins Gold')).toHaveValue('0')
  await expect(page.getByText('Aldric gave 12 gp to Brena.')).toBeVisible()
})
