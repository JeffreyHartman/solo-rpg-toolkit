import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chooseTheme, enterTable, giveItems, goTo, litTorch, mapOption, sendMessage, test } from './fixtures.ts'
import { FAKE_RULES, fakeShelf } from './harness.ts'
import { twoGroupFight } from './data/fights.ts'

const shots = 'e2e-output/screenshots'
mkdirSync(shots, { recursive: true })

const BRANNOC = {
  id: 'c1', name: 'Brannoc', class: 'Fighter', level: 1, hp: { value: 6, max: 6 }, ac_modifier: 4, hit_die: 'd8',
  description: 'A scarred gate guard who left his post to find the lost bell.',
  abilities: { STR: 14, DEX: 12, CON: 11, INT: 9, WIS: 10, CHA: 8 },
  saves: { death: 12, wands: 13, paralysis: 14, breath: 15, spells: 16 },
}

const withBrannoc = (state: Record<string, any>) => {
  state.party.members = [structuredClone(BRANNOC)]
  litTorch(state)
  giveItems(state, 'c1', [['Torch', 6], ['Rope, 50 ft', 1], ['Iron rations', 7]])
}

test('campaign screen', async ({ page, launch }) => {
  const harness = await launch({ editState: withBrannoc })
  await sendMessage(harness, { type: 'act', command: { type: 'procedure', name: 'ose.rest' } })
  await page.goto(harness.url)
  await page.getByRole('button', { name: 'Resume session 1' }).waitFor()
  await page.screenshot({ path: `${shots}/campaign.png` })
})

// The demo harness runs no Referee, so the page gets the recap from the test.
test('session start', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => {
      withBrannoc(state)
      state.session = 2
      state.party.members[0].hp = { value: 4, max: 6 }
      state.party.members[0].conditions = ['poisoned']
    },
  })
  let socket: any
  await page.routeWebSocket(/\/ws$/, (ws) => {
    socket = ws
    ws.connectToServer()
  })
  await page.goto(harness.url)
  await page.getByRole('button', { name: 'Start without recap' }).waitFor()
  await page.screenshot({ path: `${shots}/campaign-start.png` })
  await page.getByRole('button', { name: 'Start a new session' }).click()
  await page.getByLabel('Session 2 starts').waitFor()
  const recap = 'Last time, Brannoc slipped past the gate guards and drank from a fouled well. He stands in the gatehouse now, '
    + 'sick and short of breath. The lost bell still waits somewhere below.'
  socket.send(JSON.stringify({ type: 'referee', event: { type: 'text', text: recap } }))
  socket.send(JSON.stringify({ type: 'referee', event: { type: 'done' } }))
  await page.getByText('Last time, Brannoc').waitFor()
  await page.screenshot({ path: `${shots}/session.png` })
})

const unplaced = (state: Record<string, any>) => {
  state.maps = {}
  state.active_map = null
}

test('campaign creation', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => {
      unplaced(state)
      state.party.members = []
    },
  })
  await page.goto(harness.url)
  await page.getByRole('form', { name: 'Create your character' }).waitFor()
  await page.screenshot({ path: `${shots}/campaign-creation.png` })
  await page.getByRole('button', { name: 'Main menu' }).click()
  await page.getByLabel('Premise (optional)').fill('Find the lost bell in the drowned abbey')
  await page.screenshot({ path: `${shots}/new-campaign.png` })
})

test('no map yet', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => {
      unplaced(state)
      withBrannoc(state)
    },
  })
  await page.goto(harness.url)
  await enterTable(page)
  await page.getByText('No map yet.').waitFor()
  await page.screenshot({ path: `${shots}/no-map.png` })
})

test('link', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => {
      withBrannoc(state)
      const keep = state.maps['level-1']
      for (const id of ['hall', 'crypt']) keep.areas[id].fog = 'explored'
      Object.assign(keep.tokens.find((t: { kind: string }) => t.kind === 'party'), { area: 'crypt', x: null, y: null })
    },
  })
  await page.goto(harness.url)
  await enterTable(page)
  await page.getByText('stairs down').first().waitFor()
  await page.screenshot({ path: `${shots}/link.png` })
})

