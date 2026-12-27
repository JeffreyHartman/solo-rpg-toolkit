const LENGTHS: [string, number][] = [['day', 86400], ['hour', 3600], ['minute', 60], ['second', 1]]

/**
 * `duration` writes a number of seconds for the screen in days, hours, minutes and seconds, such as `4 hours` or
 * `1 day 12 hours`. It needs no time units, so the web app writes a link time with it. `describeSeconds` of the server
 * counts in the time units of the ruleset instead, such as "18 dungeon turns", for the time that a rule counts.
 */
export function duration(seconds: number): string {
  const parts: string[] = []
  let left = seconds
  for (const [name, length] of LENGTHS) {
    const count = Math.floor(left / length)
    if (count) parts.push(`${count} ${name}${count === 1 ? '' : 's'}`)
    left %= length
  }
  return parts.join(' ')
}
