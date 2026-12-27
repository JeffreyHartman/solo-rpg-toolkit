import { enterTable, expect, test } from './fixtures.ts'

const BRANNOC = {
  id: 'c1', name: 'Brannoc', hp: { value: 6, max: 6 },
  abilities: { STR: 14, INT: 9, WIS: 10, DEX: 12, CON: 11, CHA: 8 },
  saves: { death: 12, wands: 13, paralysis: 14, breath: 15, spells: 16 },
}

const RUBBLE = {
  kind: 'obstacle', status: 'open', roll: 9, result: 'Obstacle', edge: 0,
  detail: { table: 'quickstart/obstacle-a-osr', roll: 3, result: 'Fake rubble' },
  dc: { table: 'quickstart/difficulty-class-a-osr', roll: 12, result: 'Normal', modifier: 0, edge: 0 },
}

test('a check against an obstacle asks the player for the ability or save, and the pick rolls the OSE check', async ({ page, launch }) => {
  const harness = await launch({
    dice: [9],
    editState: (state) => {
      state.party.members = [BRANNOC]
      state.flextale = { encounter: { rolls: [{ map: state.active_map, area: 'gate', table: 'quickstart/hallway-encounter-a', source: 'new area', outcomes: [RUBBLE] }], visited: {}, backtracks: 0 } }
    },
  })
  await page.goto(harness.url)
  await enterTable(page)

  await page.getByRole('button', { name: 'Roll…' }).click()
  await page.getByRole('menu', { name: 'Procedures' }).getByRole('menuitem', { name: 'Check against the trap or obstacle' }).click()
  const form = page.getByRole('dialog', { name: 'Check against the trap or obstacle' })
  await expect(form.getByLabel('Character').locator('option:checked')).toHaveText('Brannoc')
  await form.getByRole('button', { name: 'Roll', exact: true }).click()

  const judgment = page.locator('article.judgment')
  await expect(judgment).toContainText('Brannoc faces the obstacle: Fake rubble. Which ability or save does Brannoc roll for this normal check?')
  await expect(judgment.getByRole('button')).toHaveText(['STR', 'INT', 'WIS', 'DEX', 'CON', 'CHA', 'save vs death', 'save vs wands', 'save vs paralysis', 'save vs breath', 'save vs spells'])
  await judgment.getByRole('button', { name: 'DEX' }).click()

  await expect(judgment).toHaveCount(0)
  const card = page.locator('article.card').filter({ hasText: 'Brannoc checks DEX (normal)' })
  await expect(card.locator('.outcome')).toHaveText('Success')
  await expect(card).toContainText('rolled 9, needs 12 or less')
  await expect(page.locator('section.panel[data-panel="chat"]')).not.toContainText('check_resolved')
})
