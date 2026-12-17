/** A markdown table of `count` columns, `Column 1` to `Column <count>`, with one row of cells `cell 1` to `cell <count>`. */
export function wideTable(count: number): string {
  const columns = Array.from({ length: count }, (_, i) => i + 1)
  return [`| ${columns.map((n) => `Column ${n}`).join(' | ')} |`, `|${' --- |'.repeat(count)}`, `| ${columns.map((n) => `cell ${n}`).join(' | ')} |`].join('\n')
}
