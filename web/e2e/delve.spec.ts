// The exit test of phase 3 (#198): one scripted delve in a campaign with OSE, FlexTale and Mythic.
import { mkdirSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'

const shots = 'e2e-output/screenshots'
mkdirSync(shots, { recursive: true })

// Fixed dice, in the order the engine asks for them.
const DICE = [
  ...Array(18).fill(4), 6, // Tess: 3d6 x6 (all 12s), d8 hit points
  1, 1, 6, //                 make: straight hall, straight hall, straight chamber
  1, //                       first entry to Area 1 down the stair: encounter table (no encounter)
  9, 3, 12, //                first entry to Area 2: a trap, the dart trap, DC Normal
  16, //                      save vs breath against the dart: 16 against 15, a success
  4, //                       Search: nothing found, a dungeon turn passes
  37, //                      fate check: 37 on 50/50, a yes
  1, 19, 1, //                Area 3: force the door, encounter (combat and treasure), foes (two goblins)
  2, 2, 5, 5, 1, 1, //        distance 40 feet, no one surprised, a hostile reaction
  4, 3, 5, 2, //              the goblins' HP, initiative
  15, 6, 1, 1, 5, //          sword hit and its d8 kill a goblin; the other goblin's AI action, target and miss
  2, 5, 1, 1, 5, //           round 2 initiative: the monsters first; the goblin's AI action, target and miss
  18, 6, //                   sword attack 2 kills the last goblin
  5, 1, 3, //                 treasure: low gems, agate, three of them
  1, //                       rest in Area 3: encounter table (no encounter)
]

// One list of steps per Referee turn, each saying one line.
const REFEREE = [
  [
    {
      call: {
        tool: 'mcp__engine__make_map',
        input: {
          source: 'generator', plugin: 'flextale', procedure: 'flextale.dungeon', map: 'level-1',
          params: { count: 3, down: true }, reason: 'The level under the hill.',
        },
      },
    },
    {
      call: {
        tool: 'mcp__engine__make_map',
        input: {
          source: 'referee', map: 'approach', name: 'The Hill Road', reason: 'The way to the dungeon.', size: [40, 30],
          facts: { 'ose.wandering_table': null },
          areas: [{ id: 'mouth', name: 'Dungeon mouth', fog: 'explored', terrain: 'rock', shape: [{ rect: [0, 0, 40, 30] }] }],
          links: [{ id: 'stair', area: 'mouth', label: 'collapsed stair', target: { map: 'level-1', area: 'area-1' } }],
        },
      },
    },
    { call: { tool: 'mcp__engine__place_party', input: { map: 'approach', area: 'mouth', reason: 'Tess arrives.' } } },
    { say: 'Rain falls on the dungeon mouth.' },
  ],
  [{ say: 'Stone steps lead down.' }],
  [
    { say: 'A hall opens ahead. Something clicks underfoot.' },
    { call: { tool: 'mcp__engine__propose', input: { procedure: 'flextale.trap_check', inputs: { member: 'c1' }, reason: 'Tess steps on a plate.' } } },
    { say: 'What does Tess do?' },
  ],
  [{ say: 'The dart hits the wall.' }],
  [{ say: 'Two goblins leap out.' }, { pause: 2 }],
  [{ say: 'The last goblin falls.' }],
]

const actions = (page: Page) => page.locator('nav.actions')
const card = (page: Page, text: string) => page.locator('article.card').filter({ hasText: text })

test('a delve with OSE, FlexTale and Mythic: a fate check, a trap check, a fight with a sword, a gift and a rest', async ({ page, launchScripted }) => {
  const harness = await launchScripted({ dice: DICE, referee: REFEREE })
  await page.goto(harness.url)
  const said = page.locator('.row.turn.narration')

  // A campaign from the Main menu has the OSE optional rules on, Variable Weapon Damage among them.
  await page.getByLabel('Name', { exact: true }).fill('Exit Test')
  const modules = page.getByRole('group', { name: 'Modules' })
  await modules.getByLabel('flextale').check()
  await modules.getByLabel('mythic').check()
  await page.getByRole('button', { name: 'Create' }).click()
  const start = page.getByRole('button', { name: 'Start the campaign' })
  await expect(start).toBeDisabled()
  await page.getByLabel('Name', { exact: true }).fill('Tess')
  await page.getByRole('button', { name: 'Create a character' }).click()
  await start.click()
  await expect(page.getByText('Rain falls on the dungeon mouth.')).toBeVisible()

  // Enter the FlexTale level, then explore: the hall beyond holds a hidden trap.
  await page.getByRole('button', { name: 'Take the collapsed stair' }).click()
  await expect(page.getByText('Stone steps lead down.')).toBeVisible()
  await actions(page).getByRole('button', { name: 'Take the north passage' }).click()
  await expect(page.getByText('A hall opens ahead. Something clicks underfoot.')).toBeVisible()
  await expect(said).toHaveCount(3)

  // The Referee proposes the trap check. It sends check_requested, which OSE answers with a judgment call on the ability or save.
  await page.locator('article.proposal').getByRole('button', { name: 'Confirm' }).click()
  await expect(page.getByText('Tess makes a normal check against the trap.')).toBeVisible()
  const judgment = page.locator('article.judgment')
  await expect(judgment).toContainText('Tess faces the trap: Dart. Which ability or save does Tess roll for this normal check?')
  await page.screenshot({ path: `${shots}/delve-trap-check-pick.png` })
  await judgment.getByRole('button', { name: 'save vs breath' }).click()
  const save = card(page, 'Tess saves vs breath (normal)')
  await expect(save.locator('.outcome')).toHaveText('Success')
  await expect(save).toContainText('rolled 16, needs 15 or more')
  // The Referee proposed the check, so it narrates the result.
  await expect(page.getByText('The dart hits the wall.')).toBeVisible()
  await expect(said).toHaveCount(4)
  await page.screenshot({ path: `${shots}/delve-trap-check.png` })

  // Search passes a dungeon turn.
  await expect(page.getByRole('button', { name: 'Day 1, turn 3', exact: true })).toBeVisible()
  await actions(page).getByRole('button', { name: 'Search', exact: true }).click()
  await expect(card(page, 'Search: rolled 4').locator('.outcome')).toHaveText('Nothing found')
  await expect(page.getByRole('button', { name: 'Day 1, turn 4', exact: true })).toBeVisible()

  // A fate check from the Mythic panel.
  await page.locator('[data-dock="right"]').getByRole('button', { name: 'Mythic', exact: true }).click()
  const fate = page.locator('section.panel[data-panel="mythic"]').getByRole('form', { name: 'Fate check' })
  await fate.getByLabel('Question').fill('Is the north door barred?')
  await fate.getByRole('button', { name: 'Ask' }).click()
  const answer = card(page, 'Is the north door barred?')
  await expect(answer.locator('.outcome')).toHaveText('Yes')
  await expect(answer).toContainText('50/50, chaos factor 5')
  await page.screenshot({ path: `${shots}/delve-fate-check.png` })
  await expect(said).toHaveCount(4)

  // Tess adds a sword to her items and equips it as a weapon.
  await page.locator('[data-dock="right"]').getByRole('button', { name: 'Party', exact: true }).click()
  await page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Tess/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Tess' })
  const items = sheet.locator('section[data-field="items"]')
  await items.getByLabel('New Items Item').fill('Sword')
  await items.getByRole('button', { name: 'Add to Items' }).click()
  await items.getByRole('button', { name: 'Open Sword' }).click()
  const details = items.getByRole('group', { name: 'Sword details' })
  await details.getByLabel('Sword Kind').selectOption({ label: 'Weapon' })
  await details.getByLabel('Sword Damage').fill('1d8')
  await details.getByLabel('Sword Damage').press('Enter')
  await details.getByLabel('Sword Equipped').check()
  await expect(details.getByLabel('Sword Equipped')).toBeChecked()
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)

  // The north door leads to a chamber with two goblins and their treasure.
  await page.getByRole('application', { name: /^Map/ }).locator('[data-door="area-2-area-3"]').click()
  await page.getByRole('menu', { name: 'Door actions' }).getByRole('menuitem', { name: 'Open the north door' }).click()
  await expect(page.getByText('Two goblins leap out.')).toBeVisible()
  const firstAttack = actions(page).getByRole('button', { name: /^Tess attacks goblin m1/ })
  await expect(firstAttack).toBeEnabled()
  await firstAttack.click()
  await expect(card(page, 'Tess attacks goblin m1: rolled 15').locator('.outcome')).toHaveText('Tess attacks goblin m1: Hit')
  // The equipped sword sets the damage die under Variable Weapon Damage.
  const damage = card(page, 'goblin m1 takes 6 damage (1d8).')
  await expect(damage).toHaveCount(1)
  await damage.scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${shots}/delve-fight.png` })
  await page.getByRole('button', { name: 'Jump to latest' }).click()
  // The monsters win the next initiative, so the goblin acts again before Tess.
  await expect(card(page, 'Round 2 initiative').locator('.outcome')).toHaveText('Monsters first')
  await expect(card(page, 'goblin m2 attacks Tess')).toHaveCount(2)
  await actions(page).getByRole('button', { name: /^Tess attacks goblin m2/ }).click()
  await expect(page.getByText('Combat ends: victory.')).toBeVisible()
  await expect(page.getByText('The last goblin falls.')).toBeVisible()

  // The party collects the treasure and gives two of the gems to Tess.
  await actions(page).getByRole('button', { name: 'Collect the treasure' }).click()
  await expect(page.getByText('Treasure: 3 x Agate.')).toBeVisible()
  await expect(page.getByTestId('party-items')).toHaveText('3')
  await page.getByTestId('party-card').click()
  const party = page.getByRole('dialog', { name: 'Party' })
  await party.getByRole('button', { name: 'Give Agate to…' }).click()
  await party.getByLabel('How many Agate').fill('2')
  await party.getByRole('menuitem', { name: 'Tess' }).click()
  await expect(page.getByText('The party gave Agate x2 to Tess.')).toBeVisible()
  await expect(party.getByLabel('Agate Quantity')).toHaveValue('1')
  await page.keyboard.press('Escape')
  await page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Tess/ }).click()
  await expect(items.getByLabel('Agate Quantity')).toHaveValue('2')
  await items.getByLabel('Agate Quantity').scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${shots}/delve-give.png` })
  await page.keyboard.press('Escape')

  // A rest passes a dungeon turn, and FlexTale rolls the chamber's encounter table.
  await actions(page).getByRole('button', { name: 'Rest', exact: true }).click()
  await expect(page.getByText(/The party rests\./)).toBeVisible()
  await expect(page.getByText('Encounter in Area 3 (rest): nothing obvious.')).toBeVisible()
  await page.screenshot({ path: `${shots}/delve-rest.png` })
  await expect(said).toHaveCount(6)
})
