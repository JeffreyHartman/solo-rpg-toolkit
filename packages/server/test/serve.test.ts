/** Tests for `serveOptions`, the flags of `solo-harness serve`. */
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { HarnessError } from '../src/errors.ts'
import { DEFAULT_PORT, serveOptions } from '../src/serve.ts'

const REPO = '/repo'

test('serve reads the campaign, the port and the web build of the flags', () => {
  assert.deepEqual(serveOptions(['camp', '--referee', 'none', '--port', '9000', '--web-dist', 'dist', '--seed', '7'], REPO), {
    campaign: resolve('camp'), port: 9000, webDist: resolve('dist'),
  })
})

test('serve takes the default port and the web build of the checkout', () => {
  assert.deepEqual(serveOptions(['camp', '--referee', 'none'], REPO), {
    campaign: resolve('camp'), port: DEFAULT_PORT, webDist: '/repo/web/dist',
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
  assert.throws(() => serveOptions(['camp', '--referee', 'none', '--port', 'x'], REPO), { message: "--port: invalid int value: 'x'" })
})