test('maps panel', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => {
      withBrannoc(state)
      const keep = state.maps['level-1']
      for (const id of ['hall', 'crypt']) keep.areas[id].fog = 'explored'
      Object.assign(keep.tokens.find((t: { kind: string }) => t.kind === 'party'), { area: 'crypt', x: null, y: null })
      state.maps['level-2'].fog = 'known'
      state.maps['level-2'].areas.landing.fog = 'explored'
      state.maps['level-2'].areas.ossuary.fog = 'known'
    },
  })
  await page.goto(harness.url)
  await enterTable(page)
  await page.getByText('Crypt').first().waitFor()
  await page.locator('[data-dock="right"]').getByRole('button', { name: 'Maps', exact: true }).click()
  await page.locator('section.panel[data-panel="maps"]').getByRole('button', { name: /The Undercroft/ }).click()
  await page.getByRole('button', { name: 'Back to the party' }).waitFor()
  await page.screenshot({ path: `${shots}/maps.png` })
})

// The demo harness runs no Referee, so the page gets the failed write-up from the test.
test('failed write-up', async ({ page, launch }) => {
  const harness = await launch({ editState: withBrannoc })
  await sendMessage(harness, { type: 'act', command: { type: 'procedure', name: 'ose.rest' } })
  let socket: any
  await page.routeWebSocket(/\/ws$/, (ws) => {
    socket = ws
    ws.connectToServer()
  })
  await page.goto(harness.url)
  await enterTable(page)
  await page.getByLabel('Free text for the Referee').waitFor()
  socket.send(JSON.stringify({
    type: 'error',
    message: 'End session failed; the session stays open.',
    offer: { label: 'Close without write-up', message: 'close_without_writeup' },
  }))
  await page.getByRole('button', { name: 'Close without write-up' }).waitFor()
  await page.screenshot({ path: `${shots}/writeup-failed.png` })
})

// Hidden, known and explored areas, with the party in the gatehouse: the crypt stays hidden.
// A goblin group and an NPC stand with the party; the kobolds in the hall stay out of the player view.
const withFogLooks = (state: Record<string, any>) => {
  withBrannoc(state)
  const map = state.maps[state.active_map]
  map.areas.hall.fog = 'explored'
  map.areas.well.fog = 'known'
  map.areas.cells.fog = 'known'
  map.tokens.push(
    { id: 'monster-1', kind: 'monster', ref: 'goblin', label: '3 goblins', area: 'gate', x: 10, y: 70 },
    { id: 'npc-1', kind: 'npc', ref: 'Old Maud', area: 'gate', x: 30, y: 70 },
    { id: 'monster-2', kind: 'monster', ref: 'kobold', label: '2 kobolds', area: 'hall', x: 100, y: 75 },
  )
}

// `map.png` is Lantern, so that the shot compares with older runs; the other themes add a suffix.
const MAP_SHOTS = [
  { theme: 'lantern', file: 'map' },
  { theme: 'survey', file: 'map-survey' },
  { theme: 'cyanotype', file: 'map-cyanotype' },
]

for (const { theme, file } of MAP_SHOTS) {
  test(`map in ${theme}`, async ({ page, launch }) => {
    const harness = await launch({ editState: withFogLooks })
    await page.goto(harness.url)
    await enterTable(page)
    await page.getByText('Gatehouse').first().waitFor()
    await chooseTheme(page, theme)
    // Zooms out and pans so that the map between the docks shows every fog look.
    // The pan starts on empty map below the areas, so that it does not pick up the party token.
    await page.mouse.move(640, 400)
    await page.mouse.wheel(0, 240)
    await page.mouse.move(640, 620)
    await page.mouse.down()
    await page.mouse.move(490, 550, { steps: 5 })
    await page.mouse.up()
    await page.mouse.move(700, 650)
    await page.screenshot({ path: `${shots}/${file}.png` })
  })
}

