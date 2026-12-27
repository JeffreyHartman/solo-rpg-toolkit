import type { Page } from '@playwright/test'
import { enterTable, expect, test } from './fixtures.ts'

const CITE = { rule: 'ose.attack_rolls', book: 'OSE', section: 'Attack', pages: '1' }
const card = (fields: object) => ({
  type: 'mechanics', dice: '', rolls: [], total: null, tone: 'mixed', outcome: 'x', outcome_label: 'X', text: '', cite: CITE, ...fields,
})

/** Opens the table and replays `entries` through the socket as a `history` message, the way a reload does. */
async function replay(page: Page, launch: any, entries: object[]) {
  const harness = await launch()
  let toPage: (raw: string) => void = () => {}
  await page.routeWebSocket(/\/ws$/, (ws) => {
    const server = ws.connectToServer()
    toPage = (raw) => ws.send(raw)
    ws.onMessage((raw) => server.send(raw))
    server.onMessage((raw) => ws.send(raw))
  })
  await page.goto(harness.url)
  await enterTable(page)
  await page.getByText('Gatehouse').first().waitFor()
  toPage(JSON.stringify({ type: 'history', entries }))
}

const events = (...list: object[]) => ({ type: 'events', events: list })

test('a player sheet edit shows no card in the chat, and a Referee edit still does', async ({ page, launch }) => {
  await replay(page, launch, [
    events(
      card({ procedure: 'set_field', outcome_label: 'Player edit', text: 'Player edit. Ralph: Ability scores STR 8 → 16' }),
      card({ procedure: 'edit', outcome_label: 'Referee edit', text: 'Ralph lights a lantern.' }),
    ),
  ])

  await expect(page.locator('article.card')).toHaveCount(1)
  await expect(page.locator('article.card')).toContainText('Ralph lights a lantern.')
  await expect(page.getByText('Player edit')).toHaveCount(0)
})

test('the Details button shows only on a card that has details', async ({ page, launch }) => {
  await replay(page, launch, [
    events(
      card({ procedure: 'edit', outcome_label: 'Referee edit', text: 'Ralph lights a lantern.' }),
      card({ procedure: 'ose.search', outcome_label: 'Nothing found', text: 'Search: rolled 6.', dice: 'd6', rolls: [6], total: 6, detail: 'd6 6, a 1 succeeds' }),
    ),
  ])

  const [edit, search] = await page.locator('article.card').all()
  await expect(edit.getByRole('button', { name: /Details/ })).toHaveCount(0)
  await search.getByRole('button', { name: 'Details' }).click()
  await expect(search).toContainText('d6 [6] = 6')
  await expect(search.getByRole('button', { name: 'Hide details' })).toBeVisible()
})

test('a citation that does not fit beside the buttons gets its own line', async ({ page, launch }) => {
  const details = { dice: 'd20', rolls: [12], total: 12, detail: 'd20 12' }
  await replay(page, launch, [
    events(
      card({ ...details }),
      card({ ...details, cite: { ...CITE, book: 'The Long Book of Invented Rules', section: 'Attacks With Thrown Lanterns' } }),
    ),
  ])

  const below = (at: number) => page.locator('article.card').nth(at).locator('.actions').evaluate((row) => {
    const [button, cite] = [row.querySelector('button')!, row.querySelector('cite')!].map((e) => e.getBoundingClientRect())
    return cite.top >= button.bottom
  })
  expect(await below(0)).toBe(false)
  expect(await below(1)).toBe(true)
})

test('a table card shows the name of its row, and Details shows the whole row above the dice', async ({ page, launch }) => {
  const row = 'Rubble: loose stones block the hall. A Strength check clears a way through.'
  await replay(page, launch, [
    events(card({ procedure: 'flextale.encounter_detail', outcome_label: 'Obstacle', text: 'Obstacle: Rubble', table_text: row, dice: 'd20', rolls: [3], total: 3 })),
  ])

  const table = page.locator('article.card')
  await expect(table.locator('.line')).toHaveText('Obstacle: Rubble')
  await expect(table).not.toContainText(row)
  await table.getByRole('button', { name: 'Details' }).click()
  await expect(table.locator('.detail p')).toHaveText([row, 'd20 [3] = 3'])
})

