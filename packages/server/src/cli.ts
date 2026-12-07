/**
 * The entry point of `solo-harness` on the TypeScript server: it gives `main` the machine, and ends the process with
 * its exit code. `bin/solo-harness` sends `demo` and the help to the Python harness.
 */
import { createSocket } from 'node:dgram'
import { homedir } from 'node:os'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { main } from './main.ts'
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

/** Ask `question` on the terminal, as Python's `input` does. Resolves to null at the end of the input. */
function prompt(question: string): Promise<string | null> {
  return new Promise((resolve) => {
    const terminal = createInterface({ input: process.stdin, output: process.stdout })
    let answered = false
    terminal.on('close', () => {
      if (!answered) resolve(null)
    })
    terminal.question(question, (answer) => {
      answered = true
      terminal.close()
      resolve(answer)
    })
  })
}

/** Listen until SIGTERM or SIGINT, then drop every connection, as uvicorn does. */
async function run(app: App, host: string, port: number): Promise<void> {
  await app.listen(port, host)
  await new Promise<void>((resolve) => {
    process.once('SIGTERM', resolve)
    process.once('SIGINT', resolve)
  })
  await app.stop()
}

process.exitCode = await main(process.argv.slice(2), {
  repo: fileURLToPath(new URL('../../..', import.meta.url)),
  run,
  lanIp,
  stdout: (line) => console.log(line),
  stderr: (line) => console.error(line),
  env: process.env,
  home: homedir(),
  cwd: process.cwd(),
  ...(process.stdin.isTTY ? { prompt } : {}),
})
