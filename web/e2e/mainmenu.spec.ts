// The main menu: the New campaign form starts empty each time the screen shows.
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
