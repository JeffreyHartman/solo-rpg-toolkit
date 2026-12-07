/** The entry point of `solo-ose-import`: it gives `main` the machine, and ends the process with its exit code. */
import { homedir } from 'node:os'
import { main } from './ose-import/cli.ts'

process.exitCode = await main(process.argv.slice(2), {
  env: process.env,
  home: homedir(),
  ...(process.stdout.isTTY ? { columns: process.stdout.columns } : {}),
  stdout: (line) => console.log(line),
  stderr: (line) => console.error(line),
})