// The browser cannot propose or raise a judgment call, so these cards start in the saved state.
test('proposal card', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => {
      withBrannoc(state)
      state.proposals = {
        next_id: 2,
        pending: [{
          id: 'p1', procedure: 'ose.ability_check', label: 'Ability check',
          inputs: { member: 'c1', ability: 'STR', modifier: 0 },
          input_types: { member: 'member', ability: 'string', modifier: 'integer' },
          target: { value: 14, source: "Brannoc's STR score", editable: false },
          reason: 'Brannoc shoulders the stuck gate.',
        }],
      }
    },
  })
  await page.goto(harness.url)
  await enterTable(page)
  await page.getByText('Ability check').first().waitFor()
  await page.screenshot({ path: `${shots}/proposal.png` })
})

test('judgment call', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => {
      withBrannoc(state)
      state.judgments = {
        next_id: 2,
        pending: [{
          id: 'j1', category: 'ose.rules', question: 'Can Brannoc climb the rope in plate?', suggestion: 'yes',
          reason: 'The rules do not say.', options: ['yes', 'no'], resume: null, raised_by: 'referee',
        }],
      }
    },
  })
  await page.goto(harness.url)
  await enterTable(page)
  await page.getByText('Can Brannoc climb the rope in plate?').first().waitFor()
  await page.screenshot({ path: `${shots}/judgment.png` })
})

test('combat', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => {
      withBrannoc(state)
      twoGroupFight(state)
    },
  })
  await page.goto(harness.url)
  await enterTable(page)
  await page.locator('.panel.combat [data-row="m3"]').hover()
  await page.locator('[data-token="monster-2"].lit').waitFor()
  await page.screenshot({ path: `${shots}/combat.png` })
})

test('chat', async ({ page, launch }) => {
  const harness = await launch({ editState: withBrannoc })
  let socket: any
  await page.routeWebSocket(/\/ws$/, (ws) => {
    socket = ws
    ws.connectToServer()
  })
  await page.goto(harness.url)
  await enterTable(page)
  await page.getByText('Gatehouse').first().waitFor()
  const referee = (event: object) => socket.send(JSON.stringify({ type: 'referee', event }))
  for (let i = 1; i <= 4; i++) {
    socket.send(JSON.stringify({ type: 'player', text: `I search the ${['door', 'floor', 'walls', 'ceiling'][i - 1]}.` }))
    referee({ type: 'text', text: 'Dust lifts from the flagstones as you work along the wall.\n\nNothing stirs.' })
    referee({ type: 'tool_start', id: `t${i}`, label: 'Read the map' })
    referee({ type: 'tool_result', id: `t${i}`, ok: true })
    referee({ type: 'done' })
  }
  socket.send(JSON.stringify({ type: 'player', text: 'The meaning roll reads as a betrayal.', ooc: true }))
  referee({ type: 'text', text: 'Then the **captain** sold you out.', ooc: true })
  referee({ type: 'done' })
  referee({ type: 'text', text: 'The torch gutters as the gate groans.' })
  await page.getByText('The torch gutters').waitFor()
  await page.getByRole('button', { name: 'Out of character' }).click()
  await page.screenshot({ path: `${shots}/chat.png` })
})

test('docks', async ({ page, launch }) => {
  const harness = await launch({ editState: withBrannoc })
  await page.goto(harness.url)
  await enterTable(page)
  await page.getByText('Gatehouse').first().waitFor()
  await page.getByRole('button', { name: 'Float Party' }).click()
  await page.locator('[data-tab="context"]').click()
  await page.screenshot({ path: `${shots}/docks.png` })
})

