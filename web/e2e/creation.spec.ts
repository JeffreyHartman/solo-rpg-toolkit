import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import { createCharacter, enterTable, expect, test } from './fixtures.ts'

const OSE_CLASSES = ['Fighter', 'Cleric', 'Magic-User', 'Thief', 'Dwarf', 'Elf', 'Halfling', 'Bard']

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? sourceFiles(join(dir, entry.name)) : [join(dir, entry.name)],
  )
}

test('the web source names no OSE class', () => {
  const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src')
  for (const file of sourceFiles(src)) {
    const text = readFileSync(file, 'utf8')
    for (const name of OSE_CLASSES) expect(text, `${file} names ${name}`).not.toMatch(new RegExp(`\\b${name}\\b`))
  }
})

const noParty = (state: Record<string, any>) => (state.party.members = [])
/** A new campaign holds no map, so its screen keeps "Start the campaign" after the character opens session 1. */
const newCampaign = (state: Record<string, any>) => Object.assign(state, { party: { ...state.party, members: [] }, maps: {}, active_map: null })
const creationForm = (page: Page) => page.getByRole('form', { name: 'Create your character' })

test('the class, name and description wait for the scores', async ({ page, launch }) => {
  const harness = await launch({ editState: noParty })
  await page.goto(harness.url)

  await expect(page.getByRole('button', { name: 'Start the campaign' })).toBeDisabled()
  const form = creationForm(page)
  await expect(form.getByLabel('Class').locator('option')).toHaveText(OSE_CLASSES)
  for (const label of ['Class', 'Name', 'Description']) await expect(form.getByLabel(label)).toBeDisabled()
  await expect(form.getByRole('button', { name: 'Create a character' })).toBeDisabled()

  await form.getByRole('button', { name: 'Roll scores' }).click()

  for (const label of ['Class', 'Name', 'Description']) await expect(form.getByLabel(label)).toBeEnabled()
})

test('the player rolls, rolls again by the other method, and makes a character with the last scores', async ({ page, launch }) => {
  // 3d6: every score 12. 4d6: INT 5 and CON 16, the others 13, so no Bard and no Elf. Then the d8 hit die and 3d6 for the gold.
  const again = [6, 4, 3, 1, 2, 2, 1, 1, 6, 4, 3, 2, 6, 4, 3, 3, 6, 5, 5, 5, 6, 4, 3, 1]
  const harness = await launch({ editState: newCampaign, dice: [...Array<number>(18).fill(4), ...again, 5, 3, 4, 4] })
  await page.goto(harness.url)

  const form = creationForm(page)
  const scores = form.getByRole('list', { name: 'Rolled scores' }).getByRole('listitem')
  await form.getByRole('button', { name: 'Roll scores' }).click()
  await expect(scores).toHaveText(['STR 12 +0', 'INT 12', 'WIS 12 +0', 'DEX 12 +0', 'CON 12 +0', 'CHA 12 +0'])
  await form.getByLabel('Name').fill('Ilse')
  await form.getByLabel('Class').selectOption('Elf')

  await form.getByLabel('Ability scores').selectOption('4d6, drop the lowest')
  await form.getByRole('button', { name: 'Roll again' }).click()
  await expect(scores).toHaveText(['STR 13 +1', 'INT 5', 'WIS 13 +1', 'DEX 13 +1', 'CON 16 +2', 'CHA 13 +1'])
  await expect(form.getByLabel('Class').locator('option')).toHaveText(['Fighter', 'Cleric', 'Magic-User', 'Thief', 'Dwarf', 'Halfling'])
  await expect(form.getByLabel('Class')).toHaveValue('Fighter')
  await expect(form.getByLabel('Name')).toHaveValue('Ilse')
  await expect(form.getByLabel('Ability scores')).toHaveValue('4d6')

  await form.getByLabel('Class').selectOption('Dwarf')
  await form.getByRole('button', { name: 'Create a character' }).click()
  await enterTable(page)
  await expect(page.locator('article.card[data-outcome="rolled"]')).toHaveCount(2)
  await page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Ilse/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Ilse' })
  await expect(sheet.getByLabel('Class', { exact: true })).toHaveValue('Dwarf')
  for (const [ability, score] of [['STR', '13'], ['INT', '5'], ['WIS', '13'], ['DEX', '13'], ['CON', '16'], ['CHA', '13']]) {
    await expect(sheet.getByLabel(`Ability scores ${ability}`)).toHaveValue(score)
  }
  await expect(sheet.getByLabel('Coins Gold')).toHaveValue('110')
  await sheet.getByRole('button', { name: 'Close' }).click()

  const card = page.locator('article.card[data-outcome="created"]')
  await expect(card).toContainText('Starting gold: 3d6 × 10 = 110 gp.')
  await card.getByRole('button', { name: 'Details' }).click()
  await expect(card).toContainText('starting gold: 3d6 3 4 4')
})

