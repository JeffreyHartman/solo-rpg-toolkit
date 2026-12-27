import type { Page } from '@playwright/test'
import { twoGroupFight } from './data/fights.ts'
import { enterTable, expect, test } from './fixtures.ts'

const BRANNOC = { id: 'c1', name: 'Brannoc', hp: { value: 6, max: 6 }, abilities: { STR: 14, INT: 9, WIS: 10, DEX: 12, CON: 11, CHA: 8 } }

test('with 3D dice on, a roll throws the dice on the dice layer and its card shows after them', async ({ page, launch }) => {
  const harness = await launch({ dice: [9], editState: (state) => (state.party.members = [BRANNOC]) })
  await page.goto(harness.url)
  await enterTable(page)
  await page.getByRole('button', { name: 'Menu', exact: true }).click()
  await expect(page.getByRole('combobox', { name: '3D dice' })).toHaveValue('off')
  await page.getByRole('combobox', { name: '3D dice' }).selectOption('bronze')
  await page.keyboard.press('Escape')

  await page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Brannoc/ }).click()
  await page.getByRole('dialog', { name: 'Brannoc' }).getByRole('button', { name: 'Ability check STR' }).click()
  await page.getByRole('dialog', { name: 'Ability check' }).getByRole('button', { name: 'Roll', exact: true }).click()

  await expect(page.locator('#dice-3d canvas')).toHaveCount(1)
  const card = page.locator('article.card').filter({ hasText: 'Brannoc checks STR' })
  await expect(card.locator('.outcome')).toHaveText('Success', { timeout: 20_000 })
  await expect(page.locator('#dice-3d')).toBeHidden()
})

async function diceOn(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Menu', exact: true }).click()
  await page.getByRole('combobox', { name: '3D dice' }).selectOption('bronze')
  await page.keyboard.press('Escape')
}

const brannocFights = (state: Record<string, any>) => {
  twoGroupFight(state)
  state.party.members = [{ ...BRANNOC, hp: { value: 60, max: 60 } }]
}
// The goblin and the ogre: attack, closest foe, miss. Then the initiative of the next round: the party first.
const FOES_MISS = [1, 1, 1, 1, 1, 1, 5, 2]

test('the dice of one click roll together, and its cards show after that one throw', async ({ page, launch }) => {
  const harness = await launch({ editState: brannocFights, dice: FOES_MISS })
  await page.goto(harness.url)
  await enterTable(page)
  await diceOn(page)

  await page.getByRole('button', { name: "End the party's turn" }).click()

  const cards = page.locator('article.card')
  await expect(page.locator('#dice-3d canvas')).toBeVisible()
  await expect(cards).toHaveCount(0)
  await expect(cards.first()).toBeVisible({ timeout: 20_000 })
  await expect(cards.filter({ hasText: 'Round 2 initiative' })).toBeVisible({ timeout: 100 })
})

test('the next click shows the cards that still wait for their dice at once, and throws its own', async ({ page, launch }) => {
  const harness = await launch({ editState: brannocFights, dice: [...FOES_MISS, ...FOES_MISS] })
  await page.goto(harness.url)
  await enterTable(page)
  await diceOn(page)
  const endTurn = page.getByRole('button', { name: "End the party's turn" })
  const initiative = (round: number) => page.locator('article.card', { hasText: `Round ${round} initiative` })
  await endTurn.click()
  await expect(page.locator('#dice-3d canvas')).toBeVisible()
  await expect(page.locator('.panel.combat')).toContainText('round 2')

  await endTurn.click()

  await expect(initiative(2)).toBeVisible({ timeout: 1000 })
  await expect(initiative(3)).toHaveCount(0)
  await expect(page.locator('#dice-3d')).toBeVisible()
  await expect(initiative(3)).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('#dice-3d')).toBeHidden()
})

test('narration shows the cards before it at once', async ({ page, launch }) => {
  const attack = { call: { tool: 'mcp__engine__ose-monster_action', input: { monster: 'm1', kind: 'attack', target: 'c1', action: 'stabs', reason: 'It is cornered.' } } }
  const harness = await launch({
    editState: brannocFights, editCampaign: (campaign) => (campaign.plugins = ['ose']),
    dice: [2], referee: [[attack, { pause: 0.3 }, { say: 'The goblin stabs at the air.' }, { pause: 30 }]],
  })
  await page.goto(harness.url)
  await enterTable(page)
  await diceOn(page)

  await page.getByRole('button', { name: "End the party's turn" }).click()

  await expect(page.getByText('The goblin stabs at the air.')).toBeVisible()
  await expect(page.locator('article.card', { hasText: 'goblin m1 attacks Brannoc: Miss' })).toBeVisible({ timeout: 100 })
  await expect(page.locator('#dice-3d')).toBeHidden()
})

test('the 3D dice choice stays after a reload', async ({ page, launch }) => {
  const harness = await launch()
  await page.goto(harness.url)
  await enterTable(page)
  await page.getByRole('button', { name: 'Menu', exact: true }).click()
  await page.getByRole('combobox', { name: '3D dice' }).selectOption('dragons')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(600)

  await page.reload()
  await enterTable(page)
  await page.getByRole('button', { name: 'Menu', exact: true }).click()
  await expect(page.getByRole('combobox', { name: '3D dice' })).toHaveValue('dragons')
})
