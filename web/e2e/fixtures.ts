import { expect, test as base, type Locator, type Page } from '@playwright/test'
import { startHarness, startScriptedHarness, type Harness, type HarnessOptions, type ScriptedHarness } from './harness.ts'

/** Sends one browser-to-server message from Node; the server broadcasts its results to the page too. */
export async function sendMessage(harness: Harness, message: Record<string, unknown>): Promise<void> {
  const socket = new WebSocket(harness.url.replace(/^http/, 'ws') + 'ws')
  await new Promise<void>((done, fail) => {
    socket.onerror = () => fail(new Error('websocket failed'))
    socket.onmessage = () => {
      // The first message is the snapshot; the command goes after it.
      socket.send(JSON.stringify(message))
      setTimeout(() => {
        socket.close()
        done()
      }, 300)
      socket.onmessage = null
    }
  })
}

/**
 * Adds an item record on `carrier`, a member id or `party`, to `state.items` for each `[name, quantity]`, with the ids
 * that the engine would give, for an `editState`.
 */
export function giveItems(state: Record<string, any>, carrier: string, rows: [string, number][]): void {
  state.items ??= []
  state.next_ids ??= {}
  for (const [name, quantity] of rows) {
    state.next_ids.i = (state.next_ids.i ?? 0) + 1
    state.items.push({ id: `i${state.next_ids.i}`, name, quantity, carrier, kind: 'item', data: {} })
  }
}

/** The torch of a new OSE campaign, lit in the hand of the member `bearer`, for an `editState`. */
export function litTorch(state: Record<string, any>, bearer = 'c1'): void {
  state.light = [{ id: 'l1', source: 'torch', bearer, remaining: { value: 3600, max: 3600 } }]
  state.items ??= []
}

/** Lights a torch for the first member with the light line of the status bar. */
export async function lightTorch(page: Page): Promise<void> {
  const line = page.getByRole('button', { name: /^light:/ })
  await line.click()
  await page.getByRole('dialog', { name: 'Light' }).getByRole('button', { name: 'Light', exact: true }).click()
  await expect(line).toHaveText(/torch 6\/6/)
  await line.click()
}

/** Clicks the one offer on the campaign screen: Resume session N, Start a new session, or Start the campaign. */
export async function enterTable(page: Page): Promise<void> {
  const enter = page.getByRole('button', { name: /^(Resume session \d+|Start a new session|Start the campaign)$/ })
  await enter.click()
  await enter.waitFor({ state: 'hidden' })
}

/** Rolls the scores by 3d6 in order in the OSE creation form and makes a Fighter called `name`. */
export async function createCharacter(page: Page, name: string): Promise<void> {
  const form = page.getByRole('form', { name: 'Create your character' })
  await form.getByRole('button', { name: 'Roll scores' }).click()
  await form.getByLabel('Name').fill(name)
  await form.getByRole('button', { name: 'Create a character' }).click()
}

/** Opens the top bar menu and clicks one item, for example `End session`. */
export async function menuAction(page: Page, name: string): Promise<void> {
  const menu = page.getByRole('menu', { name: 'Menu' })
  if (!(await menu.isVisible())) await page.getByRole('button', { name: 'Menu', exact: true }).click()
  await menu.getByRole('menuitem', { name, exact: true }).click()
}

/** The checkbox of a map display option, after the Map options popover of the top bar is open. */
export async function mapOption(page: Page, name: string): Promise<Locator> {
  const box = page.getByRole('checkbox', { name })
  if (!(await box.isVisible())) await page.getByRole('button', { name: 'Map options' }).click()
  return box
}

/**
 * Types `path` into the browse dialog of the Books screen, and waits for that folder's listing or its error.
 * It first waits for the opening listing: the dialog writes that listing's path into the field, and a `fill` that runs before it ends as `<home><path>`.
 */
export async function goTo(dialog: Locator, path: string): Promise<void> {
  await dialog.getByRole('list').waitFor()
  await dialog.getByLabel('Folder path').fill(path)
  await dialog.getByRole('button', { name: 'Go', exact: true }).click()
  await dialog.getByRole('list', { name: `Folder ${path}`, exact: true }).or(dialog.getByRole('alert')).waitFor()
}

/** The URLs that `page` asks of a host other than the one of `url`. The list grows while the page runs. */
export function foreignRequests(page: Page, url: string): string[] {
  const { host } = new URL(url)
  const foreign: string[] = []
  page.on('request', (request) => {
    const target = new URL(request.url())
    if (/^(http|ws)s?:$/.test(target.protocol) && target.host !== host) foreign.push(request.url())
  })
  return foreign
}

/** Chooses a theme in the top bar menu, then closes the menu. */
export async function chooseTheme(page: Page, theme: string): Promise<void> {
  await page.getByRole('button', { name: 'Menu', exact: true }).click()
  await page.getByRole('combobox', { name: 'Theme' }).selectOption(theme)
  await page.keyboard.press('Escape')
}

type Fixtures = {
  /** Starts a harness with the scripted Referee and dice; each one stops at the end of the test. */
  launchScripted: (script: Record<string, unknown>) => Promise<ScriptedHarness>
  /** Starts a demo harness; each one stops at the end of the test. */
  launch: (options?: HarnessOptions) => Promise<Harness>
}

export const test = base.extend<Fixtures>({
  launch: async ({}, use) => {
    const started: Harness[] = []
    await use(async (options) => {
      const harness = await startHarness(options)
      started.push(harness)
      return harness
    })
    await Promise.all(started.map((h) => h.stop()))
  },
  launchScripted: async ({}, use) => {
    const started: ScriptedHarness[] = []
    await use(async (script) => {
      const harness = await startScriptedHarness(script)
      started.push(harness)
      return harness
    })
    await Promise.all(started.map((h) => h.stop()))
  },
})

export { expect } from '@playwright/test'
