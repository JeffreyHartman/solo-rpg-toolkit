import { enterTable, expect, test } from './fixtures.ts'

test('a rest for a day at the inn heals the party, shows a card and moves the clock by a day', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => {
      const town = state.maps[state.active_map]
      town.settlement = true
      town.stocker = null
      town.areas.gate.features = [{ label: 'The Fox', at: [10, 70], kind: 'inn' }]
      state.party.members[0].hp = { value: 1, max: 4 }
    },
    dice: [2],
  })
  await page.goto(harness.url)
  await enterTable(page)
  await expect(page.getByRole('button', { name: 'Rest until healed' })).toBeVisible()

  await page.getByRole('button', { name: 'Rest for a day' }).click()

  const card = page.locator('.card', { hasText: 'The party rests for 1 day. HP: Brannoc 1 to 3.' })
  await expect(card).toBeVisible()
  await card.getByRole('button', { name: 'Details' }).click()
  await expect(card).toContainText('1d3 for each day: Brannoc 2')
  await expect(page.getByRole('button', { name: 'Day 2, turn 1' })).toBeVisible()
})
