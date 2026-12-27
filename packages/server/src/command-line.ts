/** Reads the command line of each program of `bin/`, with its help and its usage errors. */
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util'

/** Ends a program before it runs, with the text that it prints: the help with code 0, or a usage error with code 2. */
export class CommandLineExit extends Error {
  override name = 'CommandLineExit'
  readonly code: 0 | 2

  constructor(code: 0 | 2, text: string) {
    super(text)
    this.code = code
  }

  /** Print the help on `stdout` or the error on `stderr`, and return the exit code. */
  print(output: { stdout: (line: string) => void; stderr: (line: string) => void }): number {
    if (this.code === 0) output.stdout(this.message)
    else output.stderr(this.message)
    return this.code
  }
}

/** The exit of a wrong command line: the usage, which is the first paragraph of `help`, and `message`. */
export function usageError(help: string, message: string): CommandLineExit {
  return new CommandLineExit(2, `${help.split('\n\n', 1)[0]}\nerror: ${message}`)
}

/**
 * The options and the positional arguments of `argv`.
 *
 * @throws CommandLineExit with `help` for `-h` and `--help`, and with a usage error for a line that `options` do not allow.
 */
export function readCommandLine<T extends ParseArgsOptionsConfig>(argv: readonly string[], options: T, help: string) {
  const args = [...argv]
  let parsed
  try {
    parsed = parseArgs({ args, options: { ...options, help: { type: 'boolean', short: 'h' } }, allowPositionals: true })
  } catch (error) {
    throw usageError(help, (error as Error).message)
  }
  if ((parsed.values as { help?: boolean }).help) throw new CommandLineExit(0, help)
  return parsed
}
