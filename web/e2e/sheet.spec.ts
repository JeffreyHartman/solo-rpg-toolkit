import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { enterTable, expect, giveItems, sendMessage, test } from './fixtures.ts'

const WREN = { id: 'c1', name: 'Wren', grit: { value: 3, max: 5 }, pack: [{ name: 'Rope', count: 1, wear: { value: 0, max: 3 } }] }
const BRANNOC = {
  id: 'c1', name: 'Brannoc', class: 'Fighter', level: 1, xp: 120, hp: { value: 6, max: 6 }, ac_modifier: 4, hit_die: 'd8',
  abilities: { STR: 14, INT: 9, WIS: 10, DEX: 12, CON: 11, CHA: 8 },
  saves: { death: 12, wands: 13, paralysis: 14, breath: 15, spells: 16 },
  description: 'A scarred gate guard.',
}

const withBrannoc = (state: Record<string, any>) => {
  state.party.members = [BRANNOC]
  giveItems(state, 'c1', [['Torch', 6]])
}

test('the fake test ruleset shows its card and its character sheet with its track', async ({ page, launch }) => {
  const harness = await launch({ ruleset: 'fake', editState: (state) => (state.party.members = [WREN]) })
  await page.goto(harness.url)
  await enterTable(page)

  const card = page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Wren/ })
  await expect(card).toContainText('Grit')
  await expect(card).toContainText('3/5')
  await card.click()

  const sheet = page.getByRole('dialog', { name: 'Wren' })
  await expect(sheet).toBeVisible()
  await expect(sheet.locator('[data-field="grit"]')).toContainText('Grit')
  await expect(sheet.locator('[data-field="grit"] [role="meter"]')).toHaveAttribute('aria-valuenow', '3')
  await expect(sheet.locator('[data-field="grit"]')).toContainText('3/5')
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
})

test('the OSE card shows the card fields and the character sheet shows every field', async ({ page, launch }) => {
  const harness = await launch({ editState: withBrannoc })
  await page.goto(harness.url)
  await enterTable(page)

  const card = page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Brannoc/ })
  for (const text of ['Fighter', 'Level', 'Hit points', '6/6', 'Armour class', 'STR', '14', 'CHA']) {
    await expect(card).toContainText(text)
  }
  await expect(card).not.toContainText('Saving throw targets')
  await card.click()

  const sheet = page.getByRole('dialog', { name: 'Brannoc' })
  await expect(sheet.locator('[data-field="saves"]')).toContainText('Paralysis')
  await expect(sheet.locator('[data-field="hit_die"]')).toContainText('d8')
  await expect(sheet.getByLabel('XP')).toHaveValue('120')
  await expect(sheet.getByLabel('Description')).toHaveValue('A scarred gate guard.')
  const items = sheet.locator('section[data-field="items"]')
  await expect(items.getByRole('heading', { name: 'Items' })).toBeVisible()
  await expect(items.getByLabel('Torch Quantity')).toHaveValue('6')
  await sheet.getByRole('button', { name: 'Close the character sheet' }).click()
  await expect(sheet).toHaveCount(0)
})

