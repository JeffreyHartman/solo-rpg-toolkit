/**
 * The rule index (ADR 0008) and the citation of each mechanics card, ported from `rules.py`.
 *
 * A plugin registers its rules by key. Each rule is
 *
 * - `book`, `section`: names only, never book text.
 * - `pages`: the pages in the book, for example "26" or "12-13"; null for a procedure the toolkit builds.
 * - `file`, `heading`: where its text lives in the local rules library, or in the plugin's bundled rule text; required
 *   when `pages` is set.
 * - `about`: the toolkit's own text for a rule with no pages, which it requires.
 * - `uses`: optional keys of the book rules that a toolkit procedure uses.
 * - `parent`: optional heading of the section that holds `heading`, which picks one of the headings that a book repeats.
 * - `also_in`: optional other books that hold the rule, each `{book, file, heading?}`, read in order when `file` lacks
 *   it. `heading` defaults to the rule's own.
 *
 * A card cites a rule by key: its own `rule`, else the rule that its `procedure` registered. The engine replaces
 * the key with `cite: {rule, book, section, pages}`. The rules library that `file` names is #159.
 */
import { PluginError } from './errors.ts'
import { byCodePoint, pyDict, pyGet, pyRepr, pyStr, pyStrip, truthy, type PyDict, type PyValue } from './python.ts'

/** A rule spec as a plugin writes it. */
export type RuleSpecData = Record<string, PyValue>

export const TOOLKIT_BOOK = 'Solo RPG Toolkit'

/** The rules of the cards that the engine itself makes. The engine adds them to every registry. */
export const TOOLKIT_RULES: PyDict<RuleSpecData> = pyDict([
  ['toolkit.edit', pyDict([
    ['book', TOOLKIT_BOOK], ['section', 'Referee edit'], ['pages', null],
    ['about', 'The Referee changes the state with no roll and gives a reason. The engine applies the change.'],
  ])],
  ['toolkit.set_field', pyDict([
    ['book', TOOLKIT_BOOK], ['section', 'Player edit'], ['pages', null],
    ['about', 'The player corrects a field on the character sheet. The card keeps the old and the new value.'],
  ])],
  ['toolkit.place_party', pyDict([
    ['book', TOOLKIT_BOOK], ['section', 'Place the party'], ['pages', null],
    ['about', 'The Referee puts the party in an area of a map. That map becomes the active map.'],
  ])],
  ['toolkit.resolve_check', pyDict([
    ['book', TOOLKIT_BOOK], ['section', 'The Referee resolves a check'], ['pages', null],
    ['about', 'No plugin rolls a check that a module asked for, so the Referee resolves it as a success or a failure and gives a reason.'],
  ])],
])

const KEYS = ['book', 'section', 'pages', 'file', 'heading', 'about', 'uses', 'parent', 'also_in']

/** Another book that holds a rule, with the file and the heading of its text there. */
export interface OtherBook {
  readonly book: string
  readonly file: string
  readonly heading: string
}

/** One rule of the index. */
export class Rule {
  readonly key: string
  readonly book: string
  readonly section: string
  readonly pages: string | null
  readonly file: string | null
  readonly heading: string | null
  readonly about: string | null
  readonly uses: string[]
  /** The plugin that registered it, whose folder in the rules library holds `file`. Null for a toolkit rule. */
  readonly plugin: string | null
  /** The folder of the plugin's bundled rule text (ADR 0020), which holds `file` in place of the rules library. */
  readonly textDir: string | null
  readonly parent: string | null
  readonly alsoIn: readonly OtherBook[]

  constructor(
    key: string,
    book: string,
    section: string,
    pages: string | null,
    file: string | null = null,
    heading: string | null = null,
    about: string | null = null,
    uses: string[] = [],
    plugin: string | null = null,
    textDir: string | null = null,
    parent: string | null = null,
    alsoIn: readonly OtherBook[] = [],
  ) {
    this.key = key
    this.book = book
    this.section = section
    this.pages = pages
    this.file = file
    this.heading = heading
    this.about = about
    this.uses = uses
    this.plugin = plugin
    this.textDir = textDir
    this.parent = parent
    this.alsoIn = alsoIn
  }

