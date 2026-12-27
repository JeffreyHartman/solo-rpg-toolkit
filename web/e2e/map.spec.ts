import type { Page } from '@playwright/test'
import { enterTable, expect, mapOption, sendMessage, test } from './fixtures.ts'

const map = (page: Page) => page.getByRole('application', { name: /^Map/ })
const area = (page: Page, id: string) => map(page).locator(`[data-area="${id}"]`)

/** The demo map with the hall explored, the well and the cells known, and the crypt hidden; the party is in the gatehouse. */
const fogLooks = (state: Record<string, any>) => {
  const areas = state.maps[state.active_map].areas
  areas.hall.fog = 'explored'
  areas.well.fog = 'known'
  areas.cells.fog = 'known'
}

async function open(page: Page, launch: any, editState?: (state: Record<string, any>) => void) {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const harness = await launch({ editState })
  await page.goto(harness.url)
  await enterTable(page)
  await area(page, 'gate').waitFor()
  return errors
}

test('areas draw from their shapes, with a look for each terrain tag and an icon for each feature kind', async ({ page, launch }) => {
  await open(page, launch, fogLooks)
  await expect(map(page).locator('[data-ground="rock"]')).toHaveCount(1)
  await expect(area(page, 'gate')).toHaveAttribute('data-terrain', 'stone')
  await expect(area(page, 'gate')).toHaveAttribute('d', /^M0 60h40v30h-40Z$/)
  await expect(area(page, 'well')).toHaveAttribute('data-terrain', 'floor')
  await expect(area(page, 'cells')).toHaveAttribute('data-terrain', 'water')
  await expect(map(page).locator('[data-feature="pillar"]')).toHaveCount(2)
  await expect(map(page).locator('[data-feature="well"]')).toHaveCount(1)
  await expect(map(page).locator('[data-feature="mark"]')).toHaveCount(1)
})

test('a polygon area draws, and an unknown terrain tag and feature kind draw plain with no error', async ({ page, launch }) => {
  const errors = await open(page, launch, (state) => {
    fogLooks(state)
    const areas = state.maps[state.active_map].areas
    areas.crypt.fog = 'explored'
    areas.crypt.terrain = 'moonglass'
    areas.crypt.features = [{ label: 'thing', at: [100, 14], kind: 'gizmo' }]
  })
  await expect(area(page, 'crypt')).toHaveAttribute('d', /^M80 0L120 4L128 22L114 40L84 38L72 18Z$/)
  await expect(area(page, 'crypt')).toHaveAttribute('data-terrain', 'floor')
  await expect(map(page).locator('[data-feature="mark"]')).toHaveCount(2)
  expect(errors).toEqual([])
})

test('a hidden area shows nothing, known and explored areas are dim, and the area of the party is clear', async ({ page, launch }) => {
  await open(page, launch, fogLooks)
  await expect(area(page, 'crypt')).toHaveCount(0)
  await expect(map(page).locator('[data-dim="hall"]')).toHaveAttribute('data-fog', 'explored')
  await expect(map(page).locator('[data-dim="well"]')).toHaveAttribute('data-fog', 'known')
  await expect(map(page).locator('[data-dim="gate"]')).toHaveCount(0)
  const opacity = (id: string) => map(page).locator(`[data-dim="${id}"]`).evaluate((el) => Number((globalThis as any).getComputedStyle(el).opacity))
  expect(await opacity('well')).toBeGreaterThan(await opacity('hall'))
})

test('a gap draws at the edge of an explored area, also toward a hidden area', async ({ page, launch }) => {
  await open(page, launch, fogLooks)
  await expect(map(page).locator('[data-gap="gate-hall"]')).toHaveCount(1)
  await expect(map(page).locator('[data-gap="hall-crypt"]')).toHaveCount(1)
})

