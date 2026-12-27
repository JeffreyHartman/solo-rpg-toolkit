import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { enterTable, expect, test } from './fixtures.ts'

const OSE_CLASSES = ['Fighter', 'Cleric', 'Magic-User', 'Thief', 'Dwarf', 'Elf', 'Halfling', 'Bard']
const KEPT_LOW_INT = {
  abilities: { STR: 9, INT: 3, WIS: 7, DEX: 14, CON: 16, CHA: 10 },
  qualifies_for: ['Cleric', 'Dwarf', 'Fighter', 'Halfling', 'Thief'],
}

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

test('the OSE form draws its class, name and description inputs from the creation procedure', async ({ page, launch }) => {
  const harness = await launch({ editState: (state) => (state.party.members = []) })
  await page.goto(harness.url)

  await expect(page.getByRole('button', { name: 'Start the campaign' })).toBeDisabled()
  const form = page.getByRole('form', { name: 'Create your character' })
  await expect(form.getByLabel('Class').locator('option')).toHaveText(OSE_CLASSES)
  await expect(form.getByLabel('Name')).toBeVisible()
  await expect(form.locator('textarea')).toHaveAccessibleName('Description')
  await expect(form.getByRole('button', { name: 'Create a character' })).toBeDisabled()
})

test('the form shows the reason the engine refuses a class the kept scores do not allow', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => {
      state.party.members = []
      state.ose = { kept_roll: KEPT_LOW_INT }
    },
  })
  await page.goto(harness.url)

  const form = page.getByRole('form', { name: 'Create your character' })
  await form.getByLabel('Class').selectOption('Elf')
  await form.getByLabel('Name').fill('Ilse')
  await form.getByRole('button', { name: 'Create a character' }).click()
  await expect(form.getByRole('alert')).toContainText('Elf needs INT 9')
})

test('the fake test ruleset makes a character through its own form', async ({ page, launch }) => {
  // A new campaign holds no map, so its screen keeps "Start the campaign" after the character opens session 1.
  const harness = await launch({
    ruleset: 'fake',
    editState: (state) => {
      state.party.members = []
      state.maps = {}
      state.active_map = null
    },
  })
  await page.goto(harness.url)

  const form = page.getByRole('form', { name: 'Create your character' })
  await expect(form.getByRole('textbox')).toHaveCount(1)
  await expect(form.getByRole('combobox')).toHaveCount(0)
  await form.getByLabel('Name').fill('Wren')
  await form.getByRole('button', { name: 'Make a character' }).click()

  await expect(form).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Start the campaign' })).toBeEnabled()
  await enterTable(page)
  const card = page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Wren/ })
  await expect(card).toContainText('3/3')
})

test('a campaign whose ruleset has no creation procedure says so in place of the form', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => (state.party.members = []),
    editCampaign: (campaign) => (campaign.plugins = []),
  })
  await page.goto(harness.url)
  await enterTable(page)

  await expect(page.getByText('has no creation procedure')).toBeVisible()
  await expect(page.getByRole('form', { name: 'Create your character' })).toHaveCount(0)
})

test('the ideas of the Referee render their markdown', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => (state.party.members = []),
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
    ruleset: 'fake', editState: (state) => (state.party.members = []),
    dice: [], referee: [[{ say: 'A thief who relies on [[rule:fake.push]].' }]],
  })
  await page.goto(harness.url)
  await page.getByRole('button', { name: 'Ask the Referee for ideas' }).click()

  const screen = page.getByRole('main')
  await expect(screen).toContainText('A thief who relies on Pushing On.')
  await expect(screen.getByRole('link')).toHaveCount(0)
})