test('the sheet of a thief lists the thief skills with roll buttons, and the sheet of a fighter does not', async ({ page, launch }) => {
  const thief = { ...BRANNOC, name: 'Wren', class: 'Thief' }
  const harness = await launch({
    editState: (state) => (state.party.members = [thief, { ...BRANNOC, id: 'c2' }]), dice: [12, 73], referee: [[{ say: 'The gravel is quiet.' }]],
  })
  await page.goto(harness.url)
  await enterTable(page)
  const party = page.locator('section.panel[data-panel="party"]')
  await party.getByRole('button', { name: /Brannoc/ }).click()
  await expect(page.getByRole('dialog', { name: 'Brannoc' }).locator('[data-field="saves"]')).toBeVisible()
  await expect(page.getByText('Thief skills')).toHaveCount(0)
  await page.keyboard.press('Escape')

  await party.getByRole('button', { name: /Wren/ }).click()
  const skills = page.getByRole('dialog', { name: 'Wren' }).locator('[data-field="thief_skills"]')
  await expect(skills.locator('.part')).toHaveText([
    'Climb sheer surfaces 87%', 'Find or remove treasure traps 10%', 'Hear noise 2-in-6', 'Hide in shadows 10%', 'Move silently 20%',
    'Open locks 15%', 'Pick pockets 20%',
  ])
  await expect(skills.getByRole('button')).toHaveCount(7)
  const skillBox = (await skills.locator('.part', { hasText: 'Pick pockets' }).boundingBox())!
  const buttonBox = (await skills.getByRole('button', { name: 'Thief skill Pick pockets' }).boundingBox())!
  expect(Math.abs(skillBox.y + skillBox.height / 2 - buttonBox.y - buttonBox.height / 2)).toBeLessThan(2)

  const form = page.getByRole('dialog', { name: 'Thief skill' })
  await skills.getByRole('button', { name: 'Thief skill Open locks' }).click()
  await form.getByRole('button', { name: 'Roll', exact: true }).click()
  const chat = page.locator('section.panel[data-panel="chat"]')
  await expect(chat.locator('.card', { hasText: 'Wren tries to open locks: rolled 12, needs 15 or less.' }).locator('.outcome')).toHaveText('Success')

  await skills.getByRole('button', { name: 'Thief skill Move silently' }).click()
  await form.getByRole('button', { name: 'Roll', exact: true }).click()
  const hidden = chat.locator('.card', { hasText: 'Wren tries to move silently. Only the Referee knows how well.' })
  await expect(hidden.locator('.outcome')).toHaveText('Hidden roll')
  await expect(hidden.getByRole('button', { name: 'Details' })).toHaveCount(0)
  await expect(chat).toContainText('The gravel is quiet.')
  await expect(chat.locator('.card')).toHaveCount(2)
})

test('the sheet shows the attack bonus and the XP of the next level, and the "Level up" button raises the level', async ({ page, launch }) => {
  const harness = await launch({ editState: (state) => (state.party.members = [{ ...BRANNOC, level: 3, xp: 8000 }]), dice: [5] })
  await page.goto(harness.url)
  await enterTable(page)
  const card = page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Brannoc/ })
  await card.click()
  const sheet = page.getByRole('dialog', { name: 'Brannoc' })
  await expect(sheet.locator('[data-field="attack_bonus"]')).toHaveText(/Attack bonus\s*\+0/)
  await expect(sheet.locator('[data-field="next_level"]')).toHaveText(/Next level at\s*8000/)
  await page.keyboard.press('Escape')

  const levelUp = page.getByRole('button', { name: 'Level up Brannoc to level 4' })
  await levelUp.click()

  await expect(page.locator('.card', { hasText: 'Brannoc is now level 4. Hit points: 1d8 = 5. 6/6 becomes 11/11.' })).toBeVisible()
  await expect(levelUp).toHaveCount(0)
  await card.click()
  await expect(sheet.getByLabel('Level', { exact: true })).toHaveValue('4')
  await expect(sheet.getByLabel('Hit points maximum')).toHaveValue('11')
  await expect(sheet.locator('[data-field="attack_bonus"]')).toHaveText(/Attack bonus\s*\+2/)
  await expect(sheet.locator('[data-field="next_level"]')).toHaveText(/Next level at\s*16000/)
})

test('the character sheet opens below the top bar when the bar wraps onto several lines', async ({ page, launch }) => {
  await page.setViewportSize({ width: 1000, height: 800 })
  const harness = await launch({ editState: withBrannoc })
  await page.goto(harness.url)
  await enterTable(page)
  const bar = (await page.locator('header.bar').boundingBox())!
  expect(bar.height).toBeGreaterThan(80)

  await page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Brannoc/ }).click()
  const sheet = (await page.getByRole('dialog', { name: 'Brannoc' }).boundingBox())!
  expect(sheet.y).toBeGreaterThanOrEqual(bar.y + bar.height)
  expect(sheet.y + sheet.height).toBeLessThanOrEqual(800)
})

