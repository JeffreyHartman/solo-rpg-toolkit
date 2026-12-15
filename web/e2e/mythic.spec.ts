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

test('a Mythic card citation opens its bundled rule page with no rules library', async ({ page, launch }) => {
  const harness = await launch({ dice: [37], editCampaign: (campaign) => campaign.plugins.push('mythic') })
  await page.goto(harness.url)
  await enterTable(page)
  await page.locator('[data-dock="right"]').getByRole('button', { name: 'Mythic', exact: true }).click()
  const fate = panel(page).getByRole('form', { name: 'Fate check' })
  await fate.getByLabel('Question').fill('Is the gate guarded?')
  await fate.getByRole('button', { name: 'Ask' }).click()

  await page.locator('article.card').filter({ hasText: 'Is the gate guarded?' }).locator('cite').getByRole('button').click()

  const rule = page.locator('section.panel[data-panel="reader"]').getByRole('article', { name: 'Rule The Fate Chart' })
  await expect(rule.locator('h2').first()).toHaveText('The Fate Chart')
  await expect(rule).toContainText('Mythic GME 2e, pp. 18-25')
  await expect(rule).toContainText('Rolling equal to or less than the left-hand number is an Exceptional Yes')
  await expect(rule).not.toContainText('No local text')
})

test('a campaign without Mythic has no Mythic panel', async ({ page, launch }) => {
  const harness = await launch()
  await page.goto(harness.url)
  await enterTable(page)

  await expect(page.locator('[data-dock="right"]').getByRole('button', { name: 'Party', exact: true })).toBeVisible()
  await expect(page.locator('[data-dock="right"]').getByRole('button', { name: 'Mythic', exact: true })).toHaveCount(0)
})
