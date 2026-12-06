/**
 * The flags of `solo-harness serve`, read as `cli.py` reads them. The flags of the parts that are not ported yet are
 * refused with the ticket that ports them.
 */
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { HarnessError } from './errors.ts'

export const DEFAULT_PORT = 8765
export const BIND_HOST = '0.0.0.0'

export interface ServeOptions {
  campaign: string
  port: number
  webDist: string
}

const NOT_PORTED: Record<string, string> = {
  campaigns: '#158',
  script: '#153',
  model: '#162',
  effort: '#162',
  'test-importers': '#160',
}

/**
 * The options of `serve` from `argv`, the arguments after `serve`. `repo` is the checkout whose `web/dist` is the
 * default web build. `--seed` and `--rules` are read and not used, since no dice and no rules library are ported.
 */
export function serveOptions(argv: string[], repo: string): ServeOptions {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      port: { type: 'string' },
      seed: { type: 'string' },
      'web-dist': { type: 'string' },
      referee: { type: 'string', default: 'sdk' },
      rules: { type: 'string' },
      campaigns: { type: 'string' },
      script: { type: 'string' },
      model: { type: 'string' },
      effort: { type: 'string' },
      'test-importers': { type: 'boolean' },
    },
  })
  for (const [flag, ticket] of Object.entries(NOT_PORTED)) {
    if (values[flag as keyof typeof values] !== undefined) throw new HarnessError(`--${flag} is not ported yet (${ticket})`)
  }
  if (values.referee !== 'none') throw new HarnessError(`--referee ${values.referee} is not ported yet: use --referee none (#153)`)
  const [campaign, ...extra] = positionals
  if (campaign === undefined) throw new HarnessError('give the campaign folder: the campaigns folder is not ported yet (#158)')
  if (extra.length > 0) throw new HarnessError(`unrecognized arguments: ${extra.join(' ')}`)
  for (const flag of ['port', 'seed'] as const) {
    const text = values[flag]
    if (text !== undefined && !/^[-+]?\d+$/.test(text.trim())) throw new HarnessError(`--${flag}: invalid int value: '${text}'`)
  }
  return {
    campaign: resolve(campaign),
    port: values.port === undefined ? DEFAULT_PORT : Number(values.port),
    webDist: resolve(values['web-dist'] ?? join(repo, 'web', 'dist')),
  }
}
