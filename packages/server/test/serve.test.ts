/** Tests for `serveOptions`, the flags of `solo-harness serve`. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HarnessError } from '../src/errors.ts'
import { DEFAULT_PORT, serveOptions, UsageError } from '../src/serve.ts'

const REPO = '/repo'

test('serve reads the campaign, the port, the seed and the web build of the flags, and keeps the paths as given', () => {
  assert.deepEqual(serveOptions(['camp', '--referee', 'none', '--port', '9000', '--web-dist', 'dist', '--seed', '7'], REPO), {
    campaign: 'camp', port: 9000, seed: 7, webDist: 'dist',
  })
})

test('serve reads a port and a seed in any Unicode decimal digits, as int does', () => {
  const options = serveOptions(['camp', '--referee', 'none', '--port', '\u0668\u0660\u0660\u0660', '--seed', ' 1_2 '], REPO)

  assert.deepEqual([options.port, options.seed], [8000, 12])
  assert.throws(() => serveOptions(['camp', '--referee', 'none', '--port', '1.0'], REPO), UsageError)
})

test('serve takes the default port and the web build of the checkout', () => {
  assert.deepEqual(serveOptions(['camp', '--referee', 'none'], REPO), {
    campaign: 'camp', port: DEFAULT_PORT, seed: null, webDist: '/repo/web/dist',
  })
})

test('serve refuses a flag of a part that is not ported, with its ticket', () => {
  assert.throws(() => serveOptions(['camp', '--referee', 'none', '--campaigns', 'c'], REPO), { message: '--campaigns is not ported yet (#158)' })
  assert.throws(() => serveOptions(['camp', '--referee', 'none', '--test-importers'], REPO), HarnessError)
})

test('serve refuses a Referee other than none, also the default sdk', () => {
  assert.throws(() => serveOptions(['camp'], REPO), /--referee sdk is not ported yet/)
  assert.throws(() => serveOptions(['camp', '--referee', 'scripted'], REPO), HarnessError)
})

test('serve refuses no campaign folder and a port that is not a number', () => {
  assert.throws(() => serveOptions(['--referee', 'none'], REPO), HarnessError)
  assert.throws(() => serveOptions(['camp', '--referee', 'none', '--port', 'x'], REPO), UsageError)
})
