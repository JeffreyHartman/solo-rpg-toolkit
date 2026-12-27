// Out-of-character messages from the player, sent with the toggle beside the chat input and with the `//` prefix.
import type { Page } from '@playwright/test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './fixtures.ts'

const DICE = [...Array(18).fill(4), 6] // Tess: 3d6 x6, d8 hit points

const GATE = {
  source: 'referee', map: 'approach', name: 'The Gate', reason: 'Where the campaign starts.', size: [100, 30],
  areas: [
    { id: 'road', name: 'Road', shape: [{ rect: [0, 0, 40, 30] }] },
    { id: 'gate', name: 'Gate', shape: [{ rect: [60, 0, 40, 30] }] },
  ],
  connections: [{ id: 'lane', a: 'road', b: 'gate', label: 'lane' }],
}

const REFEREE = [
  [
    { call: { tool: 'mcp__engine__make_map', input: GATE } },
    { call: { tool: 'mcp__engine__place_party', input: { map: 'approach', area: 'gate', reason: 'Tess arrives.' } } },
    { say: 'Tess waits at the gate.' },
  ],
  [{ say: 'Then **he will not** help.' }],
  [{ call: { tool: 'mcp__engine__out_of_character_note', input: { text: 'He lies, then.' } } }],
  [
    { call: { tool: 'mcp__engine__out_of_character_note', input: { text: 'No tool rings a bell.' } } },
    { say: 'Tess knocks.' },
  ],
]

/** Both answers of the Referee show open, and its note in the turn of play is collapsed. */
async function expectAnswers(page: Page): Promise<void> {
  const answers = page.locator('.turn', { has: page.locator('.speaker', { hasText: /Referee\s*out of character/ }) })
  await expect(answers.locator('.said')).toHaveText(['Then he will not help.', 'He lies, then.'])
  await expect(answers.locator('strong')).toHaveText('he will not')
  await expect(page.getByText('Out-of-character note')).toHaveCount(1)
  await expect(page.getByText('No tool rings a bell.')).toBeHidden()
}

test('the toggle and the // prefix send out-of-character messages', async ({ page, launchScripted }) => {
  const harness = await launchScripted({ dice: DICE, referee: REFEREE })
  await page.goto(harness.url)
  await page.getByLabel('Name', { exact: true }).fill('Table Talk')
  await page.getByRole('button', { name: 'Create' }).click()
  const start = page.getByRole('button', { name: 'Start the campaign' })
  await expect(start).toBeDisabled()
  await page.getByLabel('Name', { exact: true }).fill('Tess')
  await page.getByRole('button', { name: 'Create a character' }).click()
  await start.click()
  await expect(page.getByText('Tess waits at the gate.')).toBeVisible()

  const box = page.getByLabel('Free text for the Referee')
  const toggle = page.getByRole('button', { name: 'Out of character' })
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await box.fill('The fate check means the guard will not help.')
  await box.press('Enter')
  await expect(page.getByText('Then he will not help.')).toBeVisible()
  await toggle.click()

  await box.fill('// The meaning roll reads as a lie.')
  await box.press('Enter')
  await expect(page.getByText('He lies, then.')).toBeVisible()

  await box.fill('I knock.')
  await box.press('Enter')
  await expect(page.getByText('Tess knocks.')).toBeVisible()

  const ooc = page.locator('.turn.ooc-player')
  await expect(ooc).toHaveCount(2)
  await expect(ooc.first().locator('.speaker')).toContainText('out of character')
  await expect(ooc.first().locator('.said')).toHaveText('The fate check means the guard will not help.')
  await expect(ooc.nth(1).locator('.said')).toHaveText('The meaning roll reads as a lie.')
  await expect(page.locator('.turn.player:not(.ooc-player) .said')).toHaveText('I knock.')

  await expectAnswers(page)

  const raw = join(harness.campaigns, readdirSync(harness.campaigns)[0]!, 'vault', 'Sessions', 'Raw', 'Session 001.md')
  const log = readFileSync(raw, 'utf8')
  expect(log).toContain('- Player (out of character): The fate check means the guard will not help.\n')
  expect(log).toContain('- Player (out of character): The meaning roll reads as a lie.\n')
  expect(log).toContain('- Referee (out of character): Then **he will not** help.\n')
  expect(log).toContain('- Player: I knock.\n')

  await page.reload()
  await page.getByRole('button', { name: /Continue|Resume/ }).first().click()
  await expect(page.locator('.turn.ooc-player')).toHaveCount(2)
  await expectAnswers(page)
})
