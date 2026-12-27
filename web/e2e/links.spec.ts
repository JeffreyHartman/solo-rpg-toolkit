import { enterTable, expect, test } from './fixtures.ts'

const BRANNOC = {
  id: 'c1', name: 'Brannoc', class: 'Fighter', level: 1, hp: { value: 6, max: 6 }, ac_modifier: 4, hit_die: 'd8',
  abilities: { STR: 14, INT: 9, WIS: 10, DEX: 12, CON: 11, CHA: 8 },
  saves: { death: 12, wands: 13, paralysis: 14, breath: 15, spells: 16 },
}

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