test('an item row opens to the fields of its kind, and the player makes the item an equipped weapon', async ({ page, launch }) => {
  const harness = await launch({ editState: (state) => {
    state.party.members = [BRANNOC]
    giveItems(state, 'c1', [['Sword', 1]])
  } })
  await page.goto(harness.url)
  await enterTable(page)
  await page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Brannoc/ }).click()
  const items = page.getByRole('dialog', { name: 'Brannoc' }).locator('section[data-field="items"]')

  await items.getByRole('button', { name: 'Open Sword' }).click()
  const details = items.getByRole('group', { name: 'Sword details' })
  await expect(details.getByLabel('Sword Kind')).toHaveValue('item')
  await expect(details.getByLabel('Sword Damage')).toHaveCount(0)

  await details.getByLabel('Sword Kind').selectOption({ label: 'Weapon' })
  await details.getByLabel('Sword Damage').fill('1d8')
  await details.getByLabel('Sword Damage').press('Enter')
  await details.getByLabel('Sword Equipped').check()

  await expect(details.getByLabel('Sword Kind')).toHaveValue('weapon')
  await expect(details.getByLabel('Sword Damage')).toHaveValue('1d8')
  await expect(details.getByLabel('Sword Equipped')).toBeChecked()
  await items.getByRole('button', { name: 'Close Sword' }).click()
  await expect(details).toHaveCount(0)
})

test('worn armor changes the AC on the character sheet and on the character card', async ({ page, launch }) => {
  const harness = await launch({ editState: (state) => (state.party.members = [BRANNOC]) })
  await page.goto(harness.url)
  await enterTable(page)
  const card = page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Brannoc/ })
  // A demo campaign uses the ascending AC rule.
  await expect(card).toContainText(/Armour class\s*14/)
  await card.click()
  const sheet = page.getByRole('dialog', { name: 'Brannoc' })
  const ac = sheet.locator('[data-field="ac"]')
  await expect(ac.locator('[aria-readonly="true"]')).toHaveText('14')
  await sheet.getByLabel('AC modifier').fill('0')
  await sheet.getByLabel('AC modifier').press('Enter')
  await expect(ac).toContainText('10')

  const items = sheet.locator('section[data-field="items"]')
  await items.getByLabel('New Items Item').fill('Leather armor')
  await items.getByRole('button', { name: 'Add to Items' }).click()
  await items.getByRole('button', { name: 'Open Leather armor' }).click()
  await expect(items.getByLabel('Leather armor Ascending AC')).toHaveValue('12')
  await expect(ac).toContainText('10')
  await items.getByLabel('Leather armor Worn').check()

  await expect(ac).toContainText('12')
  await expect(card).toContainText(/Armour class\s*12/)

  await items.getByLabel('Leather armor Ascending AC').fill('13')
  await items.getByLabel('Leather armor Ascending AC').press('Enter')
  await expect(ac).toContainText('13')
})

test('the ascending AC rule changes how the open sheet shows the attack throw and the AC of an armour', async ({ page, launch }) => {
  const harness = await launch({ editState: (state) => {
    state.party.members = [{ ...BRANNOC, level: 4 }]
    giveItems(state, 'c1', [['Chainmail', 1]])
    Object.assign(state.items.at(-1), { kind: 'armour', data: { ac: 5, worn: true } })
  } })
  await page.goto(harness.url)
  await enterTable(page)
  await page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Brannoc/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Brannoc' })
  await sheet.getByRole('button', { name: 'Open Chainmail' }).click()
  await expect(sheet.locator('[data-field="attack_bonus"]')).toHaveText(/Attack bonus\s*\+2/)
  await expect(sheet.locator('[data-field="thac0"]')).toHaveCount(0)
  await expect(sheet.getByLabel('Chainmail Ascending AC')).toHaveValue('14')

  await sendMessage(harness, { type: 'set_setting', section: 'ose', key: 'ascending_ac', value: 'off' })

  await expect(sheet.locator('[data-field="thac0"]')).toHaveText(/THAC0\s*17/)
  await expect(sheet.locator('[data-field="attack_bonus"]')).toHaveCount(0)
  await expect(sheet.getByLabel('Chainmail Descending AC')).toHaveValue('5')
})

