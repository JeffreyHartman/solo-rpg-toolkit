import type { Page } from '@playwright/test'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { enterTable, expect, test } from './fixtures.ts'
import type { Harness } from './harness.ts'

/** A markdown table of `count` columns, `Column 1` to `Column <count>`, with one row of cells. */
function wideTable(count: number): string {
  const columns = Array.from({ length: count }, (_, i) => i + 1)
  return [`| ${columns.map((n) => `Column ${n}`).join(' | ')} |`, `|${' --- |'.repeat(count)}`, `| ${columns.map((n) => `cell ${n}`).join(' | ')} |`].join('\n')
}

// Synthetic records. `Old Mag` has two notes, so a bare link to her shows a list.
const RECORDS: Record<string, string> = {
  'NPCs/Old Maud.md': '---\nname: Old Maud\ntype: npc\n---\n# Old Maud\n\nShe keeps the ferry. She was born at [[Locations/Long Hall|the long hall]] and fears [[Nobody Here]].\n',
  'Locations/Long Hall.md': '# Long Hall\n\nA cold hall under the keep.\n',
  'Locations/The Old Keep.md': '# The Old Keep\n\nA ruin on the hill.\n',
  'Threads/The Drowned Bell.md': '# The Drowned Bell\n\nA bell rings under the water.\n',
  'NPCs/Old Mag.md': '# Old Mag\n\nThe ferry keeper.\n',
  'Threads/The Ledger.md': `# The Ledger\n\n${wideTable(14)}\n`,
  'Lore & World/Old Mag.md': '# Old Mag\n\nA song.\n',
  'Threads/The Watcher.md':
    '# The Watcher\n\nIt sees you.\n\n![eye](https://tracker.example/eye.png)\n\n'
    + '<img src="//tracker.example/pixel.gif"><p style="background:url(https://tracker.example/bg.png)">Dark.</p>\n',
}

/** Writes the records into the vault of `harness`, and a Referee secret that a vault symlink points to. */
function writeRecords(harness: Harness) {
  const vault = join(harness.campaign, 'vault')
  for (const [path, text] of Object.entries(RECORDS)) {
    mkdirSync(dirname(join(vault, path)), { recursive: true })
    writeFileSync(join(vault, path), text)
  }
  mkdirSync(join(harness.campaign, 'referee'), { recursive: true })
  writeFileSync(join(harness.campaign, 'referee', 'Plot.md'), '# Plot\n\nThe secret.\n')
  symlinkSync(join(harness.campaign, 'referee', 'Plot.md'), join(vault, 'NPCs', 'Plot.md'))
}

/** The first map has a record, and Old Maud stands with the party. */
const withMaud = (state: Record<string, any>) => {
  const map = state.maps[state.active_map]
  map.record = 'Locations/The Old Keep'
  const party = map.tokens.find((t: { kind: string }) => t.kind === 'party')
  map.tokens.push({ id: 'npc-1', kind: 'npc', ref: 'Old Maud', area: party.area, x: null, y: null })
}

const reader = (page: Page) => page.locator('section.panel[data-panel="reader"]')
const record = (page: Page, name: string) => reader(page).getByRole('article', { name: `Record ${name}` })

async function open(page: Page, launch: any) {
  const harness = await launch({ editState: withMaud })
  writeRecords(harness)
  let socket: any
  await page.routeWebSocket(/\/ws$/, (ws: any) => {
    socket = ws
    ws.connectToServer()
  })
  await page.goto(harness.url)
  await enterTable(page)
  // The `history` reply clears the chat, so narration goes after its session card.
  await page.getByText('Session 1 starts').waitFor()
  const narrate = (text: string) => {
    socket.send(JSON.stringify({ type: 'referee', event: { type: 'text', text } }))
    socket.send(JSON.stringify({ type: 'referee', event: { type: 'done' } }))
  }
  return { narrate }
}

test('a record link in narration opens the record, a link inside it opens the next, and Back returns', async ({ page, launch }) => {
  const { narrate } = await open(page, launch)
  narrate('You meet [[Old Maud]] and hear of [[Nobody Here]] and [[Plot]].')

  const narration = page.locator('.narration').last()
  await expect(narration).toContainText('You meet Old Maud and hear of Nobody Here and Plot.')
  await expect(narration.getByRole('button')).toHaveCount(1)

  await narration.getByRole('button', { name: 'Old Maud' }).click()
  const maud = record(page, 'Old Maud')
  await expect(maud).toContainText('She keeps the ferry.')
  await expect(maud).not.toContainText('type: npc')
  await expect(maud.getByRole('link')).toHaveCount(1)
  await expect(maud).toContainText('fears Nobody Here.')

  await maud.getByRole('link', { name: 'the long hall' }).click()
  await expect(record(page, 'Long Hall')).toContainText('A cold hall under the keep.')

  await reader(page).getByRole('button', { name: 'Back' }).click()
  await expect(record(page, 'Old Maud')).toContainText('She keeps the ferry.')
})

