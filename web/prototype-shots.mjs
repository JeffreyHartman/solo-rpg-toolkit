// PROTOTYPE (#131), never merge. Takes the screenshots of the module panel prototype from a served "Module panel"
// campaign: `node web/prototype-shots.mjs <url> <folder> [step]`. With a step name, only that step runs.
// `scripts/prototype-module-panel-shots` runs it.
import { chromium } from '@playwright/test'

const [url, out, only] = process.argv.slice(2)
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
page.on('pageerror', (e) => console.log('page error:', e.message))
page.on('console', (m) => m.type() === 'error' && console.log('console error:', m.text()))

const modules = page.locator('[data-panel="modules"]')
const mythic = page.locator('[data-panel="mythic"]')
const chat = page.locator('[data-panel="chat"]')
const settle = () => page.waitForTimeout(500)

async function shot(name) {
  await settle()
  await page.screenshot({ path: `${out}/${name}.png` })
  console.log(name)
}

async function step(name, action) {
  if (only && name !== only) return
  try {
    await action()
  } catch (error) {
    console.log(`FAILED ${name}: ${error.message.split('\n')[0]}`)
  }
}

async function variant(key) {
  await page.goto(`${url}?variant=${key}`)
  const campaign = page.getByText('Module panel').first()
  if (await campaign.isVisible().catch(() => false)) await campaign.click()
  await page.getByRole('button', { name: /^(Resume session \d+|Start a new session|Start the campaign)$/ }).click()
  await settle()
}

async function theme(id) {
  await page.getByRole('button', { name: 'Menu', exact: true }).click()
  await page.getByRole('combobox', { name: 'Theme' }).selectOption(id)
  await page.keyboard.press('Escape')
  await page.evaluate(() => document.activeElement?.blur())
  await page.mouse.move(720, 640)
  await settle()
}

async function grouping(label) {
  await modules.getByRole('radio', { name: label, exact: true }).click()
  await settle()
}

await variant('plugin')
await theme('lantern')

await step('groupings', async () => {
  for (const id of ['lantern', 'survey', 'cyanotype']) {
    await theme(id)
    await grouping('By plugin')
    await shot(`grouping-by-plugin-${id}`)
    await grouping('By kind')
    await shot(`grouping-by-kind-${id}`)
    await grouping('Search')
    await shot(`grouping-search-${id}`)
    await page.locator('.switcher').getByRole('button', { name: 'Next variant' }).click()
    await shot(`svelte-variant-${id}`)
    await variant('plugin')
  }
  await theme('lantern')
})

await step('fate check form', async () => {
  await grouping('By plugin')
  const form = modules.getByRole('form', { name: 'Fate check' })
  await form.getByRole('radio', { name: 'Very likely' }).click()
  await form.getByRole('textbox', { name: 'Question' }).fill('Is the crypt door barred from the inside?')
  await shot('form-fate-check-odds-and-question-lantern')
  await form.getByRole('button', { name: 'Roll' }).click()
  await shot('form-fate-check-result-card-lantern')
})

await step('meaning table picker', async () => {
  await modules.getByRole('button', { name: /^Meaning Two words/ }).click()
  const form = modules.getByRole('form', { name: 'Meaning' })
  await form.getByRole('button', { name: /^Meaning table:/ }).click()
  await shot('form-meaning-table-picker-open-lantern')
  await form.getByRole('searchbox').fill('dun')
  await shot('form-meaning-table-picker-filter-lantern')
  await form.getByRole('option').first().click()
  await form.getByRole('button', { name: 'Roll' }).click()
  await shot('form-meaning-result-card-lantern')
})

await step('one-click rolls', async () => {
  await modules.getByRole('group', { name: 'One-click rolls' }).first().getByRole('button', { name: /Descriptions/ }).click()
  await shot('one-click-roll-meaning-descriptions-lantern')
})

await step('list edit', async () => {
  const threads = modules.getByRole('region', { name: 'Threads' })
  await threads.scrollIntoViewIfNeeded()
  await threads.getByRole('textbox', { name: 'Add to Threads' }).fill('The bell-warden')
  await threads.getByRole('textbox', { name: 'Add to Threads' }).press('Enter')
  await settle()
  await threads.getByRole('button', { name: /The bell-warden/ }).first().click()
  await threads.scrollIntoViewIfNeeded()
  await shot('list-edit-entry-with-record-offer-lantern')
  await threads.getByRole('button', { name: /^Link to the record/ }).click()
  await threads.getByRole('radio', { name: '2', exact: true }).click()
  await shot('list-edit-entry-linked-to-record-lantern')
  await theme('survey')
  await threads.scrollIntoViewIfNeeded()
  await shot('list-edit-entry-linked-to-record-survey')
  await theme('lantern')
  await threads.getByRole('button', { name: 'Draw' }).click()
  await shot('list-draw-a-thread-lantern')
})

