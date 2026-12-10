/**
 * The entry point of `solo-harness` on the TypeScript server: it gives `main` the machine, and ends the process with
 * its exit code.
 */
import { createSocket } from 'node:dgram'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { main } from './main.ts'
import { terminalPrompt } from './prompt.ts'
import type { App } from './server.ts'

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

/**
 * Listen until SIGTERM or SIGINT, drop every connection, then end the process by the same signal, as uvicorn does. A
 * pending timer, such as a scripted pause, does not keep the process alive.
 */
async function run(app: App, host: string, port: number, listening: (port: number) => void): Promise<void> {
  listening(await app.listen(port, host))
  const signal = await new Promise<NodeJS.Signals>((resolve) => {
    process.once('SIGTERM', () => resolve('SIGTERM'))
    process.once('SIGINT', () => resolve('SIGINT'))
  })
  await app.stop()
  process.kill(process.pid, signal)
}

process.exitCode = await main(process.argv.slice(2), {
  repo: fileURLToPath(new URL('../../..', import.meta.url)),
  run,
  lanIp,
  stdout: (line) => console.log(line),
  stderr: (line) => console.error(line),
  ...(process.stdout.isTTY ? { columns: process.stdout.columns } : {}),
  env: process.env,
  home: homedir(),
  cwd: process.cwd(),
  ...(process.stdin.isTTY ? { prompt: terminalPrompt(process.stdin, process.stdout) } : {}),
})
