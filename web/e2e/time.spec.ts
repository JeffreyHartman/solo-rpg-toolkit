import { enterTable, expect, test } from './fixtures.ts'

test('the player sets the time forward and back from the status-line clock', async ({ page, launch }) => {
  const harness = await launch({})
  await page.goto(harness.url)
  await enterTable(page)
  const clock = page.getByRole('button', { name: 'turn 0' })

  await clock.click()
  const editor = page.getByRole('dialog', { name: 'Time' })
  await editor.getByLabel('Time count').fill('14')
  await editor.getByLabel('Time unit').selectOption('dungeon turns')
  await editor.getByRole('button', { name: 'Set time' }).click()
  await expect(page.getByRole('button', { name: 'turn 14' })).toBeVisible()

  await editor.getByLabel('Time count').fill('2')
  await editor.getByRole('button', { name: 'Set time' }).click()
  await expect(page.getByRole('button', { name: 'turn 2' })).toBeVisible()
  await expect(page.getByText('The time is set to 2 dungeon turns.')).toBeVisible()
})

test('the clock and the light line stay in the top bar when both docks are open', async ({ page, launch }) => {
  const harness = await launch({})
  await page.goto(harness.url)
  await enterTable(page)
  await expect(page.locator('section.panel[data-panel="chat"]')).toBeVisible()
  await expect(page.locator('section.panel[data-panel="party"]')).toBeVisible()

  const bar = (await page.locator('header.bar').boundingBox())!
  for (const part of [page.getByRole('button', { name: 'turn 0' }), page.getByText(/^light:/)]) {
    const shown = await part.evaluate((el) => {
      const r = el.getBoundingClientRect()
      return el.contains(el.ownerDocument.elementFromPoint(r.right - 2, r.top + r.height / 2))
    })
    expect(shown).toBe(true)
    const box = (await part.boundingBox())!
    expect(box.x + box.width).toBeLessThanOrEqual(bar.x + bar.width)
  }
})
