import { enterTable, expect, giveItems, litTorch, test } from './fixtures.ts'

const withGear = (state: Record<string, any>) => {
  state.party.members = [{ id: 'c1', name: 'Brannoc', hp: { value: 6, max: 6 } }]
  state.party.coins = { cp: 0, sp: 12, ep: 0, gp: 40, pp: 0 }
  giveItems(state, 'party', [['Agate', 2], ['Silver chalice', 1]])
}

test('the party card shows the coins and the item count, and opens the party sheet', async ({ page, launch }) => {
  const harness = await launch({ editState: withGear })
  await page.goto(harness.url)
  await enterTable(page)

  const card = page.getByTestId('party-card')
  await expect(card.getByTestId('party-coins')).toHaveText(/12 sp\s*40 gp/)
  await expect(card.getByTestId('party-items')).toHaveText('3')
  await card.click()

  const sheet = page.getByRole('dialog', { name: 'Party' })
  await expect(sheet.locator('section[data-field="items"]').getByLabel('Agate Quantity')).toHaveValue('2')
  await expect(sheet.getByLabel('Coins Gold')).toHaveValue('40')
  await sheet.getByRole('button', { name: 'Close the party sheet' }).click()
  await expect(sheet).toHaveCount(0)
})

test('the player edits a coin and an item on the party sheet, and none shows a card in the chat', async ({ page, launch }) => {
  const harness = await launch({ editState: withGear })
  await page.goto(harness.url)
  await enterTable(page)
  await page.getByTestId('party-card').click()
  const sheet = page.getByRole('dialog', { name: 'Party' })

  await sheet.getByLabel('Coins Gold').fill('55')
  await sheet.getByLabel('Coins Gold').press('Enter')
  await expect(page.getByTestId('party-coins')).toContainText('55 gp')

  await sheet.getByLabel('Agate Quantity').fill('5')
  await sheet.getByLabel('Agate Quantity').press('Enter')
  await expect(page.getByTestId('party-items')).toHaveText('6')
  await expect(page.locator('article.card')).toHaveCount(0)
})

const BRANNOC = {
  class: 'Fighter', level: 1, hp: { value: 6, max: 6 }, ac_modifier: 4, hit_die: 'd8',
  abilities: { STR: 14, INT: 9, WIS: 10, DEX: 12, CON: 11, CHA: 8 },
  saves: { death: 12, wands: 13, paralysis: 14, breath: 15, spells: 16 },
}

test('no screen shows a member id: the cards, the character sheet, the roll form, the proposal and the light editor show names', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => {
      state.party.members = [{ id: 'c1', name: 'Brannoc', ...BRANNOC }, { id: 'c2', name: 'Aldo', ...BRANNOC }]
      litTorch(state)
      state.proposals = {
        next_id: 2,
        pending: [{
          id: 'p1', procedure: 'ose.ability_check', label: 'Ability check', inputs: { member: 'c2', ability: 'STR', modifier: 0 },
          input_types: { member: 'member', ability: 'string', modifier: 'integer' },
          target: { value: 14, source: "Aldo's STR score", editable: false }, reason: 'Aldo shoulders the stuck gate.',
        }],
      }
    },
  })
  await page.goto(harness.url)
  await enterTable(page)
  const proposal = page.locator('article.proposal')
  await expect(proposal.locator('li', { hasText: 'member' })).toHaveText('member Aldo')
  await proposal.getByRole('button', { name: 'Change' }).click()
  await expect(proposal.getByLabel('member').locator('option:checked')).toHaveText('Aldo')

  await page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Aldo/ }).click()
  await page.getByRole('dialog', { name: 'Aldo' }).getByRole('button', { name: 'Ability check STR' }).click()
  await expect(page.getByRole('dialog', { name: 'Ability check' }).getByLabel('Character').locator('option:checked')).toHaveText('Aldo')
  await page.getByRole('button', { name: /^light:/ }).click()
  await expect(page.getByRole('dialog', { name: 'Light' }).getByLabel('torch bearer').locator('option:checked')).toHaveText('Brannoc')

  await expect(page.locator('body')).not.toHaveText(/\bc[12]\b/)
})

test('each character sheet shows the items its member carries, the party sheet the rest, and no screen shows an item id', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => {
      state.party.members = [{ id: 'c1', name: 'Brannoc', ...BRANNOC }, { id: 'c2', name: 'Aldo', ...BRANNOC }]
      giveItems(state, 'c1', [['Torch', 6]])
      giveItems(state, 'c2', [['Rope', 1], ['Torch', 2]])
      giveItems(state, 'party', [['Agate', 3]])
    },
  })
  await page.goto(harness.url)
  await enterTable(page)
  const party = page.locator('section.panel[data-panel="party"]')
  const rows = (sheet: string) => page.getByRole('dialog', { name: sheet }).locator('section[data-field="items"] tbody tr')

  const idsShown = async () => {
    const said = await page.locator('[aria-label], [title], input').evaluateAll((els) =>
      els.flatMap((el: any) => [el.getAttribute('aria-label') ?? '', el.getAttribute('title') ?? '', el.value ?? '']))
    return [await page.locator('body').innerText(), ...said].filter((text) => /\bi[1-4]\b/.test(text))
  }

  await party.getByRole('button', { name: /Aldo/ }).click()
  await expect(rows('Aldo')).toHaveCount(2)
  await expect(rows('Aldo').getByLabel('Rope Item')).toHaveValue('Rope')
  await expect(rows('Aldo').getByLabel('Torch Quantity')).toHaveValue('2')
  expect(await idsShown()).toEqual([])

  await party.getByRole('button', { name: /Brannoc/ }).click()
  await expect(rows('Brannoc')).toHaveCount(1)
  await expect(rows('Brannoc').getByLabel('Torch Quantity')).toHaveValue('6')

  await page.getByTestId('party-card').click()
  await expect(rows('Party')).toHaveCount(1)
  await expect(rows('Party').getByLabel('Agate Quantity')).toHaveValue('3')
  await expect(page.getByTestId('party-items')).toHaveText('3')
  expect(await idsShown()).toEqual([])
})

test('the proposal card picks a member input by its type, so a string input that holds a member id stays text', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => {
      state.party.members = [{ id: 'c1', name: 'Brannoc', ...BRANNOC }, { id: 'c2', name: 'Aldo', ...BRANNOC }]
      state.proposals = {
        next_id: 2,
        pending: [{
          id: 'p1', procedure: 'ose.ability_check', label: 'Ability check', inputs: { member: 'c2', ability: 'c1', modifier: 0 },
          input_types: { member: 'member', ability: 'string', modifier: 'integer' },
          target: null, reason: 'Aldo shoulders the stuck gate.',
        }],
      }
    },
  })
  await page.goto(harness.url)
  await enterTable(page)
  const proposal = page.locator('article.proposal')
  await expect(proposal.locator('li', { hasText: 'ability' })).toHaveText('ability c1')
  await proposal.getByRole('button', { name: 'Change' }).click()
  await expect(proposal.getByLabel('ability')).toHaveValue('c1')
  await expect(proposal.locator('select')).toHaveCount(1)
})
