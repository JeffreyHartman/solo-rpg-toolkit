/**
 * PROTOTYPE (#108), never merge. Screenshots of the three chat designs in each theme, from the campaign of
 * `packages/server/src/prototype-chat-demo.ts`. It runs only with `PROTOTYPE_SHOTS=<folder>`, which
 * `scripts/prototype-chat-cards-shots` sets.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, type Page } from '@playwright/test'
import { chooseTheme, enterTable } from './fixtures.ts'

const here = dirname(fileURLToPath(import.meta.url))
const repo = resolve(here, '..', '..')
const shots = process.env.PROTOTYPE_SHOTS ?? ''
const only = (process.env.PROTOTYPE_ONLY ?? '').split(',').filter(Boolean)

const DESIGNS = ['ledger', 'heraldry', 'marginalia']
const THEMES = ['lantern', 'survey', 'cyanotype']

/** The parts of the chat that one screenshot shows: the turns `from` to `to` of the folded chat, and the pending judgment call for `ask`. */
const PARTS = [
  { name: 'turn', from: 0, to: 3, ask: false },
  { name: 'explore', from: 4, to: 6, ask: false },
  { name: 'round', from: 7, to: 9, ask: false },
  { name: 'judgment', from: 10, to: 11, ask: true },
]

/** True when `PROTOTYPE_ONLY` names this design and this theme, or names no design and no theme. */
function asked(design: string, theme: string): boolean {
  const designs = only.filter((name) => !THEMES.includes(name))
  const themes = only.filter((name) => THEMES.includes(name))
  if (design === 'wide' || design === 'live') return !designs.length || designs.includes(design)
  return (!designs.length || designs.includes(design)) && (!themes.length || themes.includes(theme))
}

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const probe = createServer()
    probe.once('error', fail)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number }
      probe.close(() => done(port))
    })
  })
}

let server: ChildProcess
let dir = ''
let url = ''

test.skip(!shots, 'set PROTOTYPE_SHOTS to a folder to make the prototype screenshots')

test.beforeAll(async () => {
  mkdirSync(shots, { recursive: true })
  dir = mkdtempSync(join(tmpdir(), 'chat-cards-shots-'))
  const made = spawnSync('node', [join(repo, 'packages/server/src/prototype-chat-demo.ts'), join(dir, 'campaigns'), join(repo, 'templates/ose/data')], { encoding: 'utf8' })
  if (made.status !== 0) throw new Error(`the demo campaign failed:\n${made.stderr}`)
  const port = await freePort()
  server = spawn(
    join(repo, 'packages/server/bin/solo-harness'),
    ['serve', join(dir, 'campaigns', 'chat-cards'), '--referee', 'none', '--seed', '7', '--port', String(port), '--web-dist', join(repo, 'web/dist')],
    { stdio: 'ignore', env: { ...process.env, HOME: join(dir, 'home'), XDG_CONFIG_HOME: join(dir, 'config'), XDG_DATA_HOME: join(dir, 'data') } },
  )
  url = `http://127.0.0.1:${port}/`
  for (let tries = 0; tries < 100; tries++) {
    try {
      if ((await fetch(url)).ok) return
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`solo-harness did not answer at ${url}`)
})

test.afterAll(async () => {
  if (server && server.exitCode === null) {
    const exited = new Promise((r) => server.once('exit', r))
    server.kill('SIGTERM')
    await exited
  }
  if (dir) rmSync(dir, { recursive: true, force: true })
})

async function open(page: Page, design: string, theme: string): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`${url}?design=${design}`)
  await enterTable(page)
  await page.locator('.panel.chat .content > *').first().waitFor()
  await chooseTheme(page, theme)
  await page.locator(`html[data-theme="${theme}"]`).waitFor()
  await page.evaluate('document.fonts.ready')
}

for (const design of DESIGNS) {
  for (const theme of THEMES) {
    test(`${design} in ${theme}`, async ({ page }) => {
      test.skip(!asked(design, theme), 'not asked for')
      await open(page, design, theme)
      await page.waitForTimeout(300)
      await expect(page.getByRole('button', { name: 'Jump to latest' })).toHaveCount(0)
      await page.screenshot({ path: `${shots}/${design}-${theme}-table.png` })

      // A tall window shows the whole chat with no scroll, so each part is one clip.
      const height = await page.locator('.panel.chat .content').evaluate((el) => el.scrollHeight)
      await page.setViewportSize({ width: 1440, height: Math.min(16000, height + 400) })
      await page.waitForTimeout(300)
      const panel = (await page.locator('.panel.chat').boundingBox())!
      for (const part of PARTS) {
        const first = (await page.locator(`.panel.chat [data-turn="${part.from}"]`).boundingBox())!
        const end = part.ask ? page.locator('.panel.chat [data-judgment]').last() : page.locator(`.panel.chat [data-turn="${part.to}"]`)
        const last = (await end.boundingBox())!
        const top = Math.max(0, first.y - 6)
        await page.screenshot({
          path: `${shots}/${design}-${theme}-${part.name}.png`,
          clip: { x: panel.x, y: top, width: panel.width, height: last.y + last.height + 10 - top },
        })
      }
    })
  }
}

