/** `withArticle` puts "a" or "an" before the words of a name. */
export function withArticle(words: string): string {
  return `${/^[aeiou]/i.test(words) ? 'an' : 'a'} ${words}`
}

/** `plural` is the plural of the name `words`, for example "bog witches". A name that ends in "s" stays as it is. */
export function plural(words: string): string {
  if (words.endsWith('s')) return words
  if (/(?:ch|sh|x)$/.test(words)) return `${words}es`
  if (/[^aeiou]y$/.test(words)) return `${words.slice(0, -1)}ies`
  if (/[lr]f$/.test(words)) return `${words.slice(0, -1)}ves`
  return /(?<!hu)man$/.test(words) ? `${words.slice(0, -2)}en` : `${words}s`
}

/** The words that `word` can be the plural of by its ending. None of them needs to be a real word. */
export function singulars(word: string): string[] {
  const endings = [['s', ''], ['es', ''], ['ies', 'y'], ['ves', 'f']] as const
  return endings.filter(([many]) => word.endsWith(many)).map(([many, one]) => word.slice(0, -many.length) + one)
}
