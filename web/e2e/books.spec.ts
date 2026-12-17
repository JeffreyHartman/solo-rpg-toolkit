// The Books screen: Choose, the check, Import and the report, against the hidden test importer and small fake PDFs.
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, goTo, test } from './fixtures.ts'
import { fakeShelf } from './harness.ts'

test('the player chooses a folder, sees its check, imports it and reads the report', async ({ page, launch }) => {
  const shelf = fakeShelf()
  const harness = await launch({ testImporters: true })
  await page.goto(harness.url)
  await page.getByRole('button', { name: 'Main menu' }).click()
  await page.getByRole('button', { name: 'Open Books' }).click()

  const row = page.getByRole('article', { name: 'Fake Rules' })
  await expect(row).toContainText('not imported')
  await expect(page.getByRole('article', { name: 'OSE Classic Fantasy' })).toBeVisible()
  await expect(page.getByRole('article', { name: 'OSE Advanced Fantasy' })).toBeVisible()
  await expect(row.getByRole('button', { name: 'Import' })).toBeDisabled()

  await row.getByRole('button', { name: 'Choose…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Choose books for Fake Rules' })
  await goTo(dialog, join(shelf, 'more'))
  await expect(dialog.getByText('fake two.pdf')).toBeVisible()
  await dialog.getByRole('button', { name: 'Up' }).click()
  await expect(dialog.getByRole('button', { name: 'more' })).toBeVisible()
  await expect(dialog.getByText('notes.pdf')).toBeVisible()
  await dialog.getByRole('button', { name: 'Choose this folder' }).click()

  await expect(dialog).toBeHidden()
  const check = row.getByLabel('Check of Fake Rules')
  await expect(check).toContainText('Found 2 books')
  await expect(check).toContainText('Fake Extras (fake two.pdf)')
  await expect(check).toContainText('1 other PDF not recognised')
  const skipped = check.getByText('Skipped: fake sequel.pdf: Fake Sequel: not supported yet: no test copy')
  await expect(skipped).toBeVisible()
  await expect(check.getByText(/Refused/)).toHaveCount(0)
  await expect(row).toContainText(shelf)
  await expect(row).toContainText('not imported')

  await row.getByRole('button', { name: 'Import' }).click()

  await expect(row.getByLabel('Last import of Fake Rules')).toContainText('Fake Rules: written to')
  await expect(row).toContainText(/imported on \d{4}-\d\d-\d\d/)
  await expect(row.getByRole('button', { name: 'Re-import' })).toBeEnabled()
})

test('the player picks single PDFs, and a pick that is gone says so', async ({ page, launch }) => {
  const shelf = fakeShelf()
  const harness = await launch({ testImporters: true })
  await page.goto(harness.url)
  await page.getByRole('button', { name: 'Main menu' }).click()
  await page.getByRole('button', { name: 'Open Books' }).click()
  const row = page.getByRole('article', { name: 'Fake Rules' })

  await row.getByRole('button', { name: 'Choose…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Choose books for Fake Rules' })
  await goTo(dialog, shelf)
  await dialog.getByRole('checkbox', { name: 'fake one.pdf' }).check()
  await dialog.getByRole('button', { name: 'Choose 1 PDF' }).click()
  await expect(row.getByLabel('Check of Fake Rules')).toContainText('Found 1 book:')
  await row.getByRole('button', { name: 'Import' }).click()
  await expect(row).toContainText('1 of 2 books')
  await expect(row.getByLabel('Imported books of Fake Rules')).toHaveText('You have: Fake Rules')

  await row.getByRole('button', { name: 'Choose…' }).click()
  await goTo(dialog, join(shelf, 'unplugged'))
  await expect(dialog.getByRole('alert')).toContainText('No folder at')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()

  rmSync(join(shelf, 'fake one.pdf'))
  await page.getByRole('main', { name: 'Books' }).getByRole('button', { name: 'Back' }).click()
  await page.getByRole('button', { name: 'Open Books' }).click()

  await expect(row).toContainText(`${join(shelf, 'fake one.pdf')} is not there. Is the drive mounted?`)
})

test('the browse dialog opens in the folder of the last pick', async ({ page, launch }) => {
  const shelf = fakeShelf()
  const harness = await launch({ testImporters: true })
  await page.goto(harness.url)
  await page.getByRole('button', { name: 'Main menu' }).click()
  await page.getByRole('button', { name: 'Open Books' }).click()
  const row = page.getByRole('article', { name: 'Fake Rules' })
  await row.getByRole('button', { name: 'Choose…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Choose books for Fake Rules' })
  await goTo(dialog, join(shelf, 'more'))
  await dialog.getByRole('button', { name: 'Choose this folder' }).click()
  await expect(row.getByLabel('Check of Fake Rules')).toBeVisible()

  await row.getByRole('button', { name: 'Choose…' }).click()

  await expect(dialog.getByLabel('Folder path')).toHaveValue(join(shelf, 'more'))
})

test('two PDFs with the same name and the same refusal each show their line', async ({ page, launch }) => {
  const shelf = fakeShelf()
  for (const folder of ['', 'more']) {
    writeFileSync(join(shelf, folder, 'copy.pdf'), '%FAKE skipped\n')
    writeFileSync(join(shelf, folder, 'old.pdf'), '%FAKE refused\n')
  }
  const harness = await launch({ testImporters: true })
  await page.goto(harness.url)
  await page.getByRole('button', { name: 'Main menu' }).click()
  await page.getByRole('button', { name: 'Open Books' }).click()
  const row = page.getByRole('article', { name: 'Fake Rules' })

  await row.getByRole('button', { name: 'Choose…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Choose books for Fake Rules' })
  await goTo(dialog, shelf)
  await dialog.getByRole('button', { name: 'Choose this folder' }).click()

  const check = row.getByLabel('Check of Fake Rules')
  await expect(check.getByText('Skipped: copy.pdf: Fake Sequel: not supported yet: no test copy')).toHaveCount(2)
  await expect(check.getByText('Refused: old.pdf: a fake book that this importer refuses')).toHaveCount(2)
})
