// Close without write-up after a failed End session, then the owed write-up at the next start.
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './fixtures.ts'

const DICE = [...Array(18).fill(4), 6] // Tess: 3d6 x6, d8 hit points

const NOTE = 'Sessions/Session 001 - Late Notes.md'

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
  [{ fail: 'You have hit your plan limit.' }],
  [
    { call: { tool: 'Write', input: { file_path: NOTE, content: '---\ntype: session\nsession: 1\n---\n# Late Notes\n' } } },
    { say: 'Wrote the owed note.' },
  ],
  [{ say: 'Last time, Tess waited at the gate.' }],
]

test('a failed write-up closes without its note, and the next start writes it', async ({ page, launchScripted }) => {
  const harness = await launchScripted({ dice: DICE, referee: REFEREE })
  await page.goto(harness.url)
  await page.getByLabel('Name', { exact: true }).fill('Late Notes')
  await page.getByRole('button', { name: 'Create' }).click()
  const start = page.getByRole('button', { name: 'Start the campaign' })
  await expect(start).toBeDisabled()
  await page.getByLabel('Name', { exact: true }).fill('Tess')
  await page.getByRole('button', { name: 'Create a character' }).click()
  await start.click()
  await expect(page.getByText('Tess waits at the gate.')).toBeVisible()

  page.once('dialog', (dialog) => dialog.accept())
  await page.getByRole('button', { name: 'End session' }).click()
  await expect(page.getByText('End session failed; the session stays open.')).toBeVisible()
  await page.getByRole('button', { name: 'Close without write-up' }).click()

  await expect(page.getByText('Session 2 begins.')).toBeVisible()
  await expect(page.getByRole('listitem').filter({ hasText: 'Session 1' })).toContainText('no session note')
  await page.getByRole('button', { name: 'Start a new session' }).click()
  await expect(page.getByLabel('Session 2 starts')).toBeVisible()
  await expect(page.getByText('Last time, Tess waited at the gate.')).toBeVisible()
  const vault = join(harness.campaigns, readdirSync(harness.campaigns)[0], 'vault')
  expect(existsSync(join(vault, NOTE))).toBe(true)
})
