/** `kilo` writes a token count for the screen: in thousands with one decimal, such as `61.2k`, or whole below 1,000. */
export function kilo(tokens: number): string {
  return tokens >= 1000 ? `${(tokens / 1000).toFixed(1)}k` : String(tokens)
}
