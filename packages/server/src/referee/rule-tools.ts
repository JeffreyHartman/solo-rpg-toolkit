/**
 * The `read_rule` engine tool (ADR 0008), ported from `referee/tools.py`. `ENGINE_TOOLS` in `tools.ts` lists it after
 * `out_of_character_note`, as Python does.
 */
import type { Engine } from '../engine.ts'
import { pyGet, pyOr, pyStr, pyStrip } from '../python.ts'
import type { EngineTool } from './tools.ts'

function ruleLabel(engine: Engine, args: Record<string, unknown>): string {
  const key = pyStr(pyOr(args.key, ''))
  const cite = pyGet(engine.ruleCitations(), key)
  return pyStrip(`Reading the rule ${cite === undefined ? key : cite.section}`)
}

export const READ_RULE: EngineTool = {
  name: 'read_rule',
  description:
    "Read one rule of the rule index by key: the section of the player's local copy of the book, the same " +
    "text that the player's rules panel shows, or the toolkit's own text for a procedure with no page. " +
    'With no local text, `text` is null and `message` says so; rule from the book, section and pages then.',
  inputSchema: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'] },
  label: ruleLabel,
  run: (engine, args) => ({ output: engine.rulePage(pyStr(pyOr(args.key, ''))), events: [] }),
}
