import type { Page } from '@playwright/test'
import { createCharacter, enterTable, expect, lightTorch, test } from './fixtures.ts'

const road = { label: 'hill road', time: { amount: 24, unit: 'turn' } }
// The maps of the opening turn, as the opening request asks for them.
const MAPS = [
  {
    call: {
      tool: 'mcp__engine__make_map',
      input: {
        source: 'referee', map: 'level-1', name: 'The Pit', reason: 'The dungeon under the hill.', size: [100, 30],
        areas: [
          { id: 'mouth', name: 'Cave mouth', shape: [{ rect: [0, 0, 40, 30] }] },
          { id: 'hall', name: 'Hall', shape: [{ rect: [60, 0, 40, 30] }] },
        ],
        connections: [{ id: 'tunnel', a: 'mouth', b: 'hall', label: 'tunnel' }],
      },
    },
  },
  {
    call: {
      tool: 'mcp__engine__make_map',
      input: {
        source: 'referee', map: 'town', name: 'Hobb Ferry', settlement: true, reason: 'Where the campaign starts.', size: [160, 100],
        areas: [
          {
            id: 'square', name: 'Market square', fog: 'explored', shape: [{ rect: [0, 0, 80, 100] }],
            features: [
              { label: 'The Brass Scales', at: [20, 20], kind: 'shop' },
              { label: 'The Fox', at: [60, 20], kind: 'inn' },
              { label: 'the Shrine of the Bell', at: [40, 80], kind: 'temple' },
            ],
          },
          { id: 'street', name: 'North street', fog: 'explored', terrain: 'road', shape: [{ rect: [80, 40, 80, 20] }] },
        ],
        connections: [{ id: 'corner', a: 'square', b: 'street' }],
        links: [{ id: 'road', area: 'street', target: { map: 'level-1', area: 'mouth' }, ...road }],
      },
    },
  },
  {
    call: {
      tool: 'mcp__engine__set_map',
      input: {
        map: 'level-1', change: 'add_link', reason: 'The way back to town.',
        link: { id: 'back', area: 'mouth', target: { map: 'town', area: 'street' }, ...road },
      },
    },
  },
]
const PLACE = { call: { tool: 'mcp__engine__place_party', input: { map: 'town', area: 'square', reason: 'Tess comes to town.' } } }

async function startCampaign(page: Page): Promise<void> {
  await page.getByLabel('Name', { exact: true }).fill('Bell')
  await page.getByRole('button', { name: 'Create' }).click()
  const start = page.getByRole('button', { name: 'Start the campaign' })
  await expect(start).toBeDisabled()
  await createCharacter(page, 'Tess')
  await start.click()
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

test('a campaign starts in a town with a temple to visit and a road that takes hours to the dungeon and back', async ({ page, launchScripted }) => {
  const harness = await launchScripted({
    dice: [...Array(18).fill(4), 6, 3, 4, 4],
    referee: [[...MAPS, PLACE, { say: 'Rain falls on the market.' }], [{ say: 'The priest lights a candle.' }], [{ say: 'Cold air rises from the cave.' }]],
  })
  await page.goto(harness.url)
  await startCampaign(page)
  await expect(page.getByText('Rain falls on the market.')).toBeVisible()

  const actions = page.locator('nav.actions')
  await expect(page.locator('.mapname')).toHaveText('Hobb Ferry')
  await expect(page.locator('.status')).toContainText('Market square')
  await expect(page.getByRole('button', { name: 'Day 1, turn 1', exact: true })).toBeVisible()
  for (const kind of ['shop', 'inn', 'temple']) await expect(page.locator(`[data-feature="${kind}"]`)).toBeVisible()

  await actions.getByRole('button', { name: 'Visit the temple' }).click()
  await expect(page.getByText('The party goes to the Shrine of the Bell.')).toBeVisible()
  await expect(page.getByText('The priest lights a candle.')).toBeVisible()

  await actions.getByRole('button', { name: 'Go to North street' }).click()
  await actions.getByRole('button', { name: 'Take the hill road (4 hours)' }).click()
  await expect(page.getByText('Cold air rises from the cave.')).toBeVisible()
  await expect(page.locator('.status')).toContainText('Cave mouth')
  await expect(page.getByRole('button', { name: 'Day 1, turn 25', exact: true })).toBeVisible()
  await expect(actions.getByRole('button', { name: 'Visit the temple' })).toHaveCount(0)

  await actions.getByRole('button', { name: 'Take the hill road (4 hours)' }).click()
  await expect(page.locator('.status')).toContainText('North street')
  await expect(page.getByRole('button', { name: 'Day 1, turn 49', exact: true })).toBeVisible()
})

test('a new campaign holds one unlit torch in the party gear, which the first character lights', async ({ page, launchScripted }) => {
  const harness = await launchScripted({ dice: [...Array(18).fill(4), 6, 3, 4, 4], referee: [[...MAPS, PLACE]] })
  await page.goto(harness.url)
  await startCampaign(page)
  await expect(page.getByRole('button', { name: /^light:/ })).toHaveText('light: none')

  await page.getByTestId('party-card').click()
  const torch = page.getByRole('dialog', { name: 'Party' }).getByLabel('Torch Quantity')
  await expect(torch).toHaveValue('1')
  await page.keyboard.press('Escape')

  await lightTorch(page)

  await expect(page.getByText('Tess lights a torch from the party gear (0 left).')).toBeVisible()
  await page.getByTestId('party-card').click()
  await expect(page.getByRole('dialog', { name: 'Party' })).toBeVisible()
  await expect(torch).toHaveCount(0)
})

test('Try again after an opening turn that placed no party runs the opening turn again', async ({ page, launchScripted }) => {
  const harness = await launchScripted({
    dice: [...Array(18).fill(4), 6, 3, 4, 4],
    referee: [[...MAPS, { say: 'The road is long.' }], [PLACE]],
  })
  await page.goto(harness.url)
  await startCampaign(page)

  await expect(page.getByText('The opening turn ended before the Referee put the party on a map.')).toBeVisible()
  await expect(page.getByText('No map yet.')).toBeVisible()
  await page.getByRole('button', { name: 'Try again' }).click()

  await expect(page.locator('.mapname')).toHaveText('Hobb Ferry')
  await expect(page.getByText('No map yet.')).toHaveCount(0)
})
