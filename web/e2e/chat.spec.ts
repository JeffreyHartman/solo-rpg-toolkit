import { enterTable, expect, test } from './fixtures.ts'

test.describe('chat', () => {
  /** The demo server runs no Referee, so the page's socket is wrapped to answer each `say` with a turn. */
  async function open(page: any, launch: any) {
    const harness = await launch()
    let turn = 0
    let page_ws: any
    await page.routeWebSocket(/\/ws$/, (ws: any) => {
      page_ws = ws
      const server = ws.connectToServer()
      ws.onMessage((raw: string) => {
        const message = JSON.parse(raw)
        if (message.type !== 'say') return server.send(raw)
        ws.send(JSON.stringify({ type: 'player', text: message.text }))
        ws.send(JSON.stringify({ type: 'referee', event: { type: 'text', text: `The Referee answers ${++turn}.` } }))
        ws.send(JSON.stringify({ type: 'referee', event: { type: 'done' } }))
      })
    })
    await page.goto(harness.url)
    await enterTable(page)
    await page.getByText('Gatehouse').first().waitFor()
    const pushEvent = (event: object) => page_ws.send(JSON.stringify({ type: 'referee', event }))
    const push = (text: string) => pushEvent({ type: 'text', text })
    return { box: page.getByLabel('Free text for the Referee'), push, pushEvent }
  }

  const gap = (page: any) =>
    page.locator('.lines').evaluate((el: any) => el.scrollHeight - el.scrollTop - el.clientHeight)

  test('follows new text, stops after a scroll up, and jumps back', async ({ page, launch }) => {
    const { box, push } = await open(page, launch)
    for (let i = 1; i <= 30; i++) {
      await box.fill(`Line number ${i} of the log`)
      await box.press('Enter')
    }
    await expect(page.getByText('Line number 30 of the log')).toBeVisible()
    expect(await gap(page)).toBeLessThan(24)
    await expect(page.getByRole('button', { name: 'Jump to latest' })).toHaveCount(0)

    await page.locator('.lines').hover()
    await page.mouse.wheel(0, -600)
    await expect(page.getByRole('button', { name: 'Jump to latest' })).toBeVisible()
    const top = await page.locator('.lines').evaluate((el: any) => el.scrollTop)

    push(' Streamed while the reader is up.')
    await expect(page.getByText('Streamed while the reader is up.')).toHaveCount(1)
    expect(await page.locator('.lines').evaluate((el: any) => el.scrollTop)).toBe(top)

    await page.getByRole('button', { name: 'Jump to latest' }).click()
    await expect.poll(() => gap(page)).toBeLessThan(24)
    await expect(page.getByRole('button', { name: 'Jump to latest' })).toHaveCount(0)
  })

  test('Enter sends, Shift+Enter adds a line, Up recalls, the input grows', async ({ page, launch }) => {
    const { box } = await open(page, launch)
    const one = (await box.boundingBox()).height
    await box.fill('first')
    await box.press('Shift+Enter')
    await box.pressSequentially('second')
    await box.press('Shift+Enter')
    await box.pressSequentially('third')
    expect((await box.boundingBox()).height).toBeGreaterThan(one + 10)
    await expect(page.locator('.turn.player')).toHaveCount(0)

    await box.press('Enter')
    await expect(page.locator('.turn.player .speaker').first()).toHaveText('You')
    await expect(box).toHaveValue('')
    expect((await box.boundingBox()).height).toBeLessThanOrEqual(one + 1)

    await box.press('ArrowUp')
    await expect(box).toHaveValue('first\nsecond\nthird')
  })

  test('the cards filter hides player text', async ({ page, launch }) => {
    const { box } = await open(page, launch)
    await box.fill('Hello there')
    await box.press('Enter')
    await expect(page.getByText('Hello there')).toBeVisible()
    await page.getByRole('button', { name: 'Cards only' }).click()
    await expect(page.getByText('Hello there')).toHaveCount(0)
    await page.getByRole('button', { name: 'Everything' }).click()
    await expect(page.getByText('Hello there')).toBeVisible()
  })

  test('harness notes and out-of-character notes are folded until clicked', async ({ page, launch }) => {
    const { push, pushEvent } = await open(page, launch)
    push('You see a hall.')
    pushEvent({ type: 'tool_start', id: 't1', label: 'Read the map' })
    pushEvent({ type: 'tool_result', id: 't1', ok: true })
    await expect(page.locator('details.notes summary')).toContainText('Harness notes (1)')
    await expect(page.getByText('Read the map')).toBeHidden()
    await page.locator('details.notes summary').click()
    await expect(page.getByText('Read the map')).toBeVisible()
  })

  test('a failed tool row is muted when a later tool row retries it, and red when it ends the turn', async ({ page, launch }) => {
    const { pushEvent } = await open(page, launch)
    pushEvent({ type: 'tool_start', id: 't1', label: 'Move the token' })
    pushEvent({ type: 'tool_result', id: 't1', ok: false, error: 'no such area' })
    pushEvent({ type: 'tool_start', id: 't2', label: 'Move the token again' })
    pushEvent({ type: 'tool_result', id: 't2', ok: true })
    const summary = page.locator('details.notes summary')
    await summary.click()

    const color = (row: any) => row.evaluate((el: any) => (globalThis as any).getComputedStyle(el).color)
    const retried = page.locator('.tool.failed').first()
    await expect(retried).toHaveAttribute('title', 'no such area')
    expect(await color(retried)).toBe(await color(summary))
    await expect(summary.locator('.tag.bad')).toHaveCount(0)

    pushEvent({ type: 'tool_start', id: 't3', label: 'Write a file' })
    pushEvent({ type: 'tool_result', id: 't3', ok: false, denied: true, error: 'not allowed' })
    pushEvent({ type: 'tool_start', id: 't4', label: 'Open the door' })
    pushEvent({ type: 'tool_result', id: 't4', ok: false, error: 'no door' })
    const last = page.locator('.tool.failed').last()
    expect(await color(last)).not.toBe(await color(retried))
    expect(await color(page.locator('.tool.denied'))).toBe(await color(last))
    await expect(summary.locator('.tag.bad')).toHaveCount(1)
  })

  test('narration that streams after a new snapshot opens a new line', async ({ page, launch }) => {
    const harness = await launch()
    let snapshot = ''
    let toPage: (raw: string) => void = () => {}
    await page.routeWebSocket(/\/ws$/, (ws: any) => {
      const server = ws.connectToServer()
      toPage = (raw) => ws.send(raw)
      ws.onMessage((raw: string) => server.send(raw))
      server.onMessage((raw: string) => {
        if (JSON.parse(raw).type === 'snapshot') snapshot = raw
        ws.send(raw)
      })
    })
    await page.goto(harness.url)
    await enterTable(page)
    await page.getByText('Gatehouse').first().waitFor()
    toPage(JSON.stringify({ type: 'referee', event: { type: 'text', text: 'Before the drop.' } }))
    await expect(page.getByText('Before the drop.')).toBeVisible()
    toPage(snapshot)
    toPage(JSON.stringify({ type: 'referee', event: { type: 'text', text: 'After the drop.' } }))
    await expect(page.getByText('After the drop.')).toBeVisible()
  })
})
