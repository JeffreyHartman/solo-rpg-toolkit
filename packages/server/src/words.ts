/** `withArticle` puts "a" or "an" before the words of a name. */
export function withArticle(words: string): string {
  return `${/^[aeiou]/i.test(words) ? 'an' : 'a'} ${words}`
}

/** `plural` gives the plural of a name, for example "torches" for "torch" and "staves" for "staff". */
export function plural(name: string): string {
  if (/aff$/i.test(name)) return name.replace(/ff$/i, 'ves')
  return `${name}${/(s|x|ch|sh)$/i.test(name) ? 'es' : 's'}`
}
