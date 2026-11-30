import { enterTable, expect, test } from './fixtures.ts'

const WREN = { name: 'Wren', grit: { value: 3, max: 5 } }
const BRANNOC = {
  name: 'Brannoc', class: 'Fighter', level: 1, hp: { value: 6, max: 6 }, ac: 5, hit_die: 'd8',
  abilities: { STR: 14, INT: 9, WIS: 10, DEX: 12, CON: 11, CHA: 8 },
  saves: { death: 12, wands: 13, paralysis: 14, breath: 15, spells: 16 },
  description: 'A scarred gate guard.',
}

test('the fake test ruleset shows its card and its character sheet with its track', async ({ page, launch }) => {
  const harness = await launch({ ruleset: 'fake', editState: (state) => (state.party.members = [WREN]) })
  await page.goto(harness.url)
  await enterTable(page)

  const card = page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Wren/ })
  await expect(card).toContainText('Grit')
  await expect(card).toContainText('3/5')
  await card.click()

  const sheet = page.getByRole('dialog', { name: 'Wren' })
  await expect(sheet).toBeVisible()
  await expect(sheet.locator('[data-field="grit"]')).toContainText('Grit')
  await expect(sheet.locator('[data-field="grit"] [role="meter"]')).toHaveAttribute('aria-valuenow', '3')
  await expect(sheet.locator('[data-field="grit"]')).toContainText('3/5')
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
})

test('the OSE card shows the card fields and the sheet shows every field', async ({ page, launch }) => {
  const harness = await launch({ editState: (state) => (state.party.members = [BRANNOC]) })
  await page.goto(harness.url)
  await enterTable(page)

  const card = page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Brannoc/ })
  for (const text of ['Fighter', 'Level', 'Hit points', '6/6', 'Armor class', 'STR', '14', 'CHA']) {
    await expect(card).toContainText(text)
  }
  await expect(card).not.toContainText('Saving throw targets')
  await card.click()

  const sheet = page.getByRole('dialog', { name: 'Brannoc' })
  await expect(sheet.locator('[data-field="saves"]')).toContainText('Paralysis')
  await expect(sheet.locator('[data-field="hit_die"]')).toContainText('d8')
  await expect(sheet.locator('[data-field="description"]')).toContainText('A scarred gate guard.')
  await sheet.getByRole('button', { name: 'Close the character sheet' }).click()
  await expect(sheet).toHaveCount(0)
})
