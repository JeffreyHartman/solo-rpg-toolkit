/**
 * `solo-harness serve DIR` for the slice: the entry point, so it reads the arguments, picks the web build folder,
 * and turns a harness error into exit code 1. `demo` stays in the Python harness; `bin/solo-harness` sends it there.
 */
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { openCampaign } from './engine.ts'
import { HarnessError } from './errors.ts'
import { createApp } from './server.ts'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

function serve(argv: string[]): void {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      referee: { type: 'string', default: 'none' },
      seed: { type: 'string' },
      rules: { type: 'string' },
      port: { type: 'string', default: '8765' },
      'web-dist': { type: 'string' },
    },
  })
  if (values.referee !== 'none') throw new HarnessError(`the TypeScript slice runs with --referee none, not '${values.referee}'`)
  const [campaign] = positionals
  if (campaign === undefined) throw new HarnessError('give the campaign folder: solo-harness serve DIR')
  const webDist = resolve(values['web-dist'] ?? join(REPO, 'web', 'dist'))
  const { server, stop } = createApp(openCampaign(resolve(campaign)), existsSync(webDist) ? webDist : null)
  const port = Number(values.port)
  server.listen(port, '0.0.0.0', () => console.log(`serving ${campaign} on http://0.0.0.0:${port}/`))
  process.on('SIGTERM', () => stop(() => process.exit(0)))
}

function main(argv: string[]): void {
  const [command, ...rest] = argv
  try {
    if (command !== 'serve') throw new HarnessError(`the TypeScript slice runs only 'serve', not '${command}'`)
    serve(rest)
  } catch (error) {
    if (!(error instanceof HarnessError)) throw error
    console.error(`solo-harness: ${error.message}`)
    process.exit(1)
  }
}

main(process.argv.slice(2))