// A click on a row of Ledger or on a sentence of Marginalia shows the numbers of the roll.
for (const design of ['ledger', 'marginalia']) {
  test(`${design} with the numbers of a roll open`, async ({ page }) => {
    test.skip(!asked(design, 'lantern'), 'not asked for')
    await open(page, design, 'lantern')
    const height = await page.locator('.panel.chat .content').evaluate((el) => el.scrollHeight)
    await page.setViewportSize({ width: 1440, height: Math.min(16000, height + 400) })
    const turn = page.locator('.panel.chat [data-turn="9"]')
    await turn.locator('[data-strike="crit"]').first().click()
    await turn.locator('[data-strike="down"]').first().click()
    await page.mouse.move(700, 300)
    await page.waitForTimeout(200)
    const panel = (await page.locator('.panel.chat').boundingBox())!
    const box = (await turn.boundingBox())!
    await page.screenshot({ path: `${shots}/${design}-lantern-numbers.png`, clip: { x: panel.x, y: box.y - 10, width: panel.width, height: box.height + 20 } })
  })
}

// The same two rounds with the chat dock 144 pixels wider.
test('each design in a wide dock', async ({ page }) => {
  test.skip(!asked('wide', 'lantern'), 'not asked for')
  await open(page, 'ledger', 'lantern')
  const handle = page.locator('.resize').first()
  await handle.focus()
  for (let i = 0; i < 9; i++) await page.keyboard.press('ArrowRight')
  try {
    for (const design of DESIGNS) {
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto(`${url}?design=${design}`)
      await enterTable(page)
      await page.locator('.panel.chat [data-turn]').first().waitFor()
      await page.evaluate('document.fonts.ready')
      const height = await page.locator('.panel.chat .content').evaluate((el) => el.scrollHeight)
      await page.setViewportSize({ width: 1440, height: Math.min(16000, height + 400) })
      await page.waitForTimeout(300)
      const panel = (await page.locator('.panel.chat').boundingBox())!
      const first = (await page.locator('.panel.chat [data-turn="8"]').boundingBox())!
      const last = (await page.locator('.panel.chat [data-turn="9"]').boundingBox())!
      await page.screenshot({ path: `${shots}/${design}-lantern-wide.png`, clip: { x: panel.x, y: first.y - 10, width: panel.width, height: last.y + last.height + 20 - first.y } })
    }
  } finally {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.locator('.resize').first().focus()
    for (let i = 0; i < 9; i++) await page.keyboard.press('ArrowLeft')
    await page.waitForTimeout(700)
  }
})

test('the current chat, for comparison', async ({ page }) => {
  test.skip(!asked('current', 'lantern'), 'not asked for')
  await open(page, 'current', 'lantern')
  await page.screenshot({ path: `${shots}/current-lantern-table.png` })
  const height = await page.locator('.panel.chat .content').evaluate((el) => el.scrollHeight)
  await page.setViewportSize({ width: 1440, height: Math.min(16000, height + 400) })
  await page.waitForTimeout(300)
  const panel = (await page.locator('.panel.chat').boundingBox())!
  const rounds = page.locator('.panel.chat .round')
  const first = (await rounds.first().boundingBox())!
  const last = (await rounds.nth(2).boundingBox())!
  await page.screenshot({ path: `${shots}/current-lantern-round.png`, clip: { x: panel.x, y: first.y - 10, width: panel.width, height: last.y - first.y + 10 } })
})

// This test changes the campaign, so it runs last: the answer and the attack arrive as live events, not as history.
test('a live answer and a live attack show in a design', async ({ page }) => {
  test.skip(!asked('live', 'lantern'), 'not asked for')
  await open(page, 'ledger', 'lantern')
  const chat = page.locator('.panel.chat')
  const strikes = await chat.locator('[data-strike]').count()
  await chat.getByRole('button', { name: 'It flees' }).click()
  await expect(chat.locator('[data-ruling]')).toHaveCount(2)
  await expect(chat.locator('[data-judgment]')).toHaveCount(0)
  await page.getByRole('button', { name: /^Wren attacks goblin m3/ }).click()
  await expect(chat.locator('[data-strike]')).toHaveCount(strikes + 1)
  await page.waitForTimeout(300)
  await page.screenshot({ path: `${shots}/ledger-lantern-live.png` })
  await chat.locator('.lines').hover()
  await page.mouse.wheel(0, -600)
  await expect(chat.getByRole('button', { name: 'Jump to latest' })).toHaveCount(1)
  for (const design of ['heraldry', 'marginalia']) {
    await page.goto(`${url}?design=${design}`)
    await enterTable(page)
    await expect(chat.locator('[data-ruling]')).toHaveCount(2)
    await page.waitForTimeout(300)
    await page.screenshot({ path: `${shots}/${design}-lantern-live.png` })
  }
})
