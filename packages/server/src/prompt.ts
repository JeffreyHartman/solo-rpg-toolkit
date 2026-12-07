/** The terminal question of `solo-harness serve`, as Python's `input` asks it. */
import { createInterface } from 'node:readline'
import type { Readable, Writable } from 'node:stream'

/**
 * A prompt that writes each question to `output` and reads one line of `input`. It resolves to the line, to null at the
 * end of the input (Python's `EOFError`), and rejects with the error of a failed `input`.
 */
export function terminalPrompt(input: Readable, output: Writable): (question: string) => Promise<string | null> {
  return (question) =>
    new Promise((resolve, reject) => {
      const terminal = createInterface({ input, output })
      let answered = false
      terminal.on('error', (error) => {
        answered = true
        terminal.close()
        reject(error)
      })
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
