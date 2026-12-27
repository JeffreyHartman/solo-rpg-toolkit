import { BRANNOC } from './data/brannoc.ts'
import { enterTable, expect, test } from './fixtures.ts'

test('the party takes the demo staircase down and the screen names the new map', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => {
      state.party.members = [BRANNOC]
      const keep = state.maps['level-1']
      keep.areas.crypt.fog = 'explored'
      Object.assign(keep.tokens.find((t: { kind: string }) => t.kind === 'party'), { area: 'crypt', x: null, y: null })
    },
  })
  await page.goto(harness.url)
  await enterTable(page)

  const status = page.locator('.status')
  await expect(status).toContainText('The Old Keep')
  await expect(page.getByRole('button', { name: 'Take the stairs down' })).toBeVisible()
  await page.getByRole('application', { name: 'Map' }).getByRole('button', { name: 'stairs down' }).click()

  await expect(status).toContainText('The Undercroft')
  await expect(status).toContainText('Stair Landing')
  await expect(page.getByRole('application', { name: 'Map' }).getByRole('button', { name: 'stairs up' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Take the stairs up' })).toBeVisible()
})