test('mythic panel', async ({ page, launch }) => {
  const entry = (id: string, text: string, lines = 1, record: string | null = null) => ({ id, text, lines, record })
  const withLists = (state: Record<string, any>) => {
    withBrannoc(state)
    state.mythic = {
      chaos_factor: 5, scene_count: 0, next_entry: 6,
      threads: [entry('e1', 'Find the drowned bell', 2), entry('e2', 'Pay the ferry toll')],
      characters: [entry('e3', 'Old Maud', 3, 'NPCs/Old Maud'), entry('e4', 'The ferryman'), entry('e5', 'Brother Ansel')],
    }
  }
  const harness = await launch({ editState: withLists, editCampaign: (campaign) => campaign.plugins.push('mythic'), dice: [37] })
  mkdirSync(join(harness.campaign, 'vault', 'NPCs'), { recursive: true })
  writeFileSync(join(harness.campaign, 'vault', 'NPCs', 'Old Maud.md'), '# Old Maud\n\nShe keeps the ferry.\n')
  await page.goto(harness.url)
  await enterTable(page)
  await page.locator('[data-tab="mythic"]').click()
  const fate = page.getByRole('form', { name: 'Fate check' })
  await fate.getByLabel('Question').fill('Is the gate guarded?')
  await fate.getByLabel('Odds').selectOption({ label: 'Likely' })
  await fate.getByRole('button', { name: 'Ask' }).click()
  await page.locator('article.card').filter({ hasText: 'Is the gate guarded?' }).waitFor()
  await fate.getByLabel('Question').fill('Does the bell still ring?')
  await page.screenshot({ path: `${shots}/mythic.png` })
})

test('mythic random event', async ({ page, launch }) => {
  const harness = await launch({ editState: withBrannoc, editCampaign: (campaign) => campaign.plugins.push('mythic'), dice: [44, 21, 1, 100, 1, 5] })
  await page.goto(harness.url)
  await enterTable(page)
  await page.locator('[data-tab="mythic"]').click()
  const fate = page.getByRole('form', { name: 'Fate check' })
  await fate.getByLabel('Question').fill('Is the gate guarded?')
  await fate.getByRole('button', { name: 'Ask' }).click()
  await page.locator('article.card').filter({ hasText: 'fate check doubles 44' }).waitFor()
  const meaning = page.getByRole('form', { name: 'Meaning' })
  await meaning.getByLabel('Table').selectOption({ label: 'Dungeon Description' })
  await meaning.getByRole('button', { name: 'Roll' }).click()
  await page.locator('article.card').filter({ hasText: 'Dungeon Description' }).waitFor()
  await page.screenshot({ path: `${shots}/mythic-events.png` })
})

test('character sheet', async ({ page, launch }) => {
  const harness = await launch({ editState: withBrannoc })
  await page.goto(harness.url)
  await enterTable(page)
  await page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Brannoc/ }).click()
  await page.getByRole('dialog', { name: 'Brannoc' }).waitFor()
  await page.screenshot({ path: `${shots}/sheet.png` })
})

test('item kind', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => {
      withBrannoc(state)
      giveItems(state, 'c1', [['Sword', 1]])
      Object.assign(state.items.at(-1), { kind: 'weapon', data: { damage: '1d8', equipped: true } })
    },
  })
  await page.goto(harness.url)
  await enterTable(page)
  await page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Brannoc/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Brannoc' })
  await sheet.getByRole('button', { name: 'Open Sword' }).click()
  await sheet.getByRole('group', { name: 'Sword details' }).scrollIntoViewIfNeeded()
  await sheet.screenshot({ path: `${shots}/sheet-item.png` })
})

test('give menu', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => {
      withBrannoc(state)
      state.party.members.push({ ...structuredClone(BRANNOC), id: 'c2', name: 'Brena' })
    },
  })
  await page.goto(harness.url)
  await enterTable(page)
  await page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Brannoc/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Brannoc' })
  await sheet.getByRole('button', { name: 'Give Torch to…' }).click()
  await sheet.getByLabel('How many Torch').fill('2')
  await page.screenshot({ path: `${shots}/give.png` })
})

test('coin give menu', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => {
      withBrannoc(state)
      state.party.members.push({ ...structuredClone(BRANNOC), id: 'c2', name: 'Brena' })
      state.party.coins = { cp: 30, sp: 12, ep: 0, gp: 85, pp: 0 }
    },
  })
  await page.goto(harness.url)
  await enterTable(page)
  await page.getByTestId('party-card').click()
  const sheet = page.getByRole('dialog', { name: 'Party' })
  await sheet.getByRole('button', { name: 'Give Gold to…' }).click()
  await sheet.getByLabel('How many Gold').fill('40')
  await page.screenshot({ path: `${shots}/coin-give.png` })
})

