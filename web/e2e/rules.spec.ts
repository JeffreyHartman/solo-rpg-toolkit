import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FAKE_RULES, fakeShelf } from './harness.ts'
import { enterTable, expect, goTo, sendMessage, test } from './fixtures.ts'

const WREN = { id: 'c1', name: 'Wren', grit: { value: 3, max: 5 } }

async function pushOnce(page: any, launch: any, rules?: string, testImporters = false) {
  const harness = await launch({
    ruleset: 'fake', dice: [3], rules, testImporters, editState: (state: any) => (state.party.members = [WREN]),
  })
  let socket: any
  await page.routeWebSocket(/\/ws$/, (ws: any) => {
    socket = ws
    ws.connectToServer()
  })
  await page.goto(harness.url)
  await enterTable(page)
  await sendMessage(harness, { type: 'act', command: { type: 'procedure', name: 'fake.push', inputs: { member: 'c1' } } })
  await page.locator('article.card').waitFor()
  const narrate = (text: string) => {
    socket.send(JSON.stringify({ type: 'referee', event: { type: 'text', text } }))
    socket.send(JSON.stringify({ type: 'referee', event: { type: 'done' } }))
  }
  return { narrate }
}

const tab = (page: any) => page.locator('[data-dock="right"]').getByRole('button', { name: 'Rules & notes', exact: true })
const reader = (page: any) => page.locator('section.panel[data-panel="reader"]')

test('a click on a card citation shows that rule section, and only that section', async ({ page, launch }) => {
  await pushOnce(page, launch, FAKE_RULES)

  await page.locator('article.card cite').getByRole('button').click()

  const rule = reader(page).getByRole('article', { name: 'Rule Pushing On' })
  await expect(rule.locator('h2').first()).toHaveText('Pushing On')
  await expect(rule).toContainText('Fake Rules, p. 3')
  await expect(rule).toContainText('When a character presses forward')
  await expect(rule.locator('table td').first()).toHaveText('5-6')
  await expect(rule).toContainText('When Grit Runs Out')
  await expect(rule).not.toContainText('Resting')
  await expect(rule).not.toContainText('Synthetic text for the browser tests')
})

test('a table wider than the panel scrolls inside the panel', async ({ page, launch }) => {
  const rules = mkdtempSync(join(tmpdir(), 'wide-rules-'))
  cpSync(FAKE_RULES, rules, { recursive: true })
  const file = join(rules, 'fake', 'fake.md')
  const columns = Array.from({ length: 14 }, (_, i) => i + 1)
  const wide = [`| ${columns.map((n) => `Column ${n}`).join(' | ')} |`, `|${' --- |'.repeat(14)}`, `| ${columns.map((n) => `cell ${n}`).join(' | ')} |`]
  writeFileSync(file, readFileSync(file, 'utf8').replace('### When Grit', `${wide.join('\n')}\n\n### When Grit`))
  await pushOnce(page, launch, rules)

  await page.locator('article.card cite').getByRole('button').click()

  const rule = reader(page).getByRole('article', { name: 'Rule Pushing On' })
  const table = rule.locator('table', { hasText: 'Column 14' })
  const panel = (await rule.boundingBox())!
  const box = (await table.boundingBox())!
  expect(box.x + box.width).toBeLessThanOrEqual(panel.x + panel.width + 1)
  await table.getByText('cell 14').scrollIntoViewIfNeeded()
  await expect(table.getByText('cell 14')).toBeInViewport()
  expect(await table.evaluate((el: any) => el.scrollLeft)).toBeGreaterThan(0)
})

test('with no rules library the panel shows the book, the section and the pages with the message', async ({ page, launch }) => {
  await pushOnce(page, launch)

  await page.locator('article.card cite').getByRole('button').click()

  const rule = reader(page).getByRole('article', { name: 'Rule Pushing On' })
  await expect(rule).toContainText('Fake Rules, p. 3')
  await expect(rule).toContainText('No local text. See the book. To read it here, import your books, or put the book as markdown files in')
  await expect(rule.locator('code')).toHaveText(/rules\/fake$/)
  await expect(tab(page)).toBeVisible()
})

test('a rule link in narration opens the panel, and an unknown key shows as plain text with a folded note', async ({ page, launch }) => {
  const { narrate } = await pushOnce(page, launch, FAKE_RULES)

  narrate('You may push on, as [[rule:fake.push]] allows, but [[rule:fake.leap]] is no rule.')

  const narration = page.locator('.narration').last()
  await expect(narration).toContainText('You may push on, as Pushing On allows, but fake.leap is no rule.')
  await expect(narration.getByRole('button')).toHaveCount(1)
  const note = page.locator('details.notes').last()
  await expect(note).not.toHaveAttribute('open')
  await expect(note.locator('summary')).toHaveText('Harness notes (1)')
  await expect(note).toContainText("'fake.leap'")

  await narration.getByRole('button', { name: 'Pushing On' }).click()
  await expect(reader(page).getByRole('article', { name: 'Rule Pushing On' })).toContainText('When a character presses forward')
})

test('the No local text message links to the Books screen, and the rule reads after an import', async ({ page, launch }) => {
  const shelf = fakeShelf()
  await pushOnce(page, launch, undefined, true)
  await page.locator('article.card cite').getByRole('button').click()
  const rule = reader(page).getByRole('article', { name: 'Rule Pushing On' })

  await rule.getByRole('button', { name: 'import your books' }).click()
  const row = page.getByRole('article', { name: 'Fake Rules' })
  await row.getByRole('button', { name: 'Choose…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Choose books for Fake Rules' })
  await goTo(dialog, shelf)
  await dialog.getByRole('button', { name: 'Choose this folder' }).click()
  await row.getByRole('button', { name: 'Import' }).click()
  await expect(row.getByLabel('Last import of Fake Rules')).toBeVisible()
  await page.getByRole('main', { name: 'Books' }).getByRole('button', { name: 'Back' }).click()
  await page.locator('article.card cite').getByRole('button').click()

  await expect(rule).toContainText('When a character presses forward')
})
