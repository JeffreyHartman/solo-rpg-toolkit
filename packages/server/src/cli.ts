/**
 * The entry point of `solo-harness serve` on the TypeScript server. `bin/solo-harness` sends every other subcommand to
 * the Python harness. A harness error exits with code 1, as in `cli.py`.
 */
import { createSocket } from 'node:dgram'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { openCampaign } from './engine.ts'
import { HarnessError } from './errors.ts'
import { createApp } from './server.ts'
import { BIND_HOST, serveOptions } from './serve.ts'

const REPO = fileURLToPath(new URL('../../..', import.meta.url))

/** The address of the interface that routes off this machine. A UDP connect sends no packet. */
function lanIp(): Promise<string> {
  return new Promise((resolve) => {
    const probe = createSocket('udp4')
    const done = (ip: string) => {
      probe.close()
      resolve(ip)
    }
    probe.once('error', () => done('127.0.0.1'))
    probe.connect(1, '10.255.255.255', () => done(probe.address().address))
  })
}

async function serve(argv: string[]): Promise<void> {
  const options = serveOptions(argv, REPO)
  const app = createApp(openCampaign(options.campaign), existsSync(join(options.webDist, 'index.html')) ? options.webDist : null)
  console.log(`Harness for ${options.campaign}: http://${await lanIp()}:${options.port}/`)
  await app.listen(options.port, BIND_HOST)
  process.once('SIGTERM', () => void app.stop().then(() => process.exit(0)))
  process.once('SIGINT', () => void app.stop().then(() => process.exit(0)))
}

async function main(argv: string[]): Promise<void> {
  const [command, ...rest] = argv
  try {
    if (command !== 'serve') throw new HarnessError(`the TypeScript server runs only serve, not ${String(command)}`)
    await serve(rest)
  } catch (error) {
    if (!(error instanceof HarnessError) && !(error instanceof TypeError && 'code' in error)) throw error
    console.error(`solo-harness: ${error.message}`)
    process.exit(error instanceof HarnessError ? 1 : 2)
  }
}

await main(process.argv.slice(2))
