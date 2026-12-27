import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { createCharacter, expect, lightTorch, menuAction, test } from './fixtures.ts'

// Fixed dice, in the order the engine asks for them.
const DICE = [
  ...Array(18).fill(4), 6, // Tess: 3d6 x6 (all 12s), d8 hit points
  3, 4, 4, //                 starting gold: 110 gp
  1, 1, 6, //                 make: straight hall, straight hall, straight chamber
  1, //                       first entry to Area 1 down the stair: encounter table (no encounter)
  1, //                       first entry to Area 2: encounter table (no encounter); FlexTale stocks level 1, so OSE makes no wandering check
  8, //                       confirmed STR check: 8 against 12, a success
  1, 15, 1, //                Area 3: force the door, encounter (combat), foes (two goblins)
  2, 2, 5, 5, 1, 1, //        distance 40 feet, no one surprised, a hostile reaction
  4, 3, 5, 2, //              the goblins' HP, initiative
  15, 6, 1, 1, 5, 5, 2, //    attack 1 hits and kills a goblin, the other goblin misses, round 2 initiative
  18, 6, //                   attack 2 kills the last goblin
  9, //                       STR check from the character sheet: 9 against 12, a success
]

const NOTE = 'Sessions/Session 001 - First Delve.md'

// One list of steps per Referee turn. A turn starts on free text, on Ask the Referee, on an answer
// to the Referee, and on a click whose events wake the Referee; a quiet click starts none.
const REFEREE = [
  // The opening turn: level 1 from the generator, an approach map by hand with a link to its entrance, the return link,
  // and the party on the road. The approach has no wandering checks, and the party can see all of it.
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
          source: 'referee', map: 'approach', name: 'The Hill Road', reason: 'The way to the dungeon.', size: [160, 40],
          facts: { 'ose.wandering_table': null },
          areas: [
            { id: 'road', name: 'Hill road', fog: 'explored', terrain: 'grass', shape: [{ rect: [0, 0, 40, 30] }] },
            { id: 'ford', name: 'Ford', fog: 'explored', terrain: 'water', shape: [{ rect: [60, 0, 40, 30] }] },
            { id: 'mouth', name: 'Dungeon mouth', fog: 'explored', terrain: 'rock', shape: [{ rect: [120, 0, 40, 30] }] },
          ],
          connections: [
            { id: 'path', a: 'road', b: 'ford', label: 'muddy path' },
            { id: 'bank', a: 'ford', b: 'mouth', label: 'stony bank' },
          ],
          links: [{ id: 'stair', area: 'mouth', label: 'collapsed stair', target: { map: 'level-1', area: 'area-1' } }],
        },
      },
    },
    {
      call: {
        tool: 'mcp__engine__set_map',
        input: {
          map: 'level-1', change: 'add_link', reason: 'The way back up.',
          link: { id: 'up', area: 'area-1', label: 'stair up', target: { map: 'approach', area: 'mouth' } },
        },
      },
    },
    { call: { tool: 'mcp__engine__place_party', input: { map: 'approach', area: 'road', reason: 'Tess arrives.' } } },
    { say: 'Rain falls on the hill road.' },
  ],
  [{ say: 'Stone steps lead down.' }],
  [{ say: 'A hall opens ahead.' }],
  [
    { say: 'You set your shoulder to the beam.' },
    {
      call: {
        tool: 'mcp__engine__propose',
        input: { procedure: 'ose.ability_check', inputs: { member: 'c1', ability: 'STR' }, reason: 'Tess lifts the fallen beam.' },
      },
    },
  ],
  [{ say: 'The beam rolls aside.' }],
  [
    {
      call: {
        tool: 'mcp__engine__judgment_call',
        input: {
          category: 'ose.rules', question: 'Can Tess climb the rope in chain mail?',
          options: ['yes', 'no'], suggestion: 'yes', reason: 'The rules do not say.',
        },
      },
    },
  ],
  [{ say: 'Tess climbs the rope.' }],
  [{ say: 'Two goblins leap out.' }, { pause: 2 }],
  [{ say: 'The last goblin falls.' }],
  // The stairs down lead to no map yet: the Referee makes level 2, points the stairs at it, and takes them.
  [
    {
      call: {
        tool: 'mcp__engine__make_map',
        input: {
          source: 'referee', map: 'level-2', name: 'The Flooded Halls', reason: 'The level below.', size: [100, 40],
          facts: { 'ose.dungeon_level': 2, 'ose.wandering_table': null },
          areas: [
            { id: 'landing', name: 'Wet landing', shape: [{ rect: [0, 0, 40, 30] }] },
            { id: 'cistern', name: 'Cistern', terrain: 'water', shape: [{ rect: [60, 0, 40, 30] }] },
          ],
          connections: [{ id: 'arch', a: 'landing', b: 'cistern', label: 'low arch' }],
          links: [{ id: 'up', area: 'landing', label: 'stairs up', target: { map: 'level-1', area: 'area-3' } }],
        },
      },
    },
    {
      call: {
        tool: 'mcp__engine__set_map',
        input: {
          map: 'level-1', change: 'link_target', link: 'stairs-down', target: { map: 'level-2', area: 'landing' },
          reason: 'The stairs reach level 2.',
        },
      },
    },
    { call: { tool: 'mcp__engine__move', input: { link: 'stairs-down', reason: 'Tess goes down.' } } },
    { say: 'The stairs end in cold water.' },
  ],
  [
    {
      call: {
        tool: 'Write',
        input: { file_path: NOTE, content: '---\ntype: session\nsession: 1\n---\n# First Delve\n\nTess beat two goblins.\n' },
      },
    },
    { say: 'Wrote the note.' },
  ],
  [{ say: 'Last time, Tess beat two goblins and went down to the flooded halls.' }],
]

