import { enterTable, expect, giveItems, litTorch, test } from './fixtures.ts'

const member = (id: string, name: string) => ({
  id, name, class: 'Fighter', level: 1, hp: { value: 6, max: 6 }, ac_modifier: 4, hit_die: 'd8',
  abilities: { STR: 14, INT: 9, WIS: 10, DEX: 12, CON: 11, CHA: 8 },
  saves: { death: 12, wands: 13, paralysis: 14, breath: 15, spells: 16 },
})

test('the player lights a source, changes its bearer and corrects its time, and none shows a card', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => {
      state.party.members = [member('c1', 'Brannoc'), member('c2', 'Aldo')]
      litTorch(state)
      giveItems(state, 'c2', [['Lantern', 1], ['Oil flask', 1]])
    },
  })
  await page.goto(harness.url)
  await enterTable(page)
  const line = page.getByRole('button', { name: /^light:/ })
  await expect(line).toHaveText('light: torch 6/6 (Brannoc)')
  await expect(page.locator('.status')).toContainText('Day 1, turn 1')

  await line.click()
  const editor = page.getByRole('dialog', { name: 'Light' })
  await expect(editor.getByLabel('New light source')).toHaveValue('torch')
  await editor.getByLabel('New light source').fill('lantern')
  await editor.getByLabel('New light bearer').selectOption('Aldo')
  await editor.getByRole('button', { name: 'Light', exact: true }).click()
  await expect(line).toHaveText('light: torch 6/6 (Brannoc), lantern 24/24 (Aldo)')
  await expect(editor.getByLabel('Light source lantern l2')).toContainText('dungeon turns')
  expect(await editor.getByText('lantern', { exact: true }).evaluate((name) => name.scrollWidth <= name.clientWidth)).toBe(true)

  await editor.getByLabel('torch bearer').selectOption('Aldo')
  await expect(line).toHaveText('light: torch 6/6 (Aldo), lantern 24/24 (Aldo)')
  await expect(page.locator('.card', { hasText: 'Player edit' })).toHaveCount(0)

  await editor.getByLabel('lantern dungeon turns left').fill('20')
  await editor.getByLabel('lantern dungeon turns left').press('Enter')
  await expect(line).toHaveText('light: torch 6/6 (Aldo), lantern 20/24 (Aldo)')
  await expect(page.locator('.card', { hasText: 'Player edit' })).toHaveCount(0)

  await editor.getByRole('button', { name: 'Remove torch' }).click()
  await editor.getByRole('button', { name: 'Remove lantern' }).click()
  await expect(line).toHaveText('light: darkness')
  await expect(page.locator('.card', { hasText: 'Player edit' })).toHaveCount(0)
})

test('lighting a torch lowers its count on the sheet, and with no torch the light line shows why not', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => {
      state.party.members = [member('c1', 'Brannoc'), member('c2', 'Aldo')]
      litTorch(state)
      giveItems(state, 'c1', [['Torch', 3]])
    },
  })
  await page.goto(harness.url)
  await enterTable(page)
  const line = page.getByRole('button', { name: /^light:/ })
  await line.click()
  const editor = page.getByRole('dialog', { name: 'Light' })
  await editor.getByRole('button', { name: 'Light', exact: true }).click()

  await expect(line).toHaveText('light: torch 6/6 (Brannoc), torch 6/6 (Brannoc)')
  await expect(page.locator('.event', { hasText: 'light' })).toHaveText(['Brannoc lights a torch (2 left).'])

  await editor.getByLabel('New light bearer').selectOption('Aldo')
  await editor.getByRole('button', { name: 'Light', exact: true }).click()
  await expect(page.locator('.error')).toHaveText('Aldo carries no torch, and the party gear holds none')
  await expect(line).toHaveText('light: torch 6/6 (Brannoc), torch 6/6 (Brannoc)')

  await page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Brannoc/ }).click()
  await expect(page.getByRole('dialog', { name: 'Brannoc' }).getByLabel('Torch Quantity')).toHaveValue('2')
})

test('on a settlement with no light the light line warns of no darkness', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => {
      state.maps[state.active_map].settlement = true
    },
  })
  await page.goto(harness.url)
  await enterTable(page)

  await expect(page.getByRole('button', { name: /^light:/ })).toHaveText('light: none')
})

test('Escape closes the light editor, and leaves an open character sheet', async ({ page, launch }) => {
  const harness = await launch({ editState: (state) => (state.party.members = [member('c1', 'Brannoc')]) })
  await page.goto(harness.url)
  await enterTable(page)
  await page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Brannoc/ }).click()
  const line = page.getByRole('button', { name: /^light:/ })
  await line.click()
  const editor = page.getByRole('dialog', { name: 'Light' })
  await editor.getByLabel('New light source').focus()

  await page.keyboard.press('Escape')

  await expect(editor).toHaveCount(0)
  await expect(line).toBeFocused()
  await expect(page.getByRole('dialog', { name: 'Brannoc' })).toBeVisible()
})
