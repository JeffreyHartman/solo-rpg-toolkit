import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { enterTable, expect, test } from './fixtures.ts'

// Fixed dice, in the order the engine asks for them.
const DICE = [
  ...Array(18).fill(4), 6, // Tess: 3d6 x6 (all 12s), d8 hit points
  1, 1, 6, //                 make: straight hall, straight hall, straight chamber
  1, //                       first entry to Area 1 down the stair: encounter table (no encounter)
  1, //                       first entry to Area 2: encounter table (no encounter)
  6, //                       wandering monster check (d6) on turn 2: no encounter
  8, //                       confirmed STR check: 8 against 12, a success
  1, 15, 1, 4, 3, 5, 2, //    Area 3: force the door, encounter (combat), foes (two goblins), their HP, initiative
  15, 6, 1, 1, 5, 5, 2, //    attack 1 hits and kills a goblin, the other goblin misses, round 2 initiative
  18, 6, //                   attack 2 kills the last goblin
]

const NOTE = 'Sessions/Session 001 - First Delve.md'

// One list of steps per Referee turn. A turn starts on free text, on Ask the Referee, on an answer
// to the Referee, and on a click whose events wake the Referee; a quiet click starts none.
const REFEREE = [
  // The opening turn: level 1 from the generator, an approach map by hand with a link to its entrance, the return link,
  // and the party at the dungeon mouth.
  [
    {
      call: {
        tool: 'mcp__engine__make_map',
        input: {
          source: 'generator', plugin: 'flextale', procedure: 'dungeon', map: 'level-1',
          params: { count: 3, down: true }, reason: 'The level under the hill.',
        },
      },
    },
    {
      call: {
        tool: 'mcp__engine__make_map',
        input: {
          source: 'referee', map: 'approach', name: 'The Hill Road', reason: 'The way to the dungeon.', size: [100, 40],
          areas: [
            { id: 'road', name: 'Hill road', terrain: 'grass', shape: [{ rect: [0, 0, 40, 30] }] },
            { id: 'mouth', name: 'Dungeon mouth', terrain: 'rock', shape: [{ rect: [60, 0, 40, 30] }] },
          ],
          connections: [{ id: 'path', a: 'road', b: 'mouth', label: 'muddy path' }],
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
    { call: { tool: 'mcp__engine__place_party', input: { map: 'approach', area: 'mouth', reason: 'Tess arrives.' } } },
    { say: 'Rain falls on the hill road.' },
  ],
  [{ say: 'Stone steps lead down.' }],
  [{ say: 'A hall opens ahead.' }],
  [
    { say: 'You set your shoulder to the door.' },
    {
      call: {
        tool: 'mcp__engine__propose',
        input: { procedure: 'ability_check', inputs: { member: 'Tess', ability: 'STR' }, reason: 'Tess shoulders the stuck door.' },
      },
    },
  ],
  [{ say: 'The door gives way.' }],
  [
    {
      call: {
        tool: 'mcp__engine__judgment_call',
        input: {
          category: 'rules', question: 'Can Tess climb the rope in chain mail?',
          options: ['yes', 'no'], suggestion: 'yes', reason: 'The rules do not say.',
        },
      },
    },
  ],
  [{ say: 'Tess climbs the rope.' }],
  [{ say: 'Two goblins leap out.' }, { pause: 2 }],
  [{ say: 'The last goblin falls.' }],
  [
    {
      call: {
        tool: 'Write',
        input: { file_path: NOTE, content: '---\ntype: session\nsession: 1\n---\n# First Delve\n\nTess beat two goblins.\n' },
      },
    },
    { say: 'Wrote the note.' },
  ],
]

test('a short delve from a new campaign to the session note', async ({ page, launchScripted }) => {
  const harness = await launchScripted({ dice: DICE, referee: REFEREE })
  await page.goto(harness.url)

  // New campaign with a premise, then the character on the campaign screen: Start waits for it.
  await page.getByLabel('Name', { exact: true }).fill('Smoke Test')
  await page.getByLabel('Premise (optional)').fill('Find the lost bell under the hill')
  await page.getByLabel('flextale').check()
  await page.getByRole('button', { name: 'Create' }).click()
  const start = page.getByRole('button', { name: 'Start the campaign' })
  await expect(start).toBeDisabled()
  await page.getByLabel('Name', { exact: true }).fill('Tess')
  await page.getByRole('button', { name: 'Create a character' }).click()
  await expect(start).toBeEnabled()
  const vault = join(harness.campaigns, readdirSync(harness.campaigns)[0], 'vault')
  expect(readFileSync(join(vault, '_Campaign.md'), 'utf8')).toContain('Find the lost bell under the hill')

  // The opening turn makes level 1 and the approach map, and puts Tess at the dungeon mouth.
  await start.click()
  await expect(page.getByText('Tess the Fighter joins the party.')).toBeVisible()
  await expect(page.getByText('Session 1 starts')).toBeVisible()
  await expect(page.getByText('Rain falls on the hill road.')).toBeVisible()
  await expect(page.locator('.mapname')).toHaveText('The Hill Road')
  await expect(page.locator('svg text', { hasText: 'collapsed stair' })).toBeVisible()
  await expect(page.locator('svg text', { hasText: 'Area 1' })).toHaveCount(0)

  // Tess takes the stair down to level 1, then walks into the next area.
  await page.getByRole('button', { name: 'Take the collapsed stair' }).click()
  await expect(page.getByText('Stone steps lead down.')).toBeVisible()
  await expect(page.locator('.mapname')).not.toHaveText('The Hill Road')
  await expect(page.getByRole('button', { name: 'Take the stair up' })).toBeVisible()
  await page.getByRole('button', { name: 'Take the north passage' }).click()
  await expect(page.locator('svg text', { hasText: 'Area 2' })).toBeVisible()
  await expect(page.getByText('A hall opens ahead.')).toBeVisible()

  // A proposal from free text: the card, then its mechanics card.
  await page.getByLabel('Free text for the Referee').fill('I shove the door.')
  await page.getByRole('button', { name: 'Send' }).click()
  const proposal = page.locator('article.proposal')
  await expect(proposal).toContainText('Ability check')
  await expect(proposal).toContainText("Tess's STR score")
  await proposal.getByRole('button', { name: 'Confirm' }).click()
  const check = page.locator('article.card').filter({ hasText: 'rolled 8, needs 12' })
  await expect(check.locator('.outcome')).toHaveText('Success')
  await expect(check).toHaveAttribute('data-tone', 'good')
  await check.getByRole('button', { name: 'Detail' }).click()
  await expect(check).toContainText('d20 [8] = 8')
  await expect(check).toContainText("Needs ≤ 12, Tess's STR score")
  await expect(page.getByText('The door gives way.')).toBeVisible()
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

  // The chamber behind the door starts a fight: the combat panel lists both goblins.
  await page.getByRole('button', { name: 'Open the north door' }).click()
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
  await expect(firstAttack).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Ask the Referee', exact: true })).toBeEnabled()
  await expect(firstAttack).toBeEnabled()
  await firstAttack.click()
  await expect(combat).toContainText('dead')
  // An attack that leaves the fight going wakes no one: no Referee turn starts.
  await expect(page.getByText('The Referee is working…')).toHaveCount(0)
  await page.getByRole('button', { name: /^Tess attacks goblin m2/ }).click()
  await expect(page.getByText('Combat ends: victory.')).toBeVisible()
  await expect(page.getByText('The last goblin falls.')).toBeVisible()
  await expect(combat).toHaveCount(0)
  await expect(page.locator('section.panel[data-panel="party"]')).toBeVisible()

  // End the session: the Referee writes the note and the next session starts.
  page.once('dialog', (dialog) => dialog.accept())
  await page.getByRole('button', { name: 'End session' }).click()
  await expect(page.getByText(`Session note written: ${NOTE}. Session 2 begins.`)).toBeVisible()
  expect(readFileSync(join(vault, NOTE), 'utf8')).toContain('Tess beat two goblins.')
  expect(existsSync(join(vault, 'Sessions', 'Raw', 'Session 001.md'))).toBe(true)

  // Session 2 has no play yet, so the campaign screen offers a new session, whose chat starts with session 1.
  await page.reload()
  await expect(page.getByRole('listitem').filter({ hasText: 'Session 1' })).toContainText('First Delve')
  await enterTable(page)
  await expect(page.getByText('Session 1 ends.')).toBeVisible()
  await expect(page.getByText('Tess the Fighter joins the party.')).toBeVisible()
})
