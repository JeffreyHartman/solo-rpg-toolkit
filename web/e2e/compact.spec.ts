// The chat line that offers a compact when the Referee's context passes the budget.
import { enterTable, expect, test } from './fixtures.ts'

test('a turn over the budget offers "Compact now", which runs a compact and reports it', async ({ page, launch }) => {
  const harness = await launch({ dice: [], referee: [[{ say: 'Dust settles.' }, { tokens: 61_200 }]] })
  await page.goto(harness.url)
  await enterTable(page)
  await page.getByLabel('Free text for the Referee').fill('I wait.')
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(page.getByText("The Referee's context is over the budget.")).toBeVisible()

  await page.getByRole('button', { name: 'Compact now' }).click()
  await expect(page.getByText('The compact did not shrink the context (61.2k tokens).')).toBeVisible()
})
