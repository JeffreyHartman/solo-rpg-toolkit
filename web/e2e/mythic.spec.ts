import type { Page } from '@playwright/test'
import { enterTable, expect, test } from './fixtures.ts'

const panel = (page: Page) => page.locator('section.panel[data-panel="mythic"]')

test('a campaign with OSE and Mythic has the Mythic panel, which sets the chaos factor and runs a fate check', async ({ page, launch }) => {
  const harness = await launch({ dice: [37], editCampaign: (campaign) => campaign.plugins.push('mythic') })
  await page.goto(harness.url)
  await enterTable(page)

  await page.locator('[data-dock="right"]').getByRole('button', { name: 'Mythic', exact: true }).click()
  const mythic = panel(page)
  const chaos = mythic.getByRole('group', { name: 'Chaos factor' })
  await expect(chaos.getByRole('button', { pressed: true })).toHaveText('5')

  await chaos.getByRole('button', { name: '6', exact: true }).click()
  await expect(chaos.getByRole('button', { pressed: true })).toHaveText('6')
  await expect(page.locator('article.card').filter({ hasText: 'Chaos factor 5 → 6.' })).toHaveCount(1)

  const fate = mythic.getByRole('form', { name: 'Fate check' })
  await expect(fate.getByRole('button', { name: 'Ask' })).toBeDisabled()
  await fate.getByLabel('Question').fill('Is the gate guarded?')
  await fate.getByLabel('Odds').selectOption({ label: 'Likely' })
  await fate.getByRole('button', { name: 'Ask' }).click()

  const card = page.locator('article.card').filter({ hasText: 'Is the gate guarded?' })
  await expect(card.locator('.outcome')).toHaveText('Yes')
  await expect(card).toHaveAttribute('data-tone', 'mixed')
  await expect(card).toContainText('Likely, chaos factor 6')
  await expect(fate.getByLabel('Question')).toHaveValue('')
})

test('the Mythic panel rolls a meaning table, a random event and the event focus', async ({ page, launch }) => {
  const harness = await launch({ dice: [1, 5, 72, 1, 100, 21], editCampaign: (campaign) => campaign.plugins.push('mythic') })
  await page.goto(harness.url)
  await enterTable(page)
  await page.locator('[data-dock="right"]').getByRole('button', { name: 'Mythic', exact: true }).click()
  const mythic = panel(page)

  const meaning = mythic.getByRole('form', { name: 'Meaning' })
  await expect(meaning.getByLabel('Table')).toHaveValue('actions')
  await meaning.getByLabel('Table').selectOption({ label: 'Dungeon Description' })
  await meaning.getByRole('button', { name: 'Roll' }).click()
  await expect(page.locator('article.card').filter({ hasText: 'Meaning, Dungeon Description: Abandoned / Ancient.' })).toHaveCount(1)

  const random = mythic.getByRole('form', { name: 'Random event' })
  await random.getByRole('button', { name: 'Roll' }).click()
  const event = page.locator('article.card').filter({ hasText: 'Random event: PC Negative. Actions: Abandon / Around.' })
  await expect(event.locator('.outcome')).toHaveText('PC Negative')

  await random.getByRole('button', { name: 'Focus only' }).click()
  await expect(page.locator('article.card').filter({ hasText: 'Event focus: NPC Action.' })).toHaveCount(1)
})

test('a campaign without Mythic has no Mythic panel', async ({ page, launch }) => {
  const harness = await launch()
  await page.goto(harness.url)
  await enterTable(page)

  await expect(page.locator('[data-dock="right"]').getByRole('button', { name: 'Party', exact: true })).toBeVisible()
  await expect(page.locator('[data-dock="right"]').getByRole('button', { name: 'Mythic', exact: true })).toHaveCount(0)
})
