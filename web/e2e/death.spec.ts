import { mkdirSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { enterTable, expect, giveItems, test } from './fixtures.ts'

const shots = 'e2e-output/screenshots'
mkdirSync(shots, { recursive: true })

/** Brannoc at 2 HP in the gatehouse, in a fight against one goblin that has not acted yet. */
const lastStand = (state: Record<string, any>) => {
  state.party.members = [{
    id: 'c1', name: 'Brannoc', class: 'Fighter', level: 1, hp: { value: 2, max: 6 }, ac: 5, hit_die: 'd8',
    abilities: { STR: 14, DEX: 12, CON: 11, INT: 9, WIS: 10, CHA: 8 },
    saves: { death: 12, wands: 13, paralysis: 14, breath: 15, spells: 16 },
  }]
  state.next_ids = { ...state.next_ids, c: 1 }
  state.items = []
  giveItems(state, 'c1', [['Sword', 1], ['Torch', 3]])
  state.maps[state.active_map].tokens.push({ id: 'monster-1', kind: 'monster', ref: 'goblin', label: 'goblin', area: 'gate', x: 12, y: 68 })
  state.combat = {
    map: state.active_map, round: 1, phase_label: 'party acts',
    rows: [{ id: 'm1', name: 'goblin', token: 'monster-1', out: false, hp: { value: 4, max: 4 }, status: 'alive' }],
    plugins: { ose: { phase: 'party', first: 'party', acted: [], waiting: [], outcomes: [], stats: {
      m1: { ac: 6, thac0: 19, damage: '1d6', generic: false },
    } } },
  }
}

// Brannoc's attack d20 misses. The goblin's d20 hits and its d6 deals 6. Wren's 3d6 for each ability, then a d8 hit die.
const DICE = [2, 20, 6, ...Array<number>(18).fill(4), 5]

const REFEREE = [
  [
    {
      call: {
        tool: 'mcp__engine__ose-monster_action',
        input: { monster: 'm1', kind: 'attack', target: 'c1', action: 'slashes at his throat', reason: 'The goblin presses its advantage.' },
      },
    },
    { say: "The goblin's notched blade finds the gap above Brannoc's collar. He sinks to the flagstones and is still." },
  ],
  [
    { call: { tool: 'mcp__engine__edit', input: { who: 'c1', change: 'condition', value: 'ghost', reason: 'Brannoc rises as a ghost.' } } },
    { say: 'A cold draft stirs the torchlight. A pale Brannoc stands over his own body, and the goblin flees, shrieking.' },
  ],
]

const shot = (page: Page, name: string) => page.screenshot({ path: `${shots}/${name}.png` })

test('the last character dies, the player plays on as a ghost, and a new character replaces him', async ({ page, launch }) => {
  const harness = await launch({ editState: lastStand, editCampaign: (c) => { c.plugins = ['ose'] }, dice: DICE, referee: REFEREE })
  await page.goto(harness.url)
  await enterTable(page)

  await page.getByRole('button', { name: 'Brannoc attacks goblin m1 (4 HP)' }).click()
  const death = page.locator('article.card[data-outcome="dead"]')
  await expect(death).toContainText('Brannoc drops to 0 HP and dies.')
  await expect(page.getByText('He sinks to the flagstones')).toBeVisible()
  await shot(page, 'death-killing-blow')

  const offer = page.getByTestId('fallen-offer')
  await expect(offer).toContainText('Brannoc is dead')
  await expect(page.locator('nav.actions').getByRole('button')).toHaveText(['Ask the Referee'])
  await shot(page, 'death-offer')
  await death.screenshot({ path: `${shots}/death-card.png` })

  const card = page.locator('button.card[data-dead="true"]')
  await expect(card).toContainText('dead')
  await card.screenshot({ path: `${shots}/death-party-panel.png` })

  await offer.getByRole('button', { name: 'Play on' }).click()
  await expect(offer).toHaveCount(0)
  await page.getByRole('textbox', { name: 'Free text for the Referee' }).fill('I rise as a ghost and follow the goblin.')
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(page.getByText('A pale Brannoc stands over his own body')).toBeVisible()
  await expect(card).toContainText('ghost')
  await shot(page, 'death-referee-ghost-turn')

  await page.getByRole('button', { name: 'Next steps' }).click()
  await page.getByTestId('fallen-offer').getByRole('button', { name: 'Make a new character' }).click()
  const form = page.getByRole('form', { name: 'Create your character' })
  await form.getByLabel('Name').fill('Wren')
  await form.getByRole('button', { name: 'Create a character' }).click()

  await expect(page.locator('button.card', { hasText: 'Wren' })).toBeVisible()
  await expect(page.locator('button.card', { hasText: 'Brannoc' })).toHaveCount(0)
  await expect(page.locator('[data-token-kind="body"]')).toHaveAttribute('aria-label', "Brannoc's body")
  await expect(page.getByText("Brannoc's body and gear stay in Gatehouse.")).toBeVisible()
  await expect(page.getByTestId('fallen-offer')).toHaveCount(0)
  await shot(page, 'death-new-character')
})
