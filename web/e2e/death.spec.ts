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
    plugins: { ose: { phase: 'party', next: 'monsters', acted: [], waiting: [], outcomes: [], stats: {
      m1: { ac: 6, thac0: 19, attacks: [{ count: 1, name: null, damage: '1d6' }], generic: false },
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

const HERO = {
  class: 'Fighter', level: 1, ac: 5, hit_die: 'd8', abilities: { STR: 14, DEX: 12, CON: 11, INT: 9, WIS: 10, CHA: 8 },
  saves: { death: 12, wands: 13, paralysis: 14, breath: 15, spells: 16 },
}

/** Brannoc dead in the gatehouse, and Aldo alive beside him with the torch. */
const oneDead = (state: Record<string, any>) => {
  state.party.members = [
    { id: 'c1', name: 'Brannoc', ...HERO, hp: { value: 0, max: 6 }, conditions: ['dead'], died_in: { map: state.active_map, area: 'gate' } },
    { id: 'c2', name: 'Aldo', ...HERO, hp: { value: 6, max: 6 } },
  ]
  state.light = [{ id: 'l1', source: 'torch', bearer: 'c2', remaining: { value: 3600, max: 3600 } }]
  giveItems(state, 'c2', [['Rope', 1]])
}

test('only the living are offered as actors, and the player leaves a body behind', async ({ page, launch }) => {
  const harness = await launch({ editState: oneDead })
  await page.goto(harness.url)
  await enterTable(page)

  await page.getByRole('button', { name: /^light:/ }).click()
  const editor = page.getByRole('dialog', { name: 'Light' })
  await expect(editor.getByLabel('torch bearer').getByRole('option')).toHaveText(['Aldo'])
  await expect(editor.getByLabel('New light bearer').getByRole('option')).toHaveText(['Aldo'])
  await page.getByRole('button', { name: /^light:/ }).click()

  await page.getByRole('button', { name: 'Roll…' }).click()
  await page.getByRole('menuitem', { name: 'Ability check' }).click()
  const form = page.getByRole('dialog', { name: 'Ability check' })
  await expect(form.getByRole('combobox').first().getByRole('option')).toHaveText(['Aldo'])
  await form.getByRole('button', { name: 'Cancel' }).click()

  const party = page.locator('section.panel[data-panel="party"]')
  await party.getByRole('button', { name: /Brannoc/ }).click()
  await expect(page.getByRole('dialog', { name: 'Brannoc' }).getByRole('button', { name: /^Ability check/ })).toHaveCount(0)
  await page.getByRole('button', { name: 'Close the character sheet' }).click()
  await party.getByRole('button', { name: /Aldo/ }).click()
  await page.getByRole('button', { name: 'Give Rope to…' }).click()
  await expect(page.getByRole('menu', { name: 'Give Rope to' }).getByRole('menuitem')).toHaveText(['The party'])
  await page.getByRole('button', { name: 'Close the character sheet' }).click()

  await party.getByRole('button', { name: 'Leave the body behind' }).click()
  await expect(party.getByRole('button', { name: /Brannoc/ })).toHaveCount(0)
  await expect(page.locator('[data-token-kind="body"]')).toHaveAttribute('aria-label', "Brannoc's body")
  await expect(party.getByRole('button', { name: 'Leave the body behind' })).toHaveCount(0)
})

test('a living member takes the gear from a body with one click', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => {
      oneDead(state)
      state.party.members[0].coins = { gp: 14 }
      giveItems(state, 'c1', [['Sword', 1], ['Torch', 2]])
    },
  })
  await page.goto(harness.url)
  await enterTable(page)
  const take = page.locator('nav.actions').getByRole('button', { name: "Aldo takes Brannoc's gear" })
  await expect(take).toHaveCount(0)
  await page.getByRole('button', { name: 'Leave the body behind' }).click()
  await expect(take).toBeEnabled()
  await shot(page, 'death-gear-on-body')

  await take.click()

  await expect(page.getByText("Aldo takes Brannoc's gear: Sword, Torch x2, 14 gp.")).toBeVisible()
  await expect(take).toHaveCount(0)
  await expect(page.locator('[data-token-kind="body"]')).toHaveCount(1)
  await page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Aldo/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Aldo' })
  await expect(sheet.getByRole('button', { name: 'Give Sword to…' })).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Give Torch to…' })).toBeVisible()
  await shot(page, 'death-gear-taken')
})