test('party sheet', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => {
      withBrannoc(state)
      state.party.coins = { cp: 30, sp: 12, ep: 0, gp: 85, pp: 0 }
      giveItems(state, 'party', [['Agate', 3], ['Silver chalice', 1], ['Scroll', 1]])
    },
  })
  await page.goto(harness.url)
  await enterTable(page)
  await page.getByTestId('party-card').click()
  await page.getByRole('dialog', { name: 'Party' }).waitFor()
  await page.screenshot({ path: `${shots}/party-sheet.png` })
})

// The party in the long hall: an open north door, a closed east door with a found trap, the iron door that the
// party found locked, and the found secret door of the gatehouse.
const withDoors = (state: Record<string, any>) => {
  withBrannoc(state)
  const active = state.maps[state.active_map]
  const door = (id: string) => active.connections.find((c: any) => c.id === id).door
  active.areas.hall.fog = 'explored'
  active.areas.well.fog = 'known'
  door('hall-cells').lock_known = true
  door('hall-well').trap.state = 'found'
  door('gate-vault').secret = 'found'
  Object.assign(active.tokens.find((t: any) => t.kind === 'party'), { area: 'hall', x: null, y: null })
}

test('doors', async ({ page, launch }) => {
  const harness = await launch({ editState: withDoors })
  await page.goto(harness.url)
  await enterTable(page)
  const map = page.getByRole('application', { name: /^Map/ })
  await map.locator('[data-door="hall-crypt"]').waitFor()
  await page.mouse.move(640, 400)
  await page.mouse.wheel(0, -250)
  await page.mouse.down()
  await page.mouse.move(560, 430, { steps: 5 })
  await page.mouse.up()
  await map.locator('[data-door="hall-cells"]').click()
  await page.getByRole('menu', { name: 'Door actions' }).waitFor()
  await page.screenshot({ path: `${shots}/doors.png` })
  await (await mapOption(page, 'Door icons')).check()
  await page.mouse.move(700, 650)
  await page.screenshot({ path: `${shots}/doors-icons.png` })
  // Zoom out and pan the trap mark to the right of the space between the docks, so the found secret door of
  // the gatehouse shows too.
  await page.mouse.move(560, 430)
  await page.mouse.wheel(0, 450)
  const trap = map.locator('[data-trap="hall-well"]')
  const mark = (await trap.boundingBox())!
  await page.mouse.move(660, 560)
  await page.mouse.down()
  await page.mouse.move(660 + 850 - mark.x, 560 + 420 - mark.y, { steps: 5 })
  await page.mouse.up()
  await trap.hover()
  await page.getByRole('tooltip').waitFor()
  await page.screenshot({ path: `${shots}/doors-trap.png` })
})

test('roll form', async ({ page, launch }) => {
  const harness = await launch({ editState: withBrannoc })
  await page.goto(harness.url)
  await enterTable(page)
  await page.locator('section.panel[data-panel="party"]').getByRole('button', { name: /Brannoc/ }).click()
  await page.getByRole('dialog', { name: 'Brannoc' }).getByRole('button', { name: 'Ability check STR' }).click()
  await page.getByRole('dialog', { name: 'Ability check' }).waitFor()
  await page.screenshot({ path: `${shots}/roll.png` })
})

test('cards', async ({ page, launch }) => {
  const harness = await launch({
    ruleset: 'fake', dice: [6, 3, 1], editState: (state) => (state.party.members = [{ id: 'c1', name: 'Wren', grit: { value: 3, max: 5 } }]),
  })
  await page.goto(harness.url)
  await enterTable(page)
  for (let i = 0; i < 3; i++) {
    await sendMessage(harness, { type: 'act', command: { type: 'procedure', name: 'fake.push', inputs: { member: 'c1' } } })
  }
  const cards = page.locator('article.card')
  await cards.nth(2).waitFor()
  await cards.nth(1).getByRole('button', { name: 'Details' }).click()
  await page.screenshot({ path: `${shots}/cards.png` })
})

