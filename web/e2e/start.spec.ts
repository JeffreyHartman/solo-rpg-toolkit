import { expect, enterTable, test } from './fixtures.ts'

const CAMP = {
  call: {
    tool: 'mcp__engine__make_map',
    input: {
      source: 'referee', map: 'approach', name: 'The Camp', reason: 'Where the road ends.', size: [100, 30],
      areas: [
        { id: 'camp', name: 'Camp', shape: [{ rect: [0, 0, 40, 30] }] },
        { id: 'mouth', name: 'Cave mouth', shape: [{ rect: [60, 0, 40, 30] }] },
      ],
      connections: [{ id: 'trail', a: 'camp', b: 'mouth', label: 'trail' }],
    },
  },
}

test('a campaign with no map shows the empty map state and no move actions', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => {
      state.maps = {}
      state.active_map = null
    },
  })
  await page.goto(harness.url)
  await enterTable(page)

  await expect(page.getByText('No map yet.')).toBeVisible()
  await expect(page.locator('.mapname')).toHaveText('No map yet')
  await expect(page.locator('nav.actions').getByRole('button', { name: /^(Take|Go to|Open) / })).toHaveCount(0)
})

test('Try again after an opening turn that placed no party runs the opening turn again', async ({ page, launchScripted }) => {
  const harness = await launchScripted({
    dice: [...Array(18).fill(4), 6],
    referee: [
      [CAMP, { say: 'The road is long.' }],
      [{ call: { tool: 'mcp__engine__place_party', input: { map: 'approach', area: 'camp', reason: 'Tess makes camp.' } } }],
    ],
  })
  await page.goto(harness.url)
  await page.getByLabel('Name', { exact: true }).fill('Retry')
  await page.getByRole('button', { name: 'Create' }).click()
  const start = page.getByRole('button', { name: 'Start the campaign' })
  await expect(start).toBeDisabled()
  await page.getByLabel('Name', { exact: true }).fill('Tess')
  await page.getByRole('button', { name: 'Create a character' }).click()
  await start.click()

  await expect(page.getByText('The opening turn ended before the Referee put the party on a map.')).toBeVisible()
  await expect(page.getByText('No map yet.')).toBeVisible()
  await page.getByRole('button', { name: 'Try again' }).click()

  await expect(page.locator('.mapname')).toHaveText('The Camp')
  await expect(page.getByText('No map yet.')).toHaveCount(0)
})