test('an attack card names the attacker and the target in its title', async ({ page, launch }) => {
  await replay(page, launch, [
    events(
      card({ procedure: 'ose.attack', outcome: 'hit', outcome_label: 'Hit', attacker: 'Ralph', defender: 'dog m1', text: 'Ralph attacks dog m1: rolled 21. Hit.' }),
      card({ procedure: 'ose.monster_attack', outcome: 'miss', outcome_label: 'Miss', attacker: 'dog m1', defender: 'Ralph', text: 'dog m1 attacks Ralph: rolled 7. Miss.' }),
    ),
  ])

  await expect(page.locator('article.card .outcome')).toHaveText(['Ralph attacks dog m1: Hit', 'dog m1 attacks Ralph: Miss'])
})

test('the damage card of an attack shows inside the attack card', async ({ page, launch }) => {
  const DAMAGE_CITE = { rule: 'ose.damage', book: 'OSE', section: 'Damage', pages: '2' }
  await replay(page, launch, [
    events(
      card({ procedure: 'ose.attack', outcome: 'hit', outcome_label: 'Hit', attacker: 'Ralph', defender: 'dog m1', dice: 'd20', rolls: [17], total: 17, text: 'Ralph attacks dog m1: rolled 17. Hit.' }),
      card({ procedure: 'ose.damage', joins: true, outcome_label: 'Damage', dice: '1d8', rolls: [5], total: 5, cite: DAMAGE_CITE, text: 'dog m1 takes 5 damage (1d8).' }),
      { type: 'ose.damage', target: 'm1', amount: 5, hp: 1, text: 'dog m1 has 1 HP left.' },
      card({ procedure: 'ose.damage', joins: true, outcome_label: 'Damage', dice: '1d4', rolls: [2], total: 2, cite: DAMAGE_CITE, text: 'Ralph takes 2 damage (1d4).' }),
    ),
  ])

  const cards = page.locator('article.card')
  await expect(cards).toHaveCount(2)
  await expect(cards.first().locator('.damage')).toContainText(/5\s*damage\s*1d8 \[5\]/)
  await expect(cards.first()).toContainText('dog m1 takes 5 damage (1d8).')
  await expect(cards.first().locator('cite').getByRole('button')).toHaveText(['OSE, Attack, p. 1', 'Damage, p. 2'])
  await expect(cards.nth(1)).toContainText('Ralph takes 2 damage (1d4).')
})

test('the damage of a fixed number shows no dice', async ({ page, launch }) => {
  await replay(page, launch, [
    events(
      card({ procedure: 'ose.monster_attack', outcome: 'hit', outcome_label: 'Hit', attacker: 'wasp m1, sting', defender: 'Ralph', dice: 'd20', rolls: [17], total: 17, text: 'wasp m1, sting attacks Ralph: rolled 17. Hit.' }),
      card({ procedure: 'ose.damage', joins: true, outcome_label: 'Damage', dice: '', rolls: [], total: 1, text: 'Ralph takes 1 damage.' }),
    ),
  ])

  await expect(page.locator('article.card .damage')).toHaveText(/^\s*1\s*damage\s*$/)
})

test('a new combat round starts with a divider in the chat', async ({ page, launch }) => {
  await replay(page, launch, [
    events(
      { type: 'round_started', round: 1, text: 'Round 1 starts.' },
      card({ procedure: 'ose.initiative', outcome_label: 'Party first', text: 'Round 1 initiative: party 5, monsters 2. The party act first.' }),
      card({ procedure: 'ose.attack', outcome_label: 'Hit', text: 'Ralph attacks dog m1: Hit.' }),
      { type: 'round_ended', round: 1, text: 'Round 1 ends.' },
      { type: 'round_started', round: 2, text: 'Round 2 starts.' },
      card({ procedure: 'ose.initiative', outcome_label: 'Monsters first', text: 'Round 2 initiative: party 1, monsters 6. The monsters act first.' }),
    ),
  ])

  const rounds = page.locator('.chat').getByRole('separator')
  await expect(rounds).toHaveText(['Round 1', 'Round 2'])
  await expect(rounds.first()).toBeVisible()
})

test('a card that a plugin marks as folded shows among the harness notes and has no card', async ({ page, launch }) => {
  await replay(page, launch, [
    events(
      card({ procedure: 'flextale.simple_ai_action', outcome_label: 'Attack', text: 'dog m1: Attack Main' }),
      card({ procedure: 'flextale.simple_ai_target', fold: true, outcome_label: 'First member standing', text: 'dog m1: Rearguard' }),
    ),
  ])

  await expect(page.locator('article.card')).toHaveCount(1)
  await expect(page.locator('article.card')).toContainText('Attack Main')
  const notes = page.locator('details.notes')
  await expect(notes.locator('summary')).toContainText('Harness notes (1)')
  await notes.locator('summary').click()
  await expect(notes).toContainText('dog m1: Rearguard')
})
