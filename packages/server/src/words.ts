/** `withArticle` puts "a" or "an" before the words of a name. */
export function withArticle(words: string): string {
  return `${/^[aeiou]/i.test(words) ? 'an' : 'a'} ${words}`
}
