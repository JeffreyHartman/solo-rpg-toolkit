import { enterTable, expect, test } from './fixtures.ts'

test('the player sets the time forward and back from the status-line clock', async ({ page, launch }) => {
  const harness = await launch({})
  await page.goto(harness.url)
  await enterTable(page)
  const clock = page.getByRole('button', { name: 'turn 0' })

  await clock.click()
  const editor = page.getByRole('dialog', { name: 'Time' })
  await editor.getByLabel('Time count').fill('14')
  await editor.getByLabel('Time unit').selectOption('dungeon turns')
  await editor.getByRole('button', { name: 'Set time' }).click()
  await expect(page.getByRole('button', { name: 'turn 14' })).toBeVisible()

  await editor.getByLabel('Time count').fill('2')
  await editor.getByRole('button', { name: 'Set time' }).click()
  await expect(page.getByRole('button', { name: 'turn 2' })).toBeVisible()
  await expect(page.getByText('The time is set to 2 dungeon turns.')).toBeVisible()
})