test('the mouse pans and zooms the map', async ({ page, launch }) => {
  await open(page, launch)
  const view = map(page).locator('[data-view]')
  const transform = () => view.getAttribute('transform')
  const box = (await map(page).boundingBox())!
  const before = await transform()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.7)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height * 0.75, { steps: 5 })
  await page.mouse.up()
  const panned = await transform()
  expect(panned).not.toEqual(before)
  await page.mouse.wheel(0, -300)
  await expect.poll(transform).not.toEqual(panned)
  expect(await transform()).toMatch(/scale\(/)
})

test('each display option changes the map at once', async ({ page, launch }) => {
  await open(page, launch, fogLooks)
  const names = map(page).locator('text.name')
  const keys = map(page).locator('text.key')
  await expect(names.filter({ hasText: 'Long Hall' })).toHaveCount(1)
  await (await mapOption(page, 'Area names')).uncheck()
  await expect(names).toHaveCount(0)

  await expect(keys).toHaveCount(0)
  await (await mapOption(page, 'Numbered key')).check()
  await expect(keys).toHaveCount(4)
  await expect(page.locator('ol.map-key li').filter({ hasText: 'Long Hall' })).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('checkbox', { name: 'Numbered key' })).toBeHidden()
  await expect(page.locator('ol.map-key li').filter({ hasText: 'Long Hall' })).toBeVisible()

  const hall = (await area(page, 'hall').boundingBox())!
  await page.mouse.move(hall.x + hall.width * 0.3, hall.y + hall.height * 0.3)
  await expect(page.locator('.hover-name')).toHaveText('Long Hall')
  await (await mapOption(page, 'Name on hover')).uncheck()
  await page.mouse.move(hall.x + hall.width * 0.35, hall.y + hall.height * 0.35)
  await expect(page.locator('.hover-name')).toHaveCount(0)
})

/** The demo map with the party in the long hall, so its open, closed and locked doors are all in the party area. */
const inTheHall = (state: Record<string, any>) => {
  const active = state.maps[state.active_map]
  active.areas.hall.fog = 'explored'
  Object.assign(active.tokens.find((t: any) => t.kind === 'party'), { area: 'hall', x: null, y: null })
}
const door = (page: Page, id: string) => map(page).locator(`[data-door="${id}"]`)
const doorMenu = (page: Page) => page.getByRole('menu', { name: 'Door actions' })

test('doors draw above the fog with the state that the player sees, and the option draws them as icons', async ({ page, launch }) => {
  await open(page, launch, inTheHall)
  await expect(door(page, 'hall-crypt')).toHaveAttribute('data-door-state', 'open')
  await expect(door(page, 'hall-well')).toHaveAttribute('data-door-state', 'closed')
  await expect(door(page, 'hall-cells')).toHaveAttribute('data-door-state', 'closed')
  await expect(door(page, 'gate-hall')).toHaveCount(0)
  await expect(door(page, 'hall-well')).toHaveAttribute('data-door-look', 'symbol')
  await (await mapOption(page, 'Door icons')).check()
  await expect(door(page, 'hall-well')).toHaveAttribute('data-door-look', 'icon')
})

test('a click on an open door offers the step and Close the door, which closes it with no card', async ({ page, launch }) => {
  await open(page, launch, inTheHall)
  await door(page, 'hall-crypt').click()
  await expect(doorMenu(page).getByRole('menuitem')).toHaveText(['Take the north door', 'Close the north door'])
  const before = await page.locator('.chat .content').textContent()
  await doorMenu(page).getByRole('menuitem', { name: 'Close the north door' }).click()
  await expect(door(page, 'hall-crypt')).toHaveAttribute('data-door-state', 'closed')
  await expect(page.getByText('The party closes the north door.')).toHaveCount(0)
  expect(await page.locator('.chat .content').textContent()).toEqual(before)
})

