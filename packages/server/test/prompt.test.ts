/** Tests for `terminalPrompt`, the terminal question of `serve` with no saved campaigns folder. */
import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import { terminalPrompt } from '../src/prompt.ts'

test('the prompt writes the question and resolves to the line the user types', async () => {
  const input = new PassThrough()
  const output = new PassThrough()
  const asked = terminalPrompt(input, output)('Where? ')
  input.write('~/games\n')

  assert.equal(await asked, '~/games')
  assert.equal(String(output.read() as Buffer), 'Where? ')
})

test('the prompt resolves to null at the end of the input', async () => {
  const input = new PassThrough()
  const asked = terminalPrompt(input, new PassThrough())('Where? ')
  input.end()

  assert.equal(await asked, null)
})

test('an input error rejects the prompt and the process goes on', async () => {
  const input = new PassThrough()
  const asked = terminalPrompt(input, new PassThrough())('Where? ')
  input.destroy(new Error('the terminal went away'))

  await assert.rejects(asked, { message: 'the terminal went away' })
})
