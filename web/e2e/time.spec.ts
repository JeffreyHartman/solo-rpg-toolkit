import { enterTable, expect, test } from './fixtures.ts'

test('the player sets the time forward and back from the status-line clock', async ({ page, launch }) => {
  const harness = await launch({})
  await page.goto(harness.url)
  await enterTable(page)
  const clock = page.getByRole('button', { name: 'Day 1, turn 1' })

  await clock.click()
  const editor = page.getByRole('dialog', { name: 'Time' })
  await editor.getByLabel('Time count').fill('14')
  await editor.getByLabel('Time unit').selectOption('dungeon turns')
  await editor.getByRole('button', { name: 'Set time' }).click()
  await expect(page.getByRole('button', { name: 'Day 1, turn 15' })).toBeVisible()

  await editor.getByLabel('Time count').fill('2')
  await editor.getByRole('button', { name: 'Set time' }).click()
  await expect(page.getByRole('button', { name: 'Day 1, turn 3' })).toBeVisible()
  await expect(page.getByText('The time is set to 2 dungeon turns.')).toBeVisible()

  await editor.getByLabel('Time count').fill('3')
  await editor.getByLabel('Time unit').selectOption('days')
  await editor.getByRole('button', { name: 'Set time' }).click()
  await expect(page.getByRole('button', { name: 'Day 4, turn 1' })).toBeVisible()
})

test('the clock and the light line stay in the top bar when both docks are open', async ({ page, launch }) => {
  const harness = await launch({})
  await page.goto(harness.url)
  await enterTable(page)
  await expect(page.locator('section.panel[data-panel="chat"]')).toBeVisible()
  await expect(page.locator('section.panel[data-panel="party"]')).toBeVisible()

  const bar = (await page.locator('header.bar').boundingBox())!
  for (const part of [page.getByRole('button', { name: 'Day 1, turn 1' }), page.getByText(/^light:/)]) {
    const shown = await part.evaluate((el) => {
      const r = el.getBoundingClientRect()
      return el.contains(el.ownerDocument.elementFromPoint(r.right - 2, r.top + r.height / 2))
    })
    expect(shown).toBe(true)
    const box = (await part.boundingBox())!
    expect(box.x + box.width).toBeLessThanOrEqual(bar.x + bar.width)
  }
})

test('the session stays in view in a narrow top bar while the light or time editor is open', async ({ page, launch }) => {
  await page.setViewportSize({ width: 1000, height: 800 })
  const harness = await launch({})
  await page.goto(harness.url)
  await enterTable(page)
  const session = page.locator('header.bar').getByText('session 1')
  const uncovered = () => session.evaluate((el) => {
    const r = el.getBoundingClientRect()
    return [r.left + 2, r.right - 2].every((x) => el.contains(el.ownerDocument.elementFromPoint(x, r.top + r.height / 2)))
  })

  for (const [button, editor] of [[/^light:/, 'Light'], [/^Day 1, turn 1$/, 'Time']] as const) {
    await page.getByRole('button', { name: button }).click()
    await expect(page.getByRole('dialog', { name: editor })).toBeVisible()
    expect(await uncovered()).toBe(true)
    await page.getByRole('button', { name: button }).click()
  }
})

test('on a narrow screen the light and time editors stay left of the right dock', async ({ page, launch }) => {
  await page.setViewportSize({ width: 1000, height: 800 })
  const harness = await launch({})
  await page.goto(harness.url)
  await enterTable(page)
  const dock = (await page.locator('[data-dock="right"]').boundingBox())!

  for (const [button, name] of [[/^light:/, 'Light'], [/^Day 1, turn 1$/, 'Time']] as const) {
    await page.getByRole('button', { name: button }).click()
    const editor = (await page.getByRole('dialog', { name }).boundingBox())!
    expect(editor.x + editor.width, name).toBeLessThanOrEqual(dock.x)
    await page.getByRole('button', { name: button }).click()
  }
})