test('the player edits the fake ruleset track on the character sheet and shows no card in the chat', async ({ page, launch }) => {
  const harness = await launch({ ruleset: 'fake', editState: (state) => (state.party.members = [WREN]) })
  await page.goto(harness.url)
  await enterTable(page)
  await page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Wren/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Wren' })

  await sheet.getByLabel('Grit value').fill('1')
  await sheet.getByLabel('Grit value').press('Enter')

  await expect(sheet.locator('[data-field="grit"] [role="meter"]')).toHaveAttribute('aria-valuenow', '1')
  await expect(page.locator('article.card')).toHaveCount(0)

  await sheet.getByLabel('Grit maximum').fill('7')
  await sheet.getByLabel('Grit maximum').press('Enter')
  await expect(sheet.locator('[data-field="grit"] [role="meter"]')).toHaveAttribute('aria-valuemax', '7')
  await expect(page.locator('article.card')).toHaveCount(0)
})

test('a player track value above the maximum raises the maximum', async ({ page, launch }) => {
  const harness = await launch({ ruleset: 'fake', editState: (state) => (state.party.members = [WREN]) })
  await page.goto(harness.url)
  await enterTable(page)
  await page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Wren/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Wren' })

  await expect(sheet.getByLabel('Grit value')).not.toHaveAttribute('max')
  await sheet.getByLabel('Grit value').fill('26')
  await sheet.getByLabel('Grit value').press('Enter')

  await expect(sheet.locator('[data-field="grit"] [role="meter"]')).toHaveAttribute('aria-valuemax', '26')
  await expect(sheet.locator('[data-field="grit"] [role="meter"]')).toHaveAttribute('aria-valuenow', '26')
})

test('a free edit saves with no card, and a derived field is read-only', async ({ page, launch }) => {
  const harness = await launch({ editState: (state) => (state.party.members = [BRANNOC]) })
  await page.goto(harness.url)
  await enterTable(page)
  await page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Brannoc/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Brannoc' })

  await expect(sheet.locator('[data-field="saves"] input')).toHaveCount(0)
  await expect(sheet.locator('[data-field="saves"] [aria-readonly="true"]')).toBeVisible()

  await sheet.getByLabel('Description').fill('A scarred gate guard, now a thief-taker.')
  await sheet.getByLabel('Description').blur()
  await sheet.getByLabel('Name').fill('Brannoc Vell')
  await sheet.getByLabel('Name').press('Enter')

  const renamed = page.getByRole('dialog', { name: 'Brannoc Vell' })
  await expect(renamed).toBeVisible()
  await expect(renamed.getByLabel('Description')).toHaveValue('A scarred gate guard, now a thief-taker.')
  await expect(page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Brannoc Vell/ })).toBeVisible()
  await expect(page.locator('.card', { hasText: 'Player edit' })).toHaveCount(0)
})

test('the player adds, changes, and removes a row of the fake ruleset list, and none shows a card in the chat', async ({ page, launch }) => {
  const harness = await launch({ ruleset: 'fake', editState: (state) => (state.party.members = [WREN]) })
  await page.goto(harness.url)
  await enterTable(page)
  await page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Wren/ }).click()
  const pack = page.getByRole('dialog', { name: 'Wren' }).locator('section[data-field="pack"]')
  await expect(pack.getByRole('row', { name: /Rope/ })).toBeVisible()

  await pack.getByLabel('New Pack Item').fill('Lantern')
  await pack.getByLabel('New Pack Count').fill('2')
  await pack.getByRole('button', { name: 'Add to Pack' }).click()
  await expect(pack.getByLabel('Lantern Count')).toHaveValue('2')
  await expect(pack.getByLabel('New Pack Item')).toHaveValue('')

  await pack.getByLabel('Rope Count').fill('4')
  await pack.getByLabel('Rope Count').press('Enter')
  await expect(pack.getByLabel('Rope Count')).toHaveValue('4')

  await pack.getByRole('button', { name: 'Remove Rope' }).click()
  await expect(pack.getByRole('row', { name: /Rope/ })).toHaveCount(0)
  await expect(page.locator('article.card')).toHaveCount(0)
})

