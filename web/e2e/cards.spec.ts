import { enterTable, expect, sendMessage, test } from './fixtures.ts'

const WREN = { id: 'c1', name: 'Wren', grit: { value: 3, max: 5 } }

test('the fake test ruleset roll shows each of its three outcomes in its tone', async ({ page, launch }) => {
  const harness = await launch({ ruleset: 'fake', dice: [6, 3, 1], editState: (state) => (state.party.members = [WREN]) })
  await page.goto(harness.url)
  await enterTable(page)

  for (let i = 0; i < 3; i++) {
    await sendMessage(harness, { type: 'act', command: { type: 'procedure', name: 'fake.push', inputs: { member: 'c1' } } })
  }

  const cards = page.locator('article.card')
  await expect(cards).toHaveCount(3)
  await expect(cards.locator('.outcome')).toHaveText(['Strong hit', 'Weak hit', 'Miss'])
  for (const [i, tone] of ['good', 'mixed', 'bad'].entries()) await expect(cards.nth(i)).toHaveAttribute('data-tone', tone)

  const weak = cards.nth(1)
  await weak.getByRole('button', { name: 'Details' }).click()
  await expect(weak).toContainText('d6 [3] = 3')
  await expect(weak.locator('.ranges li.on')).toHaveText(/Weak hit\s*3–4/)
  await expect(weak.locator('.ranges li')).toHaveCount(3)
  await expect(weak.locator('cite')).toHaveText('Fake Rules, Pushing On, p. 3')
  await expect(weak).toContainText('d6, no modifier')
})

test('an OSE check card shows the dice and the target number under Details', async ({ page, launch }) => {
  const harness = await launch({
    dice: [9],
    editState: (state) => (state.party.members = [{ id: 'c1', name: 'Brannoc', hp: { value: 6, max: 6 }, abilities: { STR: 14 } }]),
  })
  await page.goto(harness.url)
  await enterTable(page)
  await sendMessage(harness, {
    type: 'act',
    command: { type: 'procedure', name: 'ose.ability_check', inputs: { member: 'c1', ability: 'STR' } },
  })

  const card = page.locator('article.card').filter({ hasText: 'needs 14 or less' })
  await expect(card.locator('.outcome')).toHaveText('Success')
  await expect(card).not.toContainText('d20 [9]')
  await card.getByRole('button', { name: 'Details' }).click()
  await expect(card).toContainText('d20 [9] = 9')
  await expect(card).toContainText('Needs ≤ 14')
})

test('Ask the Referee on a card asks about that card', async ({ page, launch }) => {
  const harness = await launch({ ruleset: 'fake', dice: [6, 1], editState: (state) => (state.party.members = [WREN]) })
  await page.goto(harness.url)
  await enterTable(page)
  for (let i = 0; i < 2; i++) {
    await sendMessage(harness, { type: 'act', command: { type: 'procedure', name: 'fake.push', inputs: { member: 'c1' } } })
  }

  const cards = page.locator('article.card')
  await expect(cards).toHaveCount(2)
  await expect(cards.getByRole('button', { name: 'Ask the Referee' })).toHaveCount(2)
  await cards.nth(1).getByRole('button', { name: 'Ask the Referee' }).click()

  await expect(page.locator('.player .said')).toHaveText('Ask the Referee about this card: Miss')
})

test('with no Referee a card has no Ask the Referee button', async ({ page, launch }) => {
  const harness = await launch({ ruleset: 'fake', editState: (state) => (state.party.members = [WREN]) })
  await page.goto(harness.url)
  await enterTable(page)
  await sendMessage(harness, { type: 'act', command: { type: 'procedure', name: 'fake.push', inputs: { member: 'c1' } } })

  const card = page.locator('article.card')
  await expect(card.locator('.outcome')).toBeVisible()
  await expect(card.getByRole('button', { name: 'Ask the Referee' })).toHaveCount(0)
})

test('with no Referee the action bar has no Ask the Referee button', async ({ page, launch }) => {
  const harness = await launch({})
  await page.goto(harness.url)
  await enterTable(page)

  const bar = page.locator('nav.actions')
  await expect(bar.getByRole('button', { name: 'Roll…' })).toBeVisible()
  await expect(bar.getByRole('button', { name: 'Ask the Referee' })).toHaveCount(0)
})
