// PROTOTYPE (#54). Saves screenshots of each Referee map from a running `vite` dev server (PROTO_URL).
import { test } from '@playwright/test'

const base = process.env.PROTO_URL ?? 'http://127.0.0.1:5199'
const maps = ['cavern', 'town', 'ship', 'fen']
const views = [
  { name: 'referee', q: 'view=referee&proposed=1' },
  { name: 'adr-only', q: 'view=referee&proposed=0' },
  { name: 'player', q: 'view=player&proposed=1' },
]

for (const m of maps)
  for (const v of views)
    test(`${m} ${v.name}`, async ({ page }) => {
      await page.setViewportSize({ width: 1600, height: 900 })
      await page.goto(`${base}/prototype-referee-maps.html?map=${m}&${v.q}`)
      await page.locator('svg.stage').waitFor()
      await page.waitForTimeout(400)
      await page.screenshot({ path: `e2e-output/referee-maps/${m}-${v.name}.png` })
    })
