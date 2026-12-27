import type { Page } from '@playwright/test'
import { enterTable, expect, test } from './fixtures.ts'
import { twoGroupFight } from './data/fights.ts'

const panel = (page: Page) => page.locator('.panel.combat')
const token = (page: Page, id: string) => page.getByRole('application', { name: /^Map/ }).locator(`[data-token="${id}"]`)

const BRANNOC = { id: 'c1', name: 'Brannoc', hp: { value: 6, max: 6 }, abilities: { STR: 14 } }

const stockedByFlextale = (state: Record<string, any>) => {
  state.maps[state.active_map].stocker = 'flextale'
  state.party.members = [BRANNOC]
}

const brannocFights = (state: Record<string, any>) => {
  twoGroupFight(state)
  state.party.members = [BRANNOC]
}

test('a group that is not hostile stands by until the player attacks it', async ({ page, launch }) => {
  const dice = [
    16, 1, //           first entry to the hall: a combat encounter, two goblins
    2, 2, 5, 5, 3, 4, // distance 40 feet, no one surprised, a neutral reaction
    4, 3, 5, 2, //      the goblins' HP, initiative
  ]
  const harness = await launch({ editState: stockedByFlextale, dice })
  await page.goto(harness.url)
  await enterTable(page)
  await page.locator('nav.actions').getByRole('button', { name: 'Take the east arch' }).click()

  await expect(page.locator('article.card', { hasText: '2 goblins, 40 feet away' }).locator('.outcome')).toHaveText('Neutral')
  await expect(page.locator('.row.event')).toHaveText([
    'New area: Long Hall.', '2 goblins appear in Long Hall.', 'The party moves from Gatehouse to Long Hall.', 'Day 1, turn 2.',
  ])
  await expect(token(page, 'monster-1')).toBeVisible()
  await expect(panel(page)).toHaveCount(0)

  await page.getByRole('button', { name: 'Attack the 2 goblins' }).click()

  await expect(panel(page)).toContainText('goblin m1 · HP 4/4')
  await expect(page.getByRole('button', { name: 'Attack the 2 goblins' })).toHaveCount(0)
})

test('the chat says that the party acts alone against surprised monsters', async ({ page, launch }) => {
  const dice = [
    16, 1, //           first entry to the hall: a combat encounter, two goblins
    2, 2, 5, 1, 1, 1, // distance 40 feet, the monsters surprised, a hostile reaction
    4, 3, //            the goblins' HP
  ]
  const harness = await launch({ editState: stockedByFlextale, dice })
  await page.goto(harness.url)
  await enterTable(page)

  await page.locator('nav.actions').getByRole('button', { name: 'Take the east arch' }).click()

  await expect(page.getByText('The monsters are surprised. The party acts first, alone.')).toBeVisible()
  await expect(panel(page)).toContainText('round 1 · party acts')
  await expect(page.locator('article.card', { hasText: 'initiative' })).toHaveCount(0)
})

test('the combat panel draws each row from the engine frame and the ruleset columns', async ({ page, launch }) => {
  const harness = await launch({ editState: twoGroupFight })
  await page.goto(harness.url)
  await enterTable(page)

  await expect(panel(page)).toContainText('round 1 · party acts')
  await expect(panel(page).locator('[data-row="m1"]')).toContainText('goblin m1 · HP 4/4 · Status alive')
  await expect(panel(page).locator('[data-row="m2"]')).toHaveClass(/gone/)
  await expect(panel(page).locator('[data-row="m3"]')).toContainText('HP 9/12')
})

test('a hover on a row lights up its group token on the map', async ({ page, launch }) => {
  const harness = await launch({ editState: twoGroupFight })
  await page.goto(harness.url)
  await enterTable(page)

  await panel(page).locator('[data-row="m3"]').hover()
  await expect(token(page, 'monster-2')).toHaveClass(/lit/)
  await expect(token(page, 'monster-1')).not.toHaveClass(/lit/)

  await panel(page).locator('[data-row="m1"]').hover()
  await expect(token(page, 'monster-1')).toHaveClass(/lit/)
  await expect(token(page, 'monster-2')).not.toHaveClass(/lit/)
})