test('rule panel', async ({ page, launch }) => {
  const harness = await launch({
    ruleset: 'fake', dice: [3], rules: FAKE_RULES,
    editState: (state) => (state.party.members = [{ id: 'c1', name: 'Wren', grit: { value: 3, max: 5 } }]),
  })
  let socket: any
  await page.routeWebSocket(/\/ws$/, (ws) => {
    socket = ws
    ws.connectToServer()
  })
  await page.goto(harness.url)
  await enterTable(page)
  await sendMessage(harness, { type: 'act', command: { type: 'procedure', name: 'fake.push', inputs: { member: 'c1' } } })
  await page.locator('article.card').waitFor()
  socket.send(JSON.stringify({ type: 'referee', event: { type: 'text', text: 'Wren may push on, as [[rule:fake.push]] says. [[rule:fake.leap]] is no rule.' } }))
  socket.send(JSON.stringify({ type: 'referee', event: { type: 'done' } }))
  await page.locator('article.card cite').getByRole('button').click()
  await page.getByRole('article', { name: 'Rule Pushing On' }).waitFor()
  await page.screenshot({ path: `${shots}/rules.png` })
})

// The test importer reads small fake PDFs; the OSE Classic pick names a drive that is not mounted.
test('books', async ({ page, launch }) => {
  const shelf = fakeShelf()
  const harness = await launch({ testImporters: true })
  await sendMessage(harness, { type: 'choose_books', importer: 'ose-classic', paths: ['/run/media/player/Drive/RPG/Old-School Essentials'] })
  await page.goto(harness.url)
  await page.getByRole('button', { name: 'Main menu' }).click()
  await page.getByRole('button', { name: 'Open Books' }).click()
  const row = page.getByRole('article', { name: 'Fake Rules' })
  await row.getByRole('button', { name: 'Choose…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Choose books for Fake Rules' })
  await goTo(dialog, shelf)
  await dialog.getByRole('button', { name: 'Choose this folder' }).click()
  await row.getByRole('button', { name: 'Import' }).click()
  await row.getByLabel('Last import of Fake Rules').waitFor()
  await page.screenshot({ path: `${shots}/books.png`, fullPage: true })
  await row.getByRole('button', { name: 'Choose…' }).click()
  await dialog.getByRole('list', { name: `Folder ${shelf}` }).waitFor()
  await dialog.getByRole('checkbox', { name: 'fake one.pdf' }).check()
  await page.screenshot({ path: `${shots}/browse.png` })
})

// Synthetic records; Old Maud's note links a place and a name that no record holds.
test('record panel', async ({ page, launch }) => {
  const harness = await launch({ editState: withBrannoc })
  const vault = join(harness.campaign, 'vault')
  writeFileSync(join(vault, 'NPCs', 'Old Maud.md'), '---\ntype: npc\n---\n# Old Maud\n\nShe keeps the ferry at the [[Long Hall]] and owes [[Nobody Here]] a debt.\n\n## Wants\n\n- Her boat back\n')
  writeFileSync(join(vault, 'Locations', 'Long Hall.md'), '# Long Hall\n\nA cold hall under the keep.\n')
  let socket: any
  await page.routeWebSocket(/\/ws$/, (ws) => {
    socket = ws
    ws.connectToServer()
  })
  await page.goto(harness.url)
  await enterTable(page)
  await page.getByText('Session 1 starts').waitFor()
  socket.send(JSON.stringify({ type: 'referee', event: { type: 'text', text: 'A woman waves from the ferry: [[Old Maud]].' } }))
  socket.send(JSON.stringify({ type: 'referee', event: { type: 'done' } }))
  await page.locator('.narration').last().getByRole('link', { name: 'Old Maud' }).click()
  await page.getByRole('article', { name: 'Record Old Maud' }).getByRole('link', { name: 'Long Hall' }).click()
  await page.getByRole('article', { name: 'Record Long Hall' }).waitFor()
  await page.getByRole('button', { name: 'Back' }).click()
  await page.getByRole('article', { name: 'Record Old Maud' }).waitFor()
  await page.screenshot({ path: `${shots}/record.png` })
})