test('the player types in a character from paper', async ({ page, launch }) => {
  const harness = await launch({ editState: newCampaign, dice: [] })
  await page.goto(harness.url)

  const form = creationForm(page)
  await form.getByRole('button', { name: 'Type in a character' }).click()
  await expect(form.getByRole('button', { name: 'Roll scores' })).toHaveCount(0)
  await expect(form.getByLabel('Class').locator('option')).toHaveText(OSE_CLASSES)
  const numbers = [['STR', '9'], ['INT', '5'], ['WIS', '7'], ['DEX', '14'], ['CON', '16'], ['CHA', '10'], ['Level', '11'], ['Hit points', '21'], ['Gold', '35']] as const
  for (const [label, value] of numbers) await form.getByLabel(label, { exact: true }).fill(value)
  await form.getByLabel('Class').selectOption('Elf')
  const make = form.getByRole('button', { name: 'Create a character' })
  await expect(make).toBeDisabled()
  await form.getByLabel('Name').fill('Ilse')
  await make.click()
  await expect(form.getByRole('alert')).toContainText('Level must be from 1 to 10, got 11')

  await form.getByLabel('Level').fill('4')
  await make.click()
  await enterTable(page)
  await expect(page.locator('article.card[data-outcome="created"]')).toContainText('Typed in by the player.')
  await page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Ilse/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Ilse' })
  await expect(sheet.getByLabel('Class', { exact: true })).toHaveValue('Elf')
  await expect(sheet.getByLabel('Level', { exact: true })).toHaveValue('4')
  for (const [ability, score] of numbers.slice(0, 6)) await expect(sheet.getByLabel(`Ability scores ${ability}`)).toHaveValue(score)
  await expect(sheet.locator('[data-field="hp"]').getByRole('spinbutton').first()).toHaveValue('21')
  await expect(sheet.getByLabel('Coins Gold')).toHaveValue('35')
})

test('the roll still makes a character after a switch to typing and back', async ({ page, launch }) => {
  // Every score 12, except INT 3, so no Elf and no Bard. Then the d8 hit die and 3d6 for the gold.
  const harness = await launch({ editState: newCampaign, dice: [4, 4, 4, 1, 1, 1, ...Array<number>(12).fill(4), 5, 3, 4, 4] })
  await page.goto(harness.url)

  const form = creationForm(page)
  await form.getByRole('button', { name: 'Roll scores' }).click()
  await form.getByRole('button', { name: 'Type in a character' }).click()
  await form.getByLabel('STR').fill('18')
  await form.getByLabel('Class').selectOption('Elf')
  await form.getByRole('button', { name: 'Roll a character' }).click()
  await expect(form.getByLabel('Class')).toHaveValue('Fighter')
  await form.getByLabel('Name').fill('Ilse')
  await form.getByRole('button', { name: 'Create a character' }).click()
  await enterTable(page)

  await expect(page.locator('article.card[data-outcome="created"]')).toContainText('Ilse the Fighter: STR 12, INT 3')
})

test('the form shows the reason the engine refuses a name', async ({ page, launch }) => {
  const harness = await launch({ editState: (state) => {
    for (const member of state.party.members) Object.assign(member, { conditions: ['dead'], hp: { value: 0, max: 6 } })
  } })
  await page.goto(harness.url)
  await enterTable(page)
  await page.getByRole('button', { name: 'Make a new character' }).click()

  await createCharacter(page, 'Brannoc')

  await expect(creationForm(page).getByRole('alert')).toContainText("already has a character named 'Brannoc'")
})

test('the fake test ruleset makes a character through its own form', async ({ page, launch }) => {
  const harness = await launch({ ruleset: 'fake', editState: newCampaign })
  await page.goto(harness.url)

  const form = page.getByRole('form', { name: 'Create your character' })
  await expect(form.getByRole('textbox')).toHaveCount(1)
  await expect(form.getByRole('combobox')).toHaveCount(0)
  await expect(form.getByRole('button', { name: 'Roll scores' })).toHaveCount(0)
  await form.getByLabel('Name').fill('Wren')
  await form.getByRole('button', { name: 'Make a character' }).click()

  await expect(form).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Start the campaign' })).toBeEnabled()
  await enterTable(page)
  const card = page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Wren/ })
  await expect(card).toContainText('3/3')
})