const map = (page: Page) => page.getByRole('application', { name: /^Map/ })

async function centre(page: Page, selector: string): Promise<{ x: number; y: number }> {
  const box = (await map(page).locator(selector).boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

test('a delve over two sessions, from a new campaign to the recap', async ({ page, launchScripted }) => {
  const harness = await launchScripted({ dice: DICE, referee: REFEREE })
  const elsewhere: string[] = []
  page.on('request', (request) => {
    if (!request.url().startsWith(harness.url) && !request.url().startsWith(harness.url.replace(/^http/, 'ws'))) elsewhere.push(request.url())
  })
  await page.goto(harness.url)
  // Each Referee turn in this script says one line, so the count of Referee lines counts the turns that ran.
  const said = page.locator('.row.turn.narration')

  // New campaign with a premise, then the character on the campaign screen: Start waits for it.
  await page.getByLabel('Name', { exact: true }).fill('Smoke Test')
  await page.getByLabel('Premise (optional)').fill('Find the lost bell under the hill')
  await page.getByLabel('flextale').check()
  await page.getByRole('button', { name: 'Create' }).click()
  const start = page.getByRole('button', { name: 'Start the campaign' })
  await expect(start).toBeDisabled()
  await createCharacter(page, 'Tess')
  await expect(start).toBeEnabled()
  const vault = join(harness.campaigns, readdirSync(harness.campaigns)[0], 'vault')
  expect(readFileSync(join(vault, '_Campaign.md'), 'utf8')).toContain('Find the lost bell under the hill')

  // The opening turn makes level 1 and the approach map, and puts Tess on the road.
  await start.click()
  await expect(page.getByText('Tess the Fighter joins the party.')).toBeVisible()
  await expect(page.getByText('Session 1 starts')).toBeVisible()
  await expect(page.getByText('Rain falls on the hill road.')).toBeVisible()
  await expect(page.locator('.mapname')).toHaveText('The Hill Road')
  await expect(page.locator('svg text', { hasText: 'Area 1' })).toHaveCount(0)
  await expect(said).toHaveCount(1)

  // A drag of the party token to the dungeon mouth walks the route through the ford, a quiet direct action.
  const from = await centre(page, '[data-token="party"]')
  const to = await centre(page, '[data-area="mouth"]')
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 8 })
  await expect(map(page).locator('[data-route="mouth"]')).toHaveCount(1)
  await page.mouse.up()
  await expect(page.getByText('The party goes from Hill road to Dungeon mouth by way of Ford.')).toBeVisible()
  await expect(page.locator('svg text', { hasText: 'collapsed stair' })).toBeVisible()

  // Tess lights the torch of the starting gear, takes the stair down to level 1, then walks into the next area. Each first entry wakes the Referee.
  await lightTorch(page)
  await page.getByRole('button', { name: 'Take the collapsed stair' }).click()
  await expect(page.getByText('Stone steps lead down.')).toBeVisible()
  // The route started no turn: the stair's turn is the second one of the script, not the third.
  await expect(said).toHaveCount(2)
  await expect(page.locator('.mapname')).not.toHaveText('The Hill Road')
  await expect(page.getByRole('button', { name: 'Take the stair up' })).toBeVisible()
  await page.locator('nav.actions').getByRole('button', { name: 'Take the north passage' }).click()
  await expect(page.locator('svg text', { hasText: 'Area 2' })).toBeVisible()
  await expect(page.getByText('A hall opens ahead.')).toBeVisible()

  // A proposal from free text: the card, then its mechanics card.
  await page.getByLabel('Free text for the Referee').fill('I lift the beam.')
  await page.getByRole('button', { name: 'Send' }).click()
  const proposal = page.locator('article.proposal')
  await expect(proposal).toContainText('Ability check')
  await expect(proposal).toContainText("Tess's STR score")
  await proposal.getByRole('button', { name: 'Confirm' }).click()
  const check = page.locator('article.card').filter({ hasText: 'rolled 8, needs 12' })
  await expect(check.locator('.outcome')).toHaveText('Success')
  await expect(check).toHaveAttribute('data-tone', 'good')
  await check.getByRole('button', { name: 'Details' }).click()
  await expect(check).toContainText('d20 [8] = 8')
  await expect(check).toContainText("Needs ≤ 12, Tess's STR score")
  await expect(page.getByText('The beam rolls aside.')).toBeVisible()
  await expect(proposal).toHaveCount(0)

  // A judgment call from free text.
  await page.getByLabel('Free text for the Referee').fill('I climb the rope.')
  await page.getByRole('button', { name: 'Send' }).click()
  const judgment = page.locator('article.judgment')
  await expect(judgment).toContainText('Can Tess climb the rope in chain mail?')
  await judgment.getByRole('button', { name: 'yes' }).click()
  await expect(page.getByText('Tess climbs the rope.')).toBeVisible()
  await expect(judgment).toHaveCount(0)

  // A reload shows the campaign screen; the resume brings back the chat with its cards.
  await page.reload()
  await page.getByRole('button', { name: 'Resume session 1' }).click()
  await expect(page.getByText('Tess the Fighter joins the party.')).toBeVisible()
  await expect(page.locator('article.card').filter({ hasText: 'rolled 8, needs 12' }).locator('.outcome')).toHaveText('Success')
  await expect(page.getByText('Tess climbs the rope.')).toBeVisible()
  const turnsBeforeDoor = await said.count()

  // Tess opens the closed door from the door menu on the map: she forces it and walks into the chamber behind it.
  await map(page).locator('[data-door="area-2-area-3"]').click()
  await page.getByRole('menu', { name: 'Door actions' }).getByRole('menuitem', { name: 'Open the north door' }).click()
  await expect(page.locator('article.card').filter({ hasText: 'Tess forces the north door: rolled 1' }).locator('.outcome')).toHaveText('Success')

  // The chamber starts a fight: the combat panel lists both goblins.
  await expect(page.locator('svg text', { hasText: 'Area 3' })).toBeVisible()
  const combat = page.locator('.panel.combat')
  await expect(combat).toContainText('goblin m1')
  await expect(combat).toContainText('HP 4/4')
  await expect(combat).toContainText('goblin m2')
  await expect(combat).toContainText('HP 3/3')
  for (const size of [{ width: 1280, height: 800 }, { width: 1024, height: 700 }]) {
    await page.setViewportSize(size)
    for (const part of [combat.locator('b'), combat.locator('li').first()]) {
      const covered = await part.evaluate((el) => {
        const r = el.getBoundingClientRect()
        return !el.contains(el.ownerDocument.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
      })
      expect(covered, `combat panel part covered at ${size.width}x${size.height}`).toBe(false)
    }
  }
  await page.setViewportSize({ width: 1280, height: 800 })

  // The fight's first wake starts a turn, and the attack buttons stay off until it ends.
  const firstAttack = page.getByRole('button', { name: /^Tess attacks goblin m1/ })
  await expect(page.getByText('Two goblins leap out.')).toBeVisible()
  await expect(said).toHaveCount(turnsBeforeDoor + 1)
  await expect(firstAttack).toBeDisabled()
  await expect(page.locator('nav.actions').getByRole('button', { name: 'Ask the Referee', exact: true })).toBeEnabled()
  await expect(firstAttack).toBeEnabled()
  await firstAttack.click()
  await expect(combat).toContainText('dead')
  await page.getByRole('button', { name: /^Tess attacks goblin m2/ }).click()
  await expect(page.getByText('Combat ends: victory.')).toBeVisible()
  await expect(page.getByText('The last goblin falls.')).toBeVisible()
  // An attack that leaves the fight going wakes no one: only the fight's start and its end started a turn.
  await expect(said).toHaveCount(turnsBeforeDoor + 2)
  await expect(combat).toHaveCount(0)

  // A check and an edit from the character sheet, both quiet.
  await page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Tess/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Tess' })
  await sheet.getByRole('button', { name: 'Ability check STR' }).click()
  const form = page.getByRole('dialog', { name: 'Ability check' })
  await expect(form.getByLabel('Character').locator('option:checked')).toHaveText('Tess')
  await form.getByRole('button', { name: 'Roll', exact: true }).click()
  await expect(page.locator('article.card').filter({ hasText: 'rolled 9, needs 12' }).locator('.outcome')).toHaveText('Success')
  await sheet.getByLabel('Hit points value').fill('5')
  await sheet.getByLabel('Hit points value').press('Enter')
  await expect(sheet.getByLabel('Hit points value')).toHaveValue('5')
  await expect(page.locator('.card', { hasText: 'Player edit' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)

  // The stairs down lead to no map yet. The Referee makes level 2 and takes the party there.
  await page.getByRole('button', { name: 'Take the stairs down' }).click()
  await expect(page.getByText('The stairs end in cold water.')).toBeVisible()
  await expect(said).toHaveCount(turnsBeforeDoor + 3)
  await expect(page.locator('.mapname')).toHaveText('The Flooded Halls')
  await expect(page.locator('.status')).toContainText('Wet landing')
  await expect(page.getByRole('button', { name: 'Take the stairs up' })).toBeVisible()

  // End the session: the Referee writes the note, and the browser goes back to the campaign screen.
  page.once('dialog', (dialog) => dialog.accept())
  await menuAction(page, 'End session')
  await expect(page.getByText(`Session note written: ${NOTE}. Session 2 begins.`)).toBeVisible()
  expect(readFileSync(join(vault, NOTE), 'utf8')).toContain('Tess beat two goblins.')
  expect(existsSync(join(vault, 'Sessions', 'Raw', 'Session 001.md'))).toBe(true)

  // Session 2: the campaign screen offers a new session, which opens with the session card and the recap.
  await expect(page.getByRole('listitem').filter({ hasText: 'Session 1' })).toContainText('First Delve')
  await page.getByRole('button', { name: 'Start a new session' }).click()
  const card = page.getByLabel('Session 2 starts')
  await expect(card).toBeVisible()
  await expect(card).toContainText('The Flooded Halls')
  await expect(page.getByText('Last time, Tess beat two goblins and went down to the flooded halls.')).toBeVisible()
  await expect(page.locator('.mapname')).toHaveText('The Flooded Halls')
  // The recap stays out of the raw log, so a session that holds only the recap has none and stays closed.
  expect(existsSync(join(vault, 'Sessions', 'Raw', 'Session 002.md'))).toBe(false)
  expect(elsewhere, 'requests that left the harness').toEqual([])
})