test('a name with two matches shows a list to pick from', async ({ page, launch }) => {
  const { narrate } = await open(page, launch)
  narrate('[[Old Mag]] waves.')

  await page.locator('.narration').last().getByRole('button', { name: 'Old Mag' }).click()
  const list = reader(page).getByRole('list', { name: 'Records called Old Mag' })
  await expect(list.getByRole('button')).toHaveText(['Lore & World/Old Mag', 'NPCs/Old Mag'])

  await list.getByRole('button', { name: 'NPCs/Old Mag' }).click()
  await expect(record(page, 'Old Mag')).toContainText('The ferry keeper.')
})

test('the title search finds a record that no link names, and never a secret', async ({ page, launch }) => {
  await open(page, launch)
  await page.locator('[data-dock="right"]').getByRole('button', { name: 'Rules & notes', exact: true }).click()

  await reader(page).getByRole('searchbox', { name: 'Search records' }).fill('drowned')
  await reader(page).getByRole('searchbox', { name: 'Search records' }).press('Enter')
  await reader(page).getByRole('button', { name: 'Threads/The Drowned Bell' }).click()
  await expect(record(page, 'The Drowned Bell')).toContainText('A bell rings under the water.')

  await reader(page).getByRole('searchbox', { name: 'Search records' }).fill('plot')
  await reader(page).getByRole('searchbox', { name: 'Search records' }).press('Enter')
  await expect(reader(page)).toContainText('No record title holds “plot”.')
})

test('the maps list opens the record of a map, and a click on an NPC token opens its record', async ({ page, launch }) => {
  await open(page, launch)
  await page.locator('[data-dock="right"]').getByRole('button', { name: 'Maps', exact: true }).click()
  await page.locator('section.panel[data-panel="maps"]').getByRole('button', { name: 'Record' }).click()
  await expect(record(page, 'The Old Keep')).toContainText('A ruin on the hill.')

  await page.getByRole('application', { name: /^Map/ }).locator('[data-token="npc-1"]').click()
  await expect(record(page, 'Old Maud')).toContainText('She keeps the ferry.')
})

test('a record loads no image or style from another host', async ({ page, launch }) => {
  await open(page, launch)
  const remote: string[] = []
  await page.route(/tracker\.example/, (route) => {
    remote.push(route.request().url())
    return route.abort()
  })
  await page.locator('[data-dock="right"]').getByRole('button', { name: 'Rules & notes', exact: true }).click()
  await reader(page).getByRole('searchbox', { name: 'Search records' }).fill('watcher')
  await reader(page).getByRole('searchbox', { name: 'Search records' }).press('Enter')
  await reader(page).getByRole('button', { name: 'Threads/The Watcher' }).click()

  const watcher = record(page, 'The Watcher')
  await expect(watcher).toContainText('Dark.')
  await expect(watcher.locator('[src], [style]')).toHaveCount(0)
  expect(remote).toEqual([])
})

test('a record table wider than the panel scrolls inside the panel', async ({ page, launch }) => {
  await open(page, launch)
  await page.locator('[data-dock="right"]').getByRole('button', { name: 'Rules & notes', exact: true }).click()
  await reader(page).getByRole('searchbox', { name: 'Search records' }).fill('ledger')
  await reader(page).getByRole('searchbox', { name: 'Search records' }).press('Enter')
  await reader(page).getByRole('button', { name: 'Threads/The Ledger' }).click()

  const ledger = record(page, 'The Ledger')
  const table = ledger.locator('table', { hasText: 'Column 14' })
  const panel = (await ledger.boundingBox())!
  const box = (await table.boundingBox())!
  expect(box.x + box.width).toBeLessThanOrEqual(panel.x + panel.width + 1)
  await table.getByText('cell 14').scrollIntoViewIfNeeded()
  await expect(table.getByText('cell 14')).toBeInViewport()
  expect(await table.evaluate((el: any) => el.scrollLeft)).toBeGreaterThan(0)
})