test('a creation form with a required whole number sends the number that the player types', async ({ page, launch }) => {
  const harness = await launch({ ruleset: 'fake', editState: newCampaign })
  const sent: Record<string, any>[] = []
  await page.routeWebSocket(/\/ws$/, (ws) => {
    const server = ws.connectToServer()
    ws.onMessage((raw) => sent.push(JSON.parse(String(raw))))
    server.onMessage((raw) => {
      const message = JSON.parse(String(raw))
      message.creation?.inputs.push({ name: 'age', type: 'integer', label: 'Age', required: true })
      ws.send(JSON.stringify(message))
    })
  })
  await page.goto(harness.url)
  const form = creationForm(page)
  const make = form.getByRole('button', { name: 'Make a character' })
  await form.getByLabel('Name').fill('Wren')
  await expect(make).toBeDisabled()

  await form.getByLabel('Age').fill('30')
  await make.click({ timeout: 5000 })

  await expect.poll(() => sent.at(-1)?.command?.inputs).toEqual({ character_name: 'Wren', age: 30 })
})

test('a campaign whose ruleset has no creation procedure says so in place of the form', async ({ page, launch }) => {
  const harness = await launch({
    editState: noParty,
    editCampaign: (campaign) => (campaign.plugins = []),
  })
  await page.goto(harness.url)
  await enterTable(page)

  await expect(page.getByText('has no creation procedure')).toBeVisible()
  await expect(page.getByRole('form', { name: 'Create your character' })).toHaveCount(0)
})

test('the ideas of the Referee render their markdown', async ({ page, launch }) => {
  const harness = await launch({
    editState: noParty,
    dice: [], referee: [[{ say: 'Two ideas:\n\n- **Ilse**, a ferry keeper\n- **Wren**, a thief' }]],
  })
  await page.goto(harness.url)
  await page.getByRole('button', { name: 'Ask the Referee for ideas' }).click()

  const ideas = page.getByRole('main')
  await expect(ideas.locator('ul > li')).toHaveText(['Ilse, a ferry keeper', 'Wren, a thief'])
  await expect(ideas.locator('li strong')).toHaveText(['Ilse', 'Wren'])
})

test('a rule link in the ideas of the Referee is plain text, since the campaign screen has no reader', async ({ page, launch }) => {
  const harness = await launch({
    ruleset: 'fake', editState: noParty,
    dice: [], referee: [[{ say: 'A thief who relies on [[rule:fake.push]].' }]],
  })
  await page.goto(harness.url)
  await page.getByRole('button', { name: 'Ask the Referee for ideas' }).click()

  const screen = page.getByRole('main')
  await expect(screen).toContainText('A thief who relies on Pushing On.')
  await expect(screen.getByRole('link')).toHaveCount(0)
})

const alive = (state: Record<string, any>) => {
  state.party.members = [{ id: 'c1', name: 'Hob', class: 'Fighter', level: 1, hp: { value: 6, max: 6 } }]
  state.next_ids = { ...state.next_ids, c: 1 }
}

test('Roll > Create a character opens the creation form while the party lives, and the new character closes it', async ({ page, launch }) => {
  // 3d6 six times, the d8 hit die and 3d6 for the gold.
  const harness = await launch({ editState: alive, dice: [...Array<number>(18).fill(4), 5, 3, 4, 4] })
  await page.goto(harness.url)
  await enterTable(page)
  const openForm = async () => {
    await page.getByRole('button', { name: 'Roll…' }).click()
    await page.getByRole('menuitem', { name: 'Create a character' }).click()
  }
  const form = creationForm(page)

  await openForm()
  await expect(form.getByRole('button', { name: 'Type in a character' })).toBeVisible()
  await form.getByRole('button', { name: 'Back' }).click()
  await expect(form).toHaveCount(0)

  await openForm()
  await createCharacter(page, 'Wren')

  await expect(page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Wren/ })).toBeVisible()
  await expect(page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Hob/ })).toBeVisible()
  await expect(form).toHaveCount(0)
})

test('the creation popup hides the table behind it', async ({ page, launch }) => {
  const harness = await launch({ editState: (state) => {
    alive(state)
    Object.assign(state.party.members[0], { conditions: ['dead'], hp: { value: 0, max: 6 } })
  } })
  await page.goto(harness.url)
  await enterTable(page)
  await page.getByRole('button', { name: 'Make a new character' }).click()

  for (const theme of ['lantern', 'survey', 'cyanotype']) {
    await page.locator('html').evaluate((root, id) => root.setAttribute('data-theme', id), theme)
    await expect(page.locator('.creation')).toHaveCSS('background-color', /^rgb\(/)
  }
})