await step('by kind forms', async () => {
  await grouping('By kind')
  await modules.getByRole('tab', { name: 'Scenes' }).click()
  await shot('grouping-by-kind-scenes-tab-lantern')
  await modules.getByRole('tab', { name: 'Lists' }).click()
  await shot('grouping-by-kind-lists-tab-lantern')
})

await step('search', async () => {
  await grouping('Search')
  const box = modules.getByRole('searchbox', { name: 'Search the modules' })
  await box.fill('smell')
  await shot('search-finds-a-meaning-table-lantern')
  await box.fill('marta')
  await page.keyboard.press('Enter')
  await shot('search-finds-a-list-entry-lantern')
  await box.fill('Does the warden know that we are here?')
  await shot('search-question-shows-odds-lantern')
  await theme('cyanotype')
  await shot('search-question-shows-odds-cyanotype')
  await theme('lantern')
  await modules.getByRole('radiogroup', { name: 'Fate check odds' }).getByRole('radio', { name: 'Unlikely', exact: true }).click()
  await shot('search-question-asked-lantern')
})

await step('ask the referee', async () => {
  const card = chat.locator('.card').last()
  await card.scrollIntoViewIfNeeded()
  await shot('card-ask-the-referee-button-lantern')
  await card.getByRole('button', { name: 'Ask the Referee' }).click()
  await page.waitForTimeout(1500)
  await shot('card-ask-the-referee-answer-lantern')
  await theme('survey')
  await shot('card-ask-the-referee-answer-survey')
  await theme('lantern')
})

await step('out of character', async () => {
  const box = chat.getByRole('textbox')
  await box.click()
  await box.pressSequentially('// why is the chaos factor so high?')
  await shot('chat-out-of-character-prefix-lantern')
  await box.press('Enter')
  await page.waitForTimeout(1500)
  await shot('chat-out-of-character-sent-lantern')
  await chat.getByRole('button', { name: /^(As |In character)/ }).click()
  await box.fill('Can we play the next scene faster?')
  await shot('chat-out-of-character-toggle-lantern')
  await theme('survey')
  await shot('chat-out-of-character-toggle-survey')
  await theme('lantern')
  await box.fill('')
  await chat.getByRole('button', { name: 'Out of character' }).click()
})

await step('svelte variant', async () => {
  await variant('svelte')
  await page.setViewportSize({ width: 1440, height: 1900 })
  await shot('svelte-variant-whole-panel-lantern')
  await theme('survey')
  await shot('svelte-variant-whole-panel-survey')
  await theme('lantern')
  await page.setViewportSize({ width: 1440, height: 1000 })
  await mythic.getByRole('textbox', { name: 'Question' }).fill('Does the bell still ring?')
  await mythic.getByRole('button', { name: /^Ask at Likely odds/ }).hover()
  await shot('svelte-fate-ladder-question-lantern')
  await mythic.getByRole('button', { name: /^Ask at Likely odds/ }).click()
  await shot('svelte-fate-ladder-answer-lantern')
  await mythic.getByRole('button', { name: 'End scene' }).click()
  await shot('svelte-end-scene-choices-lantern')
  await mythic.getByRole('button', { name: /^Out of control/ }).click()
  await shot('svelte-between-scenes-lantern')
  await mythic.getByRole('textbox', { name: 'Expected scene' }).fill('The warden bars the crypt door behind us')
  await mythic.getByRole('button', { name: 'Test the scene' }).click()
  await shot('svelte-scene-tested-lantern')
  const sheet = mythic.getByRole('region', { name: 'Threads list' })
  await sheet.getByRole('button', { name: 'Draw' }).click()
  await sheet.scrollIntoViewIfNeeded()
  await shot('svelte-list-sheet-drawn-line-lantern')
  await theme('cyanotype')
  await sheet.scrollIntoViewIfNeeded()
  await shot('svelte-list-sheet-drawn-line-cyanotype')
  await theme('lantern')
})

await step('whole data panel', async () => {
  await variant('plugin')
  await page.setViewportSize({ width: 1440, height: 1900 })
  await shot('grouping-by-plugin-whole-panel-lantern')
  await theme('survey')
  await shot('grouping-by-plugin-whole-panel-survey')
  await theme('lantern')
})

await step('extras', async () => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await variant('plugin')
  const form = modules.getByRole('form', { name: 'Fate check' })
  await form.getByRole('radio', { name: 'Nearly impossible' }).click()
  await form.getByRole('button', { name: 'Pin' }).click()
  await shot('one-click-roll-pinned-by-the-player-lantern')
  const threads = modules.getByRole('region', { name: 'Threads' })
  await threads.getByRole('button', { name: /^Open the record Threads/ }).click()
  await shot('list-record-link-opens-the-record-lantern')
})

await browser.close()
