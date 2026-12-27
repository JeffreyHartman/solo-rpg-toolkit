/**
 * The OSE bestiary: which monsters a text means, with their stat block and their count.
 *
 * The stat blocks come from the monster files of the player's rules library, else from the few of
 * `<dataDir>/bestiary.json`. A monster in neither has the generic block. `docs/dev/rules-library.md` describes the form
 * of a monster file.
 */
import { existsSync, statSync } from 'node:fs'

import { parseDice, rollDice, type DiceRoll } from '../../../packages/server/src/dice.ts'
import { loads, pyDict, pyPath, pyReadTextStrict, type PyDict } from '../../../packages/server/src/python.ts'
import type { DiceSource } from '../../../packages/server/src/rng.ts'
import { readRules } from '../../../packages/server/src/rulebook.ts'
import { singulars } from '../../../packages/server/src/words.ts'

export interface Attack {
  /** How many times the monster makes it in one turn. */
  count: number
  /** Null for the one attack of a monster that is not in the player's books. */
  name: string | null
  /** Its dice or its number, or null for an attack that the Referee rules on. */
  damage: string | null
}

export interface StatBlock {
  /** The dice of its hit points, for example "3d8+1", or the number of a monster with no hit dice. */
  hitPoints: string
  ac: number
  thac0: number
  /** The routine of its turn, in the order of the book. */
  attacks: Attack[]
  /** The dice or the number of a group with no count. The committed monsters have none. */
  appearing: string | null
  /** The XP that it is worth, or null when no book gives it. */
  xp: number | null
}

interface Monster {
  name: string
  stats: StatBlock
}

/** The monsters that a text means. */
export interface MonsterGroup extends Monster {
  /** True when the monster has no stat block of its own. */
  generic: boolean
  /** The name in the text when the stat block is that of a shorter name in it, such as "young dragon" for the dragon, else null. */
  longerName: string | null
  count: number
  /** True when `count` is a roll of the number appearing. */
  rolled: boolean
}

/** The books of the rules library that hold monsters. When two hold the same monster, the first one wins. */
const MONSTER_FILES = ['monsters.md', 'advanced-monsters.md', 'rules-tome.md']
const GENERIC: StatBlock = { hitPoints: '1d8', ac: 9, thac0: 19, attacks: oneAttack('1d6'), appearing: null, xp: null }
const NUMBER_WORDS = new Map([
  ['a', 1], ['an', 1], ['one', 1], ['two', 2], ['three', 3], ['four', 4], ['five', 5], ['six', 6], ['seven', 7], ['eight', 8], ['nine', 9], ['ten', 10],
])

export class Bestiary {
  private readonly dataDir: string
  private readonly rulesDir: string
  private readAt: string | null = null
  private monsters = new Map<string, Monster>()

  /** `dataDir` holds `bestiary.json` and `monster-aliases.json`, and `rulesDir` is the rules library. */
  constructor(dataDir: string, rulesDir: string) {
    this.dataDir = dataDir
    this.rulesDir = rulesDir
  }

  /**
   * The monsters that `text` names, for example "3 goblins". With no number, a singular name is one monster, and a
   * plural name rolls the number appearing. When `ref` names a monster, it picks the stat block, and `text` gives the count.
   */
  group(text: string, dice: DiceSource, ref = text): MonsterGroup {
    const words = wordsOf(text)
    const number = countOf(words[0])
    const named = this.find(words)
    const picked = this.find(wordsOf(ref)) ?? named
    const { name, stats } = picked ?? { name: withoutCount(words).join(' ') || 'monster', stats: GENERIC }
    const rolled = number === null && named?.plural === true && stats.appearing !== null
    const count = rolled ? Math.max(1, rollAmount(stats.appearing!, dice).total) : number ?? 1
    return { name, stats, generic: stats === GENERIC, longerName: picked?.longerName ?? null, count, rolled }
  }

