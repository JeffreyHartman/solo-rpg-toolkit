// The main menu: the New campaign form starts empty each time the screen shows.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './fixtures.ts'

test('the new campaign form is empty again after a campaign is created and the player returns to the main menu', async ({ page, launchScripted }) => {
  const harness = await launchScripted({ dice: [], referee: [] })
  await page.goto(harness.url)
  await page.getByLabel('Name', { exact: true }).fill('Drowned Abbey')
  await page.getByLabel('Premise (optional)').fill('Find the lost bell')
  await page.getByRole('button', { name: 'Create' }).click()
  await page.getByRole('heading', { name: 'Drowned Abbey' }).waitFor()

  await page.getByRole('button', { name: 'Main menu' }).click()

  await expect(page.getByRole('heading', { name: 'New campaign' })).toBeVisible()
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('')
  await expect(page.getByLabel('Premise (optional)')).toHaveValue('')
})

test('the main menu asks for one ruleset and any number of modules', async ({ page, launchScripted }) => {
  const harness = await launchScripted({ dice: [], referee: [] })
  await page.goto(harness.url)

  await expect(page.getByRole('combobox', { name: 'Ruleset' })).toHaveValue('ose')
  const modules = page.getByRole('group', { name: 'Modules' })
  await expect(modules.getByRole('checkbox')).toHaveCount(2)
  await modules.getByLabel('flextale').check()
  await modules.getByLabel('mythic').check()
  await page.getByLabel('Name', { exact: true }).fill('Drowned Abbey')
  await page.getByRole('button', { name: 'Create' }).click()
  await page.getByRole('heading', { name: 'Drowned Abbey' }).waitFor()
  await page.getByRole('button', { name: 'Main menu' }).click()

  await expect(page.getByRole('button', { name: /Drowned Abbey/ })).toContainText('ose, flextale, mythic')
  await expect(modules.getByLabel('flextale')).not.toBeChecked()
})

test('a campaign that cannot be read shows the reason and does not hide the others', async ({ page, launchScripted }) => {
  const harness = await launchScripted({ dice: [], referee: [] })
  await page.goto(harness.url)
  for (const name of ['Broken Bell', 'Drowned Abbey']) {
    await page.getByLabel('Name', { exact: true }).fill(name)
    await page.getByRole('button', { name: 'Create' }).click()
    await page.getByRole('heading', { name }).waitFor()
    await page.getByRole('button', { name: 'Main menu' }).click()
    await page.getByRole('button', { name: new RegExp(name) }).waitFor()
  }
  writeFileSync(join(harness.campaigns, 'broken-bell', 'engine', 'state.json'), '{ not json')

  await page.getByRole('button', { name: /Drowned Abbey/ }).click()
  await page.getByRole('button', { name: 'Main menu' }).click()

  await expect(page.getByText(/^Cannot open: invalid JSON in .*state\.json/)).toBeVisible()
  await expect(page.getByText('Broken Bell')).toBeVisible()
  await expect(page.getByRole('button', { name: /Broken Bell/ })).toHaveCount(0)
  await page.getByRole('button', { name: /Drowned Abbey/ }).click()
  await expect(page.getByRole('heading', { name: 'Drowned Abbey' })).toBeVisible()
})
