import { enterTable, expect, test } from './fixtures.ts'

const BRANNOC = { id: 'c1', name: 'Brannoc', hp: { value: 6, max: 6 }, abilities: { STR: 14, INT: 9, WIS: 10, DEX: 12, CON: 11, CHA: 8 } }

test('a click on an OSE ability score opens the check filled in, and a confirm rolls it', async ({ page, launch }) => {
  const harness = await launch({ dice: [9], editState: (state) => (state.party.members = [BRANNOC]) })
  await page.goto(harness.url)
  await enterTable(page)
  await page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Brannoc/ }).click()

  await page.getByRole('dialog', { name: 'Brannoc' }).getByRole('button', { name: 'Ability check STR' }).click()
  const form = page.getByRole('dialog', { name: 'Ability check' })
  await expect(form.getByLabel('Character').locator('option:checked')).toHaveText('Brannoc')
  await expect(form.getByLabel('Ability')).toHaveValue('STR')
  await form.getByRole('button', { name: 'Roll', exact: true }).click()

  await expect(form).toHaveCount(0)
  const card = page.locator('article.card').filter({ hasText: 'Brannoc checks STR' })
  await expect(card.locator('.outcome')).toHaveText('Success')
  await expect(page.getByRole('dialog', { name: 'Brannoc' })).toBeVisible()
})

test('the menu lists the procedures the player can start and none only the Referee starts', async ({ page, launch }) => {
  const harness = await launch({ editState: (state) => (state.party.members = [BRANNOC]) })
  await page.goto(harness.url)
  await enterTable(page)

  await page.getByRole('button', { name: 'Roll…' }).click()
  const menu = page.getByRole('menu', { name: 'Procedures' })
  await expect(menu.getByRole('menuitem', { name: 'Saving throw' })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: 'Roll initiative' })).toHaveCount(0)

  await menu.getByRole('menuitem', { name: 'Saving throw' }).click()
  await expect(page.getByRole('dialog', { name: 'Saving throw' })).toBeVisible()
})

test('the fake test ruleset gets a roll button from its field spec', async ({ page, launch }) => {
  const harness = await launch({ ruleset: 'fake', dice: [5], editState: (state) => (state.party.members = [{ id: 'c1', name: 'Wren', grit: { value: 3, max: 5 } }]) })
  await page.goto(harness.url)
  await enterTable(page)
  await page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Wren/ }).click()

  await page.getByRole('dialog', { name: 'Wren' }).getByRole('button', { name: 'Push on Grit' }).click()
  const form = page.getByRole('dialog', { name: 'Push on' })
  await expect(form.getByLabel('Character').locator('option:checked')).toHaveText('Wren')
  await form.getByRole('button', { name: 'Roll', exact: true }).click()

  await expect(page.locator('article.card .outcome')).toHaveText('Strong hit')
})

test('the player types the target number of a character whose sheet has no score', async ({ page, launch }) => {
  const harness = await launch({ dice: [9], editState: (state) => (state.party.members = [{ id: 'c1', name: 'Wall', hp: { value: 6, max: 6 } }]) })
  await page.goto(harness.url)
  await enterTable(page)

  await page.getByRole('button', { name: 'Roll…' }).click()
  await page.getByRole('menuitem', { name: 'Ability check' }).click()
  const form = page.getByRole('dialog', { name: 'Ability check' })
  await form.getByLabel('Modifier').fill('1')
  await form.getByLabel('Target number').fill('7')
  await form.getByRole('button', { name: 'Roll', exact: true }).click()

  await expect(form).toHaveCount(0)
  await expect(page.locator('article.card').filter({ hasText: 'Wall checks' })).toContainText('needs 7 or less')
})
