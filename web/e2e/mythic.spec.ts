import type { Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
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

test('the player adds, edits, draws and removes list entries, and a linked entry opens its record', async ({ page, launch }) => {
  const harness = await launch({ dice: [3], editCampaign: (campaign) => campaign.plugins.push('mythic') })
  mkdirSync(join(harness.campaign, 'vault', 'NPCs'), { recursive: true })
  writeFileSync(join(harness.campaign, 'vault', 'NPCs', 'Old Maud.md'), '# Old Maud\n\nShe keeps the ferry.\n')
  await page.goto(harness.url)
  await enterTable(page)
  await page.locator('[data-dock="right"]').getByRole('button', { name: 'Mythic', exact: true }).click()
  const characters = panel(page).getByRole('region', { name: 'Characters' })

  const add = characters.getByRole('form', { name: 'Add a character' })
  await add.getByLabel('New character').fill('Old Maud')
  await add.getByLabel('Lines').selectOption('2')
  await add.getByLabel('Record').fill('NPCs/Old Maud')
  await add.getByRole('button', { name: 'Add' }).click()
  await add.getByLabel('New character').fill('The ferryman')
  await add.getByRole('button', { name: 'Add' }).click()
  await expect(characters.getByText('3/25 lines')).toBeVisible()
  await expect(page.locator('.chat').getByText('Character added: Old Maud (2 lines).')).toHaveCount(1)

  await characters.getByRole('button', { name: 'Edit The ferryman' }).click()
  const edit = characters.getByRole('form', { name: 'Edit The ferryman' })
  await edit.getByLabel('Text').fill('The drowned ferryman')
  await edit.getByRole('button', { name: 'Save' }).click()
  await expect(characters.getByText('The drowned ferryman')).toBeVisible()

  await characters.getByRole('button', { name: 'Draw' }).click()
  await expect(page.locator('article.card').filter({ hasText: 'Character drawn: Old Maud (line 2 of 3).' })).toHaveCount(1)

  await characters.getByRole('button', { name: 'Old Maud', exact: true }).click()
  await expect(page.locator('section.panel[data-panel="reader"]').getByRole('article', { name: 'Record Old Maud' })).toContainText('She keeps the ferry.')

  // The markdown panel shares the right dock, so the Mythic panel needs its tab again.
  await page.locator('[data-dock="right"]').getByRole('button', { name: 'Mythic', exact: true }).click()
  await characters.getByRole('button', { name: 'Remove The drowned ferryman' }).click()
  await expect(characters.getByText('2/25 lines')).toBeVisible()
  await expect(characters.getByText('The drowned ferryman')).toHaveCount(0)
})

test('a full list refuses a 26th line', async ({ page, launch }) => {
  const threads = Array.from({ length: 9 }, (_, i) => ({ id: `e${i + 1}`, text: `Thread ${i + 1}`, lines: i < 8 ? 3 : 1, record: null }))
  const harness = await launch({
    editCampaign: (campaign) => campaign.plugins.push('mythic'),
    editState: (state) => { state.mythic = { chaos_factor: 5, threads, characters: [], next_entry: 10 } },
  })
  await page.goto(harness.url)
  await enterTable(page)
  await page.locator('[data-dock="right"]').getByRole('button', { name: 'Mythic', exact: true }).click()
  const list = panel(page).getByRole('region', { name: 'Threads' })

  await expect(list.getByText('25/25 lines')).toBeVisible()
  await list.getByLabel('New thread').fill('One too many')
  await expect(list.getByRole('button', { name: 'Add' })).toBeDisabled()
})

test('a campaign without Mythic has no Mythic panel', async ({ page, launch }) => {
  const harness = await launch()
  await page.goto(harness.url)
  await enterTable(page)

  await expect(page.locator('[data-dock="right"]').getByRole('button', { name: 'Party', exact: true })).toBeVisible()
  await expect(page.locator('[data-dock="right"]').getByRole('button', { name: 'Mythic', exact: true })).toHaveCount(0)
})

test('the player starts a scene, which shows its Scene Adjustment, and ends it on the answer to the Referee suggestion', async ({ page, launch }) => {
  const endScene = { tool: 'mcp__engine__mythic-end_scene', input: { suggestion: 'up', reason: 'The ferryman fled with the toll.' } }
  const harness = await launch({
    dice: [3, 2], referee: [[{ call: endScene }]], editCampaign: (campaign) => campaign.plugins.push('mythic'),
  })
  await page.goto(harness.url)
  await enterTable(page)
  await page.locator('[data-dock="right"]').getByRole('button', { name: 'Mythic', exact: true }).click()
  const scene = panel(page).getByRole('form', { name: 'Scene' })
  await expect(scene.getByRole('status', { name: 'Scene count' })).toHaveText('0')

  await scene.getByLabel('Expected').fill('The ferry waits at the dock.')
  await scene.getByRole('button', { name: 'Start scene' }).click()
  const start = page.locator('article.card').filter({ hasText: 'Scene 1: altered scene' })
  await expect(start.locator('.outcome')).toHaveText('Altered scene')
  await expect(start).toContainText('Expected: The ferry waits at the dock.')
  await expect(page.locator('article.card').filter({ hasText: 'Scene adjustment: Add A Character.' }).locator('.outcome')).toHaveText('Add A Character')

  await scene.getByRole('button', { name: 'End scene' }).click()
  const judgment = page.locator('article.judgment')
  await expect(judgment).toContainText('does the chaos factor go up')
  await expect(judgment).toContainText('The ferryman fled with the toll.')
  await judgment.getByRole('button', { name: 'down' }).click()

  await expect(page.locator('article.card').filter({ hasText: 'Scene 1 ends. Chaos factor 5 → 4.' })).toHaveCount(1)
  await expect(panel(page).getByRole('group', { name: 'Chaos factor' }).getByRole('button', { pressed: true })).toHaveText('4')
  await expect(scene.getByRole('status', { name: 'Scene count' })).toHaveText('1')
})

test('with no Referee the player ends the scene on a chaos call that has no suggestion', async ({ page, launch }) => {
  const harness = await launch({ editCampaign: (campaign) => campaign.plugins.push('mythic') })
  await page.goto(harness.url)
  await enterTable(page)
  await page.locator('[data-dock="right"]').getByRole('button', { name: 'Mythic', exact: true }).click()
  const scene = panel(page).getByRole('form', { name: 'Scene' })

  await scene.getByRole('button', { name: 'End scene' }).click()
  const judgment = page.locator('article.judgment')
  await expect(judgment).toContainText('does the chaos factor go up')
  await expect(judgment).not.toContainText('The Referee suggests')
  await page.screenshot({ path: 'e2e-output/screenshots/end-scene-no-referee.png' })
  await judgment.getByRole('button', { name: 'up' }).click()

  await expect(page.locator('article.card').filter({ hasText: 'Scene 1 ends. Chaos factor 5 → 6.' })).toHaveCount(1)
  await expect(scene.getByRole('status', { name: 'Scene count' })).toHaveText('1')
})
