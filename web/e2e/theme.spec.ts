import { globSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chooseTheme, enterTable, expect, test } from './fixtures.ts'

const SRC = join(import.meta.dirname, '..', 'src')
const THEME_DIR = join(SRC, 'theme')
const PLUGINS = join(SRC, '..', '..', 'plugins')

const componentFiles = [
  ...readdirSync(join(SRC, 'lib')).filter((f) => f.endsWith('.svelte')).map((f) => join(SRC, 'lib', f)),
  ...globSync('*/web/*.svelte', { cwd: PLUGINS }).map((f) => join(PLUGINS, f)),
  join(SRC, 'App.svelte'),
  join(SRC, 'app.css'),
]

test('no component or app.css holds a color or a font name', () => {
  const colour = /#[0-9a-fA-F]{3,8}\b|\b(?:rgb|rgba|hsl|hsla)\(|font-family: *(?! |var\()|\bfont:\s*[^;]*\b(?:serif|sans-serif|Georgia|system-ui)/
  const offenders = componentFiles.filter((f) => colour.test(readFileSync(f, 'utf8').replaceAll('#app', '')))
  expect(offenders).toEqual([])
})

test('every theme defines the same variables', () => {
  const names = (file: string) => [...readFileSync(join(THEME_DIR, file), 'utf8').matchAll(/^\s*(--[\w-]+):/gm)].map((m) => m[1]).sort()
  const themes = readdirSync(THEME_DIR).filter((f) => /^[a-z]+\.css$/.test(f) && f !== 'base.css' && f !== 'fonts.css')
  expect(themes).toContain('lantern.css')
  const lantern = names('lantern.css')
  for (const t of themes) expect(names(t)).toEqual(lantern)
})

test('Lantern is applied, and its fonts load with no request to another host', async ({ page, launch }) => {
  const harness = await launch()
  const origin = new URL(harness.url).origin
  const foreign: string[] = []
  page.on('request', (r) => {
    if (r.url().startsWith('http') && new URL(r.url()).origin !== origin) foreign.push(r.url())
  })
  await page.goto(harness.url)
  await enterTable(page)
  await page.getByText('Gatehouse').first().waitFor()
  expect(await page.evaluate(() => (globalThis as any).document.documentElement.dataset.theme)).toBe('lantern')
  const accent = await page.evaluate(() => (globalThis as any).getComputedStyle((globalThis as any).document.documentElement).getPropertyValue('--accent').trim())
  expect(accent).toBe('#c9a25e')
  const loaded = await page.evaluate(async () => {
    await (globalThis as any).document.fonts.load('16px Alegreya')
    await (globalThis as any).document.fonts.load('16px "Alegreya Sans"')
    return [...(globalThis as any).document.fonts].filter((f: any) => f.status === 'loaded').map((f: any) => f.family.replace(/"/g, ''))
  })
  expect(loaded).toContain('Alegreya')
  expect(loaded).toContain('Alegreya Sans')
  expect(foreign).toEqual([])
})

const FONTS = {
  survey: ['Literata', 'Atkinson Hyperlegible'],
  cyanotype: ['IBM Plex Serif', 'IBM Plex Sans'],
}

for (const [theme, families] of Object.entries(FONTS)) {
  test(`${theme} loads its bundled fonts with no request to another host`, async ({ page, launch }) => {
    const harness = await launch()
    const origin = new URL(harness.url).origin
    const foreign: string[] = []
    page.on('request', (r) => {
      if (r.url().startsWith('http') && new URL(r.url()).origin !== origin) foreign.push(r.url())
    })
    await page.goto(harness.url)
    await enterTable(page)
    await page.getByText('Gatehouse').first().waitFor()
    await chooseTheme(page, theme)
    const loaded = await page.evaluate(async (families) => {
      for (const family of families) await (globalThis as any).document.fonts.load(`16px "${family}"`)
      return [...(globalThis as any).document.fonts].filter((f: any) => f.status === 'loaded').map((f: any) => f.family.replace(/"/g, ''))
    }, families)
    for (const family of families) expect(loaded).toContain(family)
    expect(foreign).toEqual([])
  })
}