  /** The monster with the longest name among `words`, whether the name is in the plural, and its `longerName`. */
  private find(words: string[]): (Monster & Pick<MonsterGroup, 'longerName'> & { plural: boolean }) | null {
    const monsters = this.current()
    const whole = withoutCount(words)
    let longest = 0
    let found: ReturnType<Bestiary['find']> = null
    for (let start = 0; start < words.length; start++) {
      for (let end = start + 1; end <= words.length; end++) {
        const run = words.slice(start, end).join('').replaceAll(/['’]/g, '')
        const name = [run, ...singulars(run)].find((form) => monsters.has(form))
        if (name === undefined || name.length <= longest) continue
        longest = name.length
        found = {
          ...monsters.get(name)!, plural: name !== run || run.endsWith('men'), longerName: end - start < whole.length ? whole.join(' ') : null,
        }
      }
    }
    return found
  }

  /** The monsters by the key of each of their names, read again when a file of the rules library changed. */
  private current(): Map<string, Monster> {
    const readAt = MONSTER_FILES.map((file) => statSync(pyPath(this.rulesDir, 'ose', file), { throwIfNoEntry: false })?.mtimeMs).join()
    if (readAt !== this.readAt) {
      this.monsters = this.read()
      this.readAt = readAt
    }
    return this.monsters
  }

  private read(): Map<string, Monster> {
    const monsters = new Map<string, Monster>()
    const add = (names: string[], monster: Monster) => {
      for (const key of names.map(keyOf)) if (!monsters.has(key)) monsters.set(key, monster)
    }
    for (const [heading, stats] of readLibrary(this.rulesDir).monsters) {
      const name = heading.replace(/^([^,(]+)(?:, | \()([^)]+)\)?$/, '$2 $1')
      add([heading, name], { name: name.toLowerCase(), stats })
    }
    const committed = this.load<{ hd: number; ac: number; thac0: number; damage: string }>('bestiary.json')
    for (const [name, { hd, damage, ...stats }] of Object.entries(committed)) {
      add([name], { name, stats: { ...stats, hitPoints: `${hd}d8`, attacks: oneAttack(damage), appearing: null, xp: null } })
    }
    for (const [alias, heading] of Object.entries(this.load<string>('monster-aliases.json'))) {
      const monster = monsters.get(keyOf(heading))
      if (monster !== undefined) add([alias], monster)
    }
    return monsters
  }

  private load<T>(file: string): PyDict<T> {
    const path = pyPath(this.dataDir, file)
    return existsSync(path) ? (loads(pyReadTextStrict(path)) as unknown as PyDict<T>) : pyDict()
  }
}

/** One line on the rules library `rulesDir`: how many stat blocks its monster files give, and the headings of those that cannot be read. */
export function libraryReport(rulesDir: string): string {
  const { monsters, unread } = readLibrary(rulesDir)
  return `OSE bestiary: ${monsters.size} monster stat block${monsters.size === 1 ? '' : 's'} read from the rules library.${unread.length ? ` Not read: ${unread.join(', ')}.` : ''}`
}

/** The stat blocks of the monster files by heading, and the headings of those that cannot be read in any of the files. */
function readLibrary(rulesDir: string): { monsters: Map<string, StatBlock>; unread: string[] } {
  const monsters = new Map<string, StatBlock>()
  const unread = new Set<string>()
  for (const file of MONSTER_FILES) {
    const [, ...parts] = (readRules(pyPath(rulesDir, 'ose'), file) ?? '').split(/^(#+) +(.+)$/m)
    for (let i = 0; i < parts.length; i += 3) {
      const [level, heading, body] = parts.slice(i, i + 3) as [string, string, string]
      const values = labelledValues(body)
      if (!/^##?#$/.test(level) || !['AC', 'HD', 'THAC0'].every((label) => values.has(label))) continue
      const stats = statBlock(values)
      if (stats === null) unread.add(heading)
      else if (!monsters.has(heading)) monsters.set(heading, stats)
    }
  }
  return { monsters, unread: [...unread].filter((heading) => !monsters.has(heading)) }
}

/** The text after each label that the bestiary reads. A label that comes again is part of the text, as in "By **HD** (17 to 15)". */
function labelledValues(body: string): Map<string, string> {
  const [, ...parts] = body.replaceAll(/[–−]/g, '-').split(/\*\*(AC|HD|Att|THAC0|XP|NA)\*\*/)
  const values = new Map<string, string>()
  let current = ''
  for (let i = 0; i < parts.length; i += 2) {
    const [label, text] = parts.slice(i, i + 2) as [string, string]
    if (values.has(label)) values.set(current, `${values.get(current)!}${label}${text}`)
    else values.set((current = label), text.trimStart())
  }
  return values
}

/**
 * The stat block of `values`, or null when one of them starts with no number. A monster of several sizes, with values
 * such as "8/12/16" or "3 to 7", gets the first of each, which belong to its smallest size.
 */
function statBlock(values: Map<string, string>): StatBlock | null {
  const read = (label: string, form: RegExp) => form.exec(values.get(label) ?? '')
  const ac = read('AC', /^-?\d+/)
  const hd = read('HD', /^(?:(\d+)hp|½|(\d+)([+-]\d+)?)/)
  const thac0 = read('THAC0', /^(?:By\s+HD\s+\()?(\d+)/)
  const appearing = read('NA', /^\d+(?:d\d+(?:[+-]\d+)?)?/)
  if (ac === null || hd === null || thac0 === null || appearing === null) return null
  const xp = read('XP', /^\d+(?:,\d{3})*/)
  const [, fixed, dice, modifier = ''] = hd
  return {
    hitPoints: fixed ?? (dice === undefined ? '1d4' : `${dice}d8${modifier}`), ac: Number(ac[0]), thac0: Number(thac0[1]),
    attacks: routine((values.get('Att') ?? '').split('**')[0]!), appearing: appearing[0],
    xp: xp === null ? null : Number(xp[0].replaceAll(',', '')),
  }
}

/** The commas between the attacks of a routine, outside round and square brackets. */
const BETWEEN_ATTACKS = /,(?![^(]*\)|[^[]*\])/
/** The "or" before another choice for an attack: after a bracket, or before a count or a square bracket. */
const BEFORE_CHOICE = /(?<=[)\]]|\D(?= or [\d[])) or (?![^(]*\)|[^[]*\])/
/** One attack, as "2 × claw (1d4)": its count, its name and the text in its brackets. */
const ATTACK = /^(?:[^×(]*: )?(?:(\d+)[^×(]*× ?)?([^(]*?)(?: or [^(]*)?\s*(?:\((.*)\))?$/s

/**
 * The first routine of an attacks value such as "[2 × claw (1d4), 1 × bite (1d8)] or 1 × breath (fire)". Without square
 * brackets, an "or" offers a choice for one attack of the list. An "or" with no count after it and no bracket before it,
 * as in "1 × touch or club (1d6)", joins two names of one attack.
 */
function routine(text: string): Attack[] {
  return text.split(BETWEEN_ATTACKS).flatMap((choice) => {
    const first = choice.split(BEFORE_CHOICE)[0]!.trim()
    if (first.startsWith('[')) return routine(first.slice(1, -1))
    const [, count = '1', name, damage = ''] = ATTACK.exec(first) ?? []
    return !name || name === 'None' ? [] : [{ count: Number(count), name, damage: damageOf(damage) }]
  })
}

/** The dice or the number that the brackets of an attack start with, or null. */
function damageOf(text: string): string | null {
  // The first lookahead keeps the second dice of "1d10 + 1d6 heat" out of the modifier.
  return /^(?:\d+d\d+(?: ?[+-] ?\d+(?![\dd]))?|\d+(?=hp|$| or ))/.exec(text)?.[0].replaceAll(' ', '') ?? null
}

function oneAttack(damage: string): Attack[] {
  return [{ count: 1, name: null, damage }]
}

/** Roll the dice of `text`, or take the number that it is with no roll. */
export function rollAmount(text: string, dice: DiceSource): DiceRoll {
  return text.includes('d') ? rollDice(parseDice(text), dice) : { dice: '', rolls: [], modifier: 0, total: Number(text) }
}

function wordsOf(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}'’]+/gu) ?? []
}

/** The words of a name with nothing between them, so that spaces and hyphens do not count. */
function keyOf(name: string): string {
  return wordsOf(name).join('').replaceAll(/['’]/g, '')
}

/** `words` without the count that they can start with. */
function withoutCount(words: string[]): string[] {
  return countOf(words[0]) === null ? words : words.slice(1)
}

/** The count that a leading `word` gives, or null. */
function countOf(word = ''): number | null {
  return /^\d+$/.test(word) ? Number(word) : NUMBER_WORDS.get(word) ?? null
}