test('Enter in a cell of an existing list row changes that row and adds none, and Enter in the new row adds it', async ({ page, launch }) => {
  const harness = await launch({ ruleset: 'fake', editState: (state) => (state.party.members = [WREN]) })
  const adds: string[] = []
  await page.routeWebSocket(/\/ws$/, (ws) => {
    const server = ws.connectToServer()
    ws.onMessage((raw) => {
      if (JSON.parse(String(raw)).command?.op === 'add') adds.push(String(raw))
      server.send(raw)
    })
    server.onMessage((raw) => ws.send(raw))
  })
  await page.goto(harness.url)
  await enterTable(page)
  await page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Wren/ }).click()
  const pack = page.getByRole('dialog', { name: 'Wren' }).locator('section[data-field="pack"]')
  await pack.getByLabel('Rope Count').fill('4')
  await pack.getByLabel('Rope Count').press('Enter')
  await expect(pack.getByLabel('Rope Count')).toHaveValue('4')
  expect(adds).toEqual([])
  await expect(page.locator('article.card')).toHaveCount(0)

  await pack.getByLabel('New Pack Item').fill('Chalk')
  await pack.getByLabel('New Pack Wear maximum').press('Enter')
  await expect(pack.getByLabel('Chalk Count')).toBeVisible()
})

test('typing items with the keyboard only gives quantity 1, walks cell to cell, and scrolls the new row into view', async ({ page, launch }) => {
  const many = Array.from({ length: 30 }, (_, i): [string, number] => [`Gear ${i + 1}`, 1])
  const harness = await launch({
    editState: (state) => {
      state.party.members = [BRANNOC]
      giveItems(state, 'c1', many)
    },
  })
  await page.goto(harness.url)
  await enterTable(page)
  await page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Brannoc/ }).click()
  const items = page.getByRole('dialog', { name: 'Brannoc' }).locator('section[data-field="items"]')

  const name = items.getByLabel('New Items Item')
  const quantity = items.getByLabel('New Items Quantity')
  await expect(quantity).toHaveValue('1')
  await name.fill('Rope')
  await name.press('Enter')
  await expect(quantity).toBeFocused()
  await quantity.press('Enter')
  await expect(items.getByLabel('Rope Quantity')).toHaveValue('1')
  await expect(items.getByRole('row', { name: 'Rope' })).toBeInViewport({ ratio: 1 })
  await expect(name).toBeFocused()
  await expect(name).toBeInViewport({ ratio: 1 })

  await page.keyboard.type('Lantern')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect(items.getByLabel('Lantern Quantity')).toHaveValue('1')
  await expect(items.getByRole('row', { name: 'Lantern' })).toBeInViewport({ ratio: 1 })
  await expect(name).toBeFocused()
  await expect(name).toBeInViewport({ ratio: 1 })

  await items.getByLabel('Gear 30 Quantity').focus()
  await page.keyboard.press('Enter')
  await expect(items.getByLabel('Rope Item')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(items.getByLabel('Rope Quantity')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(items.getByLabel('Lantern Item')).toBeFocused()
})

// The fake test ruleset proves that the sheet, the list and the card come from plugin data, so the web app must not name it.
test('the web app source names nothing of the fake test ruleset', () => {
  const src = join(import.meta.dirname, '..', 'src')
  const named = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.(svelte|ts|css)$/.test(file))
    .filter((file) => /\b(fake|grit)\b|Push on|Strong hit|Weak hit/i.test(readFileSync(join(src, file), 'utf8')))
  expect(named).toEqual([])
})
