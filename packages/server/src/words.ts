/** `withArticle` puts "a" or "an" before the words of a name. */
export function withArticle(words: string): string {
  return `${/^[aeiou]/i.test(words) ? 'an' : 'a'} ${words}`
}

const PLURAL_ENDINGS: readonly [ending: RegExp, plural: string][] = [
  [/(?<= tools)$/i, ''], [/(?<=a)ff$/i, 'ves'], [/(?<=[lr])f$/i, 'ves'], [/(?<=[^aeiou])y$/i, 'ies'], [/(?<=(?<!hu)m)an$/i, 'en'], [/(?<=s|x|ch|sh)$/i, 'es'], [/$/, 's'],
]

/** `plural` gives the plural of a name, for example "torches" for "torch" and "staves" for "staff". */
export function plural(name: string): string {
  const [ending, many] = PLURAL_ENDINGS.find(([known]) => known.test(name))!
  return name.replace(ending, many)
}

/** The words that `word` can be the plural of by its ending. None of them needs to be a real word. */
export function singulars(word: string): string[] {
  const endings = [['s', ''], ['es', ''], ['ies', 'y'], ['ves', 'f']] as const
  return endings.filter(([many]) => word.endsWith(many)).map(([many, one]) => word.slice(0, -many.length) + one)
}