test('light', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => { withBrannoc(state); giveItems(state, 'c1', [['Lantern', 1], ['Oil flask', 2]]) },
  })
  await sendMessage(harness, { type: 'act', command: { type: 'light', op: 'light', who: 'c1', source: 'lantern' } })
  await sendMessage(harness, { type: 'act', command: { type: 'procedure', name: 'ose.rest' } })
  await page.goto(harness.url)
  await enterTable(page)
  await page.getByRole('button', { name: /^light:/ }).click()
  await page.getByRole('dialog', { name: 'Light' }).waitFor()
  await page.screenshot({ path: `${shots}/light.png` })
})

test('time editor', async ({ page, launch }) => {
  const harness = await launch({ editState: (state) => { withBrannoc(state); state.time = 8400 } })
  await page.goto(harness.url)
  await enterTable(page)
  await page.getByRole('button', { name: 'Day 1, turn 15' }).click()
  await page.getByRole('dialog', { name: 'Time' }).waitFor()
  await page.screenshot({ path: `${shots}/time.png` })
})

// The party in the gatehouse with the hall, crypt, well and cells explored: a drag to the crypt shows a route through the hall, and a drag to the cells shows why the engine refuses it.
test('route', async ({ page, launch }) => {
  const harness = await launch({
    editState: (state) => {
      withBrannoc(state)
      const areas = state.maps[state.active_map].areas
      for (const id of ['hall', 'crypt', 'well', 'cells']) areas[id].fog = 'explored'
    },
  })
  await page.goto(harness.url)
  await enterTable(page)
  const map = page.getByRole('application', { name: /^Map/ })
  await map.locator('[data-area="well"]').waitFor()
  await page.mouse.move(600, 600)
  await page.mouse.down()
  await page.mouse.move(420, 680, { steps: 5 })
  await page.mouse.up()
  const centre = async (selector: string) => {
    const box = (await map.locator(selector).boundingBox())!
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }
  const from = await centre('[data-token="party"]')
  const crypt = await centre('[data-area="crypt"]')
  const cells = await centre('[data-area="cells"]')
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(crypt.x, crypt.y, { steps: 8 })
  await map.locator('[data-route="crypt"]').waitFor()
  await page.screenshot({ path: `${shots}/route.png` })
  await page.mouse.move(cells.x, cells.y, { steps: 8 })
  await page.locator('[data-route-refused]').waitFor()
  await page.screenshot({ path: `${shots}/route-refused.png` })
  await page.mouse.up()
})

test('mythic scenes', async ({ page, launch }) => {
  const withScenes = (state: Record<string, any>) => {
    withBrannoc(state)
    state.mythic = { chaos_factor: 5, scene_count: 2, threads: [], characters: [], next_entry: 1 }
  }
  const endScene = { tool: 'mcp__engine__mythic-end_scene', input: { suggestion: 'up', reason: 'The ferryman fled with the toll.' } }
  const harness = await launch({
    editState: withScenes, editCampaign: (campaign) => campaign.plugins.push('mythic'), dice: [3, 8, 10, 4, 5], referee: [[{ call: endScene }]],
  })
  await page.goto(harness.url)
  await enterTable(page)
  await page.locator('[data-tab="mythic"]').click()
  const scene = page.getByRole('form', { name: 'Scene' })
  await scene.getByLabel('Expected').fill('The ferry waits at the dock.')
  await scene.getByRole('button', { name: 'Start scene' }).click()
  await page.locator('article.card').filter({ hasText: 'Scene adjustment' }).waitFor()
  await scene.getByRole('button', { name: 'End scene' }).click()
  await page.locator('article.judgment').waitFor()
  await page.screenshot({ path: `${shots}/mythic-scenes.png` })
})

test('mythic end scene with no referee', async ({ page, launch }) => {
  const harness = await launch({ editState: withBrannoc, editCampaign: (campaign) => campaign.plugins.push('mythic') })
  await page.goto(harness.url)
  await enterTable(page)
  await page.locator('[data-tab="mythic"]').click()
  await page.getByRole('form', { name: 'Scene' }).getByRole('button', { name: 'End scene' }).click()
  await page.locator('article.judgment').waitFor()
  await page.screenshot({ path: `${shots}/end-scene-no-referee.png` })
})