test('a locked door shows as closed until the party tries it, then as locked with no action', async ({ page, launch }) => {
  await open(page, launch, inTheHall)
  await door(page, 'hall-cells').click()
  await doorMenu(page).getByRole('menuitem', { name: 'Open the iron door' }).click()
  await expect(page.getByText('The iron door is locked.')).toBeVisible()
  await expect(door(page, 'hall-cells')).toHaveAttribute('data-door-state', 'locked')
  await door(page, 'hall-cells').click()
  await expect(doorMenu(page)).toContainText('Locked. Ask the Referee')
})

test('a hidden secret door and a hidden trap do not show, and a search finds the secret door with a card', async ({ page, launch }) => {
  // The search rolls 1, which finds; the wandering check of its turn rolls 6.
  const harness = await launch({ dice: [1, 6], editState: inTheHall })
  await page.goto(harness.url)
  await enterTable(page)
  await door(page, 'hall-well').waitFor()
  await expect(door(page, 'gate-vault')).toHaveCount(0)
  await expect(map(page).locator('[data-trap]')).toHaveCount(0)

  await sendMessage(harness, { type: 'act', command: { type: 'move', to: 'gate' } })
  await sendMessage(harness, { type: 'act', command: { type: 'procedure', name: 'ose.search' } })

  await expect(page.getByText('The search finds a secret door: the loose stone.')).toBeVisible()
  await expect(door(page, 'gate-vault')).toHaveAttribute('data-door-state', 'closed')
})

test('a found trap shows a warning mark with its text on hover, and the door menu offers to set it off', async ({ page, launch }) => {
  await open(page, launch, (state) => {
    inTheHall(state)
    state.maps[state.active_map].connections.find((c: any) => c.id === 'hall-well').door.trap.state = 'found'
  })
  const mark = map(page).locator('[data-trap="hall-well"]')
  await mark.hover()
  await expect(page.getByRole('tooltip')).toHaveText('A blade swings from the lintel.')
  await door(page, 'hall-well').click()
  await expect(doorMenu(page).getByRole('menuitem', { name: 'Set off the trap on the east door' })).toBeVisible()
})

/** A goblin group and an NPC in the gatehouse with the party, and a kobold group in the hall. */
const withTokens = (state: Record<string, any>) => {
  fogLooks(state)
  state.maps[state.active_map].tokens.push(
    { id: 'monster-1', kind: 'monster', ref: 'goblin', label: '3 goblins', area: 'gate', x: 10, y: 75 },
    { id: 'npc-1', kind: 'npc', ref: 'Old Maud', area: 'gate', x: 30, y: 75 },
    { id: 'monster-2', kind: 'monster', ref: 'kobold', label: '2 kobolds', area: 'hall', x: 100, y: 75 },
  )
}

test('the map draws each token that the player can see, with its label', async ({ page, launch }) => {
  await open(page, launch, withTokens)
  const token = (id: string) => map(page).locator(`[data-token="${id}"]`)
  await expect(token('party')).toHaveAttribute('data-token-kind', 'party')
  await expect(token('monster-1')).toContainText('3 goblins')
  await expect(token('npc-1')).toContainText('Old Maud')
  await expect(token('monster-2')).toHaveCount(0)
})

test('a gap that the party can step through has the label of its action as its name, and another gap is no button', async ({ page, launch }) => {
  await open(page, launch, (state) => {
    inTheHall(state)
    state.maps[state.active_map].areas.crypt.fog = 'explored'
    state.maps[state.active_map].connections.push({ id: 'hall-vault', a: 'hall', b: 'vault' })
  })
  await expect(map(page).getByRole('button', { name: 'Go to Gatehouse' })).toHaveAttribute('data-gap', 'gate-hall')
  await expect(map(page).getByRole('button', { name: 'Open the east door' })).toHaveAttribute('data-gap', 'hall-well')
  await expect(map(page).getByRole('button', { name: 'Take the west passage' })).toHaveAttribute('data-gap', 'hall-vault')
  await expect(page.locator('nav.actions').getByRole('button', { name: 'Take the west passage' })).toBeVisible()
  await expect(map(page).locator('[data-gap="well-crypt"]')).toHaveAttribute('aria-hidden', 'true')
})