  /** The citation a card carries. */
  cite(): PyDict<PyValue> {
    return pyDict([['rule', this.key], ['book', this.book], ['section', this.section], ['pages', this.pages]])
  }
}

/**
 * Check rule specs, `key -> spec`, and return them as rules. `textDir` is the folder of the bundled rule text that holds
 * each `file`, or null when the text is in the rules library. Throws `PluginError` for a bad spec.
 */
export function parseRules(specs: PyDict<RuleSpecData>, textDir: string | null = null): PyDict<Rule> {
  const rules = pyDict<Rule>()
  for (const [key, spec] of Object.entries(specs)) {
    const extra = Object.keys(spec).filter((k) => !KEYS.includes(k))
    if (extra.length) {
      throw new PluginError(`rule '${key}': unknown keys ${pyRepr(extra.slice().sort(byCodePoint))}; a rule index holds names and pages only`)
    }
    for (const name of ['book', 'section'] as const) {
      if (!text(spec[name])) throw new PluginError(`rule '${key}' needs a ${name}`)
    }
    const pages = spec.pages
    if (pages === null || pages === undefined) {
      if (!text(spec.about)) throw new PluginError(`rule '${key}' has no pages, so it needs an about text`)
    } else if (!text(pages)) {
      throw new PluginError(`rule '${key}': pages must be a string such as "12-13", got ${pyRepr(pages)}`)
    } else if (!(text(spec.file) && text(spec.heading))) {
      throw new PluginError(`rule '${key}' has pages, so it needs the file and the heading of its text`)
    }
    const parent = spec.parent ?? null
    if (parent !== null && !text(parent)) throw new PluginError(`rule '${key}': parent must be a heading, got ${pyRepr(parent)}`)
    const pages_ = spec.pages
    const heading = (spec.heading ?? null) as string | null
    rules[key] = new Rule(
      key, spec.book as string, spec.section as string, text(pages_) ? pages_ : null,
      (spec.file ?? null) as string | null, heading, (spec.about ?? null) as string | null,
      truthy(spec.uses) ? (spec.uses as PyValue[]).map((u) => pyStr(u)) : [],
      null, textDir, parent, otherBooks(key, spec.also_in ?? null, heading),
    )
  }
  return rules
}

/** Give each mechanics card in `events` its citation in place. Throws `PluginError` for a card that cannot cite. */
export function citeCards(rules: PyDict<Rule>, cardRules: PyDict<string>, events: Record<string, PyValue>[]): void {
  for (const card of events) {
    if (card.type !== 'mechanics') continue
    const name = card.procedure
    if (Object.hasOwn(card, 'source')) {
      throw new PluginError(`the card of '${pyStr(name)}' carries a free source string; cite a rule key`)
    }
    let given: PyValue = null
    if (Object.hasOwn(card, 'rule')) {
      given = card.rule!
      delete card.rule
    }
    const key = truthy(given) ? given : pyGet(cardRules, typeof name === 'string' && name !== '' ? name : '')
    if (key === null || key === undefined) {
      throw new PluginError(`the card of '${pyStr(name)}' cites no rule, and '${pyStr(name)}' registers none`)
    }
    const rule = pyGet(rules, key)
    if (rule === undefined) {
      throw new PluginError(`the card of '${pyStr(name)}' cites rule '${pyStr(key)}', which no rule index holds`)
    }
    card.cite = rule.cite()
  }
}

function otherBooks(key: string, value: PyValue, heading: string | null): OtherBook[] {
  if (value === null) return []
  if (!Array.isArray(value) || heading === null) {
    throw new PluginError(`rule '${key}': also_in must be a list of {book, file, heading?} for a rule with a heading`)
  }
  return value.map((entry) => {
    const other: Record<string, PyValue> = entry !== null && typeof entry === 'object' && !Array.isArray(entry) ? entry : {}
    const name = other.heading ?? heading
    if (!text(other.book) || !text(other.file) || !text(name)) {
      throw new PluginError(`rule '${key}': each also_in entry needs a book and a file, got ${pyRepr(entry)}`)
    }
    return { book: other.book, file: other.file, heading: name }
  })
}

function text(value: PyValue): value is string {
  return typeof value === 'string' && truthy(pyStrip(value))
}
