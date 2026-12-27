// The chat line that offers a compact when the Referee's context passes the budget.
import { enterTable, expect, test } from './fixtures.ts'

test('a turn over the budget offers "Compact now", which runs a compact and reports it', async ({ page, launch }) => {
  const harness = await launch({ dice: [], referee: [[{ say: 'Dust settles.' }, { tokens: 61_200 }]] })
  await page.goto(harness.url)
  await enterTable(page)
  await page.getByLabel('Free text for the Referee').fill('I wait.')
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(page.getByText("The Referee's context is over the budget.")).toBeVisible()

  await page.getByRole('button', { name: 'Compact now' }).click()
  await expect(page.getByText('The compact did not shrink the context (61.2k tokens).')).toBeVisible()
})

test('while a compact runs, "Compact now" is off and says so', async ({ page, launch }) => {
  const harness = await launch({
    dice: [], referee: [[{ say: 'Dust settles.' }, { tokens: 61_200 }], [{ say: 'The dust stirs.' }, { tokens: 61_300 }]],
  })
  let compact = () => {}
  let sent = 0
  await page.routeWebSocket(/\/ws$/, (socket) => {
    const server = socket.connectToServer()
    socket.onMessage((message) => {
      if (JSON.parse(String(message)).type !== 'compact') return server.send(message)
      sent += 1
      compact = () => server.send(message)
    })
  })
  await page.goto(harness.url)
  await enterTable(page)
  const chat = page.getByLabel('Free text for the Referee')
  await chat.fill('I wait.')
  await page.getByRole('button', { name: 'Send' }).click()
  const offer = page.locator('button.offer')
  await offer.click()

  await expect(offer).toHaveText('Compacting…')
  await expect(offer).toBeDisabled()
  // The context reading of another turn is not the end of the compact.
  await chat.fill('I wait more.')
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(page.getByRole('button', { name: /^Context 61.3k/ })).toBeVisible()
  await expect(offer).toHaveText('Compacting…')
  await expect(offer).toBeDisabled()

  compact()
  await expect(page.getByText('The compact did not shrink the context (61.3k tokens).')).toBeVisible()
  await expect(offer).toHaveText('Compact now')
  await expect(offer).toBeEnabled()
  expect(sent).toBe(1)
})