test('in a fight with no Referee the action bar lists the attacks right after Roll', async ({ page, launch }) => {
  const harness = await launch({ editState: brannocFights })
  await page.goto(harness.url)
  await enterTable(page)

  const names = await page.locator('nav.actions').getByRole('button').allInnerTexts()
  const attacks = names.flatMap((name, i) => (/ attacks /.test(name) ? [i] : []))
  expect(attacks.map((i) => names[i])).toEqual(['Brannoc attacks goblin m1 (4 HP)', 'Brannoc attacks ogre m3 (9 HP)'])
  expect(names.slice(1, 3)).toEqual(attacks.map((i) => names[i]))
})

test('an initiative tie and the roll after it both show in the chat', async ({ page, launch }) => {
  const dice = [
    2, //                Brannoc misses
    1, 1, 1, 1, 1, 1, // the goblin and the ogre: attack, closest foe, miss
    3, 3, 5, 2, //       round 2 initiative: a tie, then the party first
  ]
  const harness = await launch({ editState: brannocFights, dice })
  await page.goto(harness.url)
  await enterTable(page)

  await page.getByRole('button', { name: 'Brannoc attacks goblin m1 (4 HP)' }).click()

  const initiative = page.locator('article.card', { hasText: 'Round 2 initiative' })
  await expect(initiative.locator('.outcome')).toHaveText(['Tie', 'Party first'])
})

test('the card of an attack in the dark names the house rule', async ({ page, launch }) => {
  const dice = [
    13, //               Brannoc misses at 10, and would hit with a light
    1, 1, 1, 1, 1, 1, // the goblin and the ogre: attack, closest foe, miss
    5, 2, //             round 2 initiative: the party first
  ]
  const harness = await launch({
    editState: (state) => {
      brannocFights(state)
      state.light = []
    },
    dice,
  })
  await page.goto(harness.url)
  await enterTable(page)

  await page.getByRole('button', { name: 'Brannoc attacks goblin m1 (4 HP)' }).click()

  const card = page.locator('article.card', { hasText: 'Brannoc attacks goblin m1: Miss' })
  await expect(card).toContainText('-4, darkness (house rule)')
  await expect(page.locator('article.card', { hasText: 'attacks Brannoc' }).first()).not.toContainText('darkness')
})

test("End the party's turn holds the members who have not acted, and a party that withdraws then leaves", async ({ page, launch }) => {
  const dice = [
    1, 1, 1, 1, 1, 1, // the goblin and the ogre: attack, closest foe, miss
    5, 2, //             round 2 initiative: the party first
    1, 1, 1, 1, 1, 1,
  ]
  const harness = await launch({ editState: brannocFights, dice })
  await page.goto(harness.url)
  await enterTable(page)
  const bar = page.locator('nav.actions')
  const endTurn = bar.getByRole('button', { name: "End the party's turn" })

  await endTurn.click()

  await expect(page.getByText('Brannoc holds.')).toBeVisible()
  await expect(panel(page)).toContainText('round 2 · party acts')

  await bar.getByRole('button', { name: 'Withdraw to the east arch' }).click()
  await endTurn.click()

  await expect(panel(page)).toHaveCount(0)
  await expect(page.getByText('The party moves from Gatehouse to Long Hall.')).toBeVisible()
  await expect(endTurn).toHaveCount(0)
})

test('Run ends the fight and moves the party on the map', async ({ page, launch }) => {
  const dice = [1, 2, 1, 2] // the goblin and the ogre: their target, a miss
  const harness = await launch({ editState: brannocFights, dice })
  await page.goto(harness.url)
  await enterTable(page)
  const bar = page.locator('nav.actions')

  await expect(bar.getByRole('button', { name: 'Withdraw to the east arch' })).toBeVisible()
  await bar.getByRole('button', { name: 'Run to the east arch' }).click()

  await expect(page.locator('article.card', { hasText: '+2, running away' })).toHaveCount(2)
  await expect(panel(page)).toHaveCount(0)
  await expect(bar.getByRole('button', { name: /^(Withdraw|Run) to/ })).toHaveCount(0)
  await expect.poll(async () => {
    const [party, hall] = [await token(page, 'party').boundingBox(), await page.locator('[data-area="hall"]').first().boundingBox()]
    return party!.x > hall!.x && party!.x < hall!.x + hall!.width
  }).toBe(true)
})
