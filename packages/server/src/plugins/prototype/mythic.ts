/**
 * PROTOTYPE (#131), never merge. A Mythic GME 2e module with the procedures of the #121 feature list, so that the
 * module panel has real data to draw. It keeps `state.mythic`: the chaos factor, the count of played scenes, the
 * scene now, and the threads and characters lists.
 *
 * Not done here: the judgment call of End scene, the Referee tools, the bundled rule text and the 25-line limit.
 */
import { readdirSync } from 'node:fs'
import { IllegalActionError } from '../../errors.ts'
import type { FieldSpecData } from '../../fields.ts'
import { loads, pyDict, pyPath, pyReadTextStrict, pyStr, pyStrip, type PyDict, type PyValue } from '../../python.ts'
import { AUTO, type CommandContext, type Plugin, type Registry } from '../../registry.ts'
import type { RuleSpecData } from '../../rules.ts'
import type { CampaignSettings } from '../../settings.ts'
import { wake, type Event, type State } from '../../state.ts'
import { rollTable } from '../../tables.ts'

const ODDS: [label: string, chartKey: string, checkModifier: number][] = [
  ['Impossible', 'impossible', -5],
  ['Nearly impossible', 'nearly_impossible', -4],
  ['Very unlikely', 'very_unlikely', -2],
  ['Unlikely', 'unlikely', -1],
  ['50/50', '50_50', 0],
  ['Likely', 'likely', 1],
  ['Very likely', 'very_likely', 2],
  ['Nearly certain', 'nearly_certain', 4],
  ['Certain', 'certain', 5],
]
/** The modifier of the 2d10 fate check for each chaos factor, 1 to 9. */
const CHAOS_MODIFIER = [-5, -4, -2, -1, 0, 1, 2, 4, 5]

const FATE_OUTCOMES = [
  { id: 'exceptional_yes', label: 'Exceptional yes', tone: 'mixed' },
  { id: 'yes', label: 'Yes', tone: 'mixed' },
  { id: 'no', label: 'No', tone: 'mixed' },
  { id: 'exceptional_no', label: 'Exceptional no', tone: 'mixed' },
]
const LABEL: Record<string, string> = pyDict(FATE_OUTCOMES.map((o) => [o.id, o.label]))

/** The event focus results that name an entry of a list. */
const FOCUS_LIST: Record<string, 'threads' | 'characters'> = {
  'NPC Action': 'characters', 'NPC Negative': 'characters', 'NPC Positive': 'characters',
  'Move Toward A Thread': 'threads', 'Move Away From A Thread': 'threads', 'Close A Thread': 'threads',
}
const LIST_LABEL = { threads: 'Threads', characters: 'Characters' }

const BOOK = 'Mythic GME 2e'
function page(section: string, pages: string): RuleSpecData {
  return pyDict([['book', BOOK], ['section', section], ['pages', pages], ['file', 'mythic2e.md'], ['heading', section]])
}
const RULES: PyDict<RuleSpecData> = pyDict([
  ['mythic.fate_chart', page('Fate Chart', '19')],
  ['mythic.fate_check', page('The Fate Check', '25-26')],
  ['mythic.random_events', page('Random Events', '35-37')],
  ['mythic.adventure_lists', page('Adventure Lists', '44-45')],
  ['mythic.meaning_tables', page('Event Meaning', '46-49')],
  ['mythic.scene_check', page('Testing The Expected Scene', '67')],
  ['mythic.scene_adjustment', page('Scene Adjustment Table', '70')],
  ['mythic.bookkeeping', page('End Of Scene Bookkeeping', '111')],
])

const REFEREE_GUIDE = `## Module: Mythic GME

- When the fiction leaves a question about the world open and you do not know the answer, propose \`mythic.fate_check\` with the odds and the question. Do not decide it yourself.
- The player rolls Mythic procedures alone and interprets them. The digest lists those cards. Take the player's interpretation as a fact of the fiction.
`

interface Thresholds { yes: number; exceptionalYes: number; exceptionalNo: number }

/** The exceptional ranges of a yes threshold, as `charts.py` of `solo-roll` gives them. */
function thresholds(yes: number): Thresholds {
  if (yes === 99) return { yes, exceptionalYes: 20, exceptionalNo: 101 }
  return { yes, exceptionalYes: Math.floor(yes / 5), exceptionalNo: 101 - Math.ceil((100 - yes) / 5) }
}

type Mythic = {
  chaos: { value: number; max: number }
  scenes: number
  scene: string
  threads: PyDict<PyValue>[]
  characters: PyDict<PyValue>[]
}

function mythic(state: State): Mythic {
  return state.mythic as Mythic
}

function setting(ctx: CommandContext, key: string, fallback: string): string {
  return pyStr((ctx.settings as CampaignSettings).get('mythic', key, fallback))
}

function listField(label: string, entry: string, draw: string): FieldSpecData {
  return {
    type: 'list', label, edit: 'free', row_key: 'name', roll: { procedure: draw },
    fields: pyDict<FieldSpecData>([
      ['name', { type: 'string', label: entry }],
      ['lines', { type: 'track', label: 'Lines', min: 1, max_derived: true }],
      ['record', { type: 'record', label: 'Record' }],
    ]),
  }
}

export class MythicPrototype implements Plugin {
  readonly name = 'mythic'
  readonly kind = 'generator' as const
  readonly label = 'Mythic GME'
  private readonly dataDir: string
  private chart: Record<string, number[]> = {}
  /** The label of each meaning table to the tables it rolls: two tables, or one table two times. */
  private readonly meaning = new Map<string, [string, string]>()
  private readonly elements: string[] = []

  /** `dataDir` is the `data` folder of the checkout, which holds the fate chart and the meaning tables. */
  constructor(dataDir: string) {
    this.dataDir = dataDir
  }

  /** Reads the fate chart and the names of the meaning tables. The constructor reads no file, because the library makes each plugin only to list it. */
  private load(): void {
    const dataDir = this.dataDir
    this.chart = (loads(pyReadTextStrict(pyPath(dataDir, 'charts', 'mythic-fate.json'))) as unknown as { thresholds: Record<string, number[]> }).thresholds
    this.meaning.set('Actions', ['action1', 'action2'])
    this.meaning.set('Descriptions', ['descriptor1', 'descriptor2'])
    for (const file of readdirSync(pyPath(dataDir, 'tables', 'elements')).sort()) {
      const table = loads(pyReadTextStrict(pyPath(dataDir, 'tables', 'elements', file))) as unknown as { name: string; display_name?: string }
      const label = table.display_name ?? table.name
      this.meaning.set(label, [`elements/${table.name}`, `elements/${table.name}`])
      this.elements.push(label)
    }
  }

  register(registry: Registry): void {
    this.load()
    registry.addRules(RULES)
    registry.addRefereeGuide(REFEREE_GUIDE)
    registry.addStateDefault('mythic', () => pyDict<PyValue>([
      ['chaos', pyDict([['value', 5], ['max', 9]])], ['scenes', 0], ['scene', ''], ['threads', []], ['characters', []],
    ]))
    registry.addSetting('mythic', 'fate_method', 'Mythic fate method', ['chart', 'check'], 'chart')
    registry.addSetting('mythic', 'interpretation', 'Mythic interpretation', ['player', 'referee'], 'player')

    const tables = [...this.meaning.keys()]
    const tableInput = {
      type: 'string', label: 'Meaning table', choices: tables, default: 'Actions',
      groups: [{ label: 'Core', choices: ['Actions', 'Descriptions'] }, { label: 'Elements', choices: this.elements }],
    }
    registry.addProcedure('mythic.fate_check', (state, command, ctx) => this.fateCheck(state, command, ctx), AUTO, {
      label: 'Fate check', kind: 'ask', about: 'A yes or no question, with the odds, against the chaos factor.',
      inputs: pyDict([
        ['odds', { type: 'string', label: 'Odds', choices: ODDS.map(([label]) => label), default: '50/50', display: 'scale' }],
        ['question', { type: 'string', label: 'Question', default: '', placeholder: 'Is the door trapped?' }],
      ]),
      quick: [
        { label: 'Unlikely', inputs: { odds: 'Unlikely' } },
        { label: '50/50', inputs: { odds: '50/50' } },
        { label: 'Likely', inputs: { odds: 'Likely' } },
      ],
      outcomes: FATE_OUTCOMES, rule: 'mythic.fate_chart',
    })
    registry.addProcedure('mythic.meaning', (_state, command, ctx) => [this.meaningCard(ctx, pyStr((command.inputs as PyDict).table))], AUTO, {
      label: 'Meaning', kind: 'inspire', about: 'Two words from a meaning table, for you to interpret.',
      inputs: pyDict([['table', tableInput]]),
      quick: [{ label: 'Actions', inputs: { table: 'Actions' } }, { label: 'Descriptions', inputs: { table: 'Descriptions' } }],
      outcomes: [{ id: 'meaning', label: 'Meaning', tone: 'mixed' }], rule: 'mythic.meaning_tables',
    })
    registry.addProcedure('mythic.random_event', (state, command, ctx) => this.randomEvent(state, ctx, pyStr((command.inputs as PyDict).table), true), AUTO, {
      label: 'Random event', kind: 'event', about: 'The event focus, then two words from a meaning table.',
      inputs: pyDict([['table', tableInput]]),
      quick: [{ label: 'Random event', inputs: { table: 'Actions' } }],
      outcomes: [{ id: 'event', label: 'Random event', tone: 'mixed' }], rule: 'mythic.random_events',
    })
    registry.addProcedure('mythic.event_focus', (_state, _command, ctx) => {
      const focus = rollTable('mythic/event-focus', this.dataDir, ctx.dice)
      return [card('mythic.event_focus', 'focus', focus.result, 'd100', [focus.roll], 'One roll on the Random Event Focus table.')]
    }, AUTO, {
      label: 'Event focus', kind: 'event', about: 'One roll on the Random Event Focus table.',
      outcomes: [{ id: 'focus', label: 'Event focus', tone: 'mixed' }], rule: 'mythic.random_events',
    })
    registry.addProcedure('mythic.start_scene', (state, command, ctx) => this.startScene(state, command, ctx), AUTO, {
      label: 'Start scene', kind: 'scene', about: 'Tests the scene that you expect against the chaos factor.',
      inputs: pyDict([['expected', { type: 'string', label: 'Expected scene', default: '', placeholder: 'What you think comes next' }]]),
      outcomes: [
        { id: 'expected', label: 'Expected scene', tone: 'mixed' },
        { id: 'altered', label: 'Altered scene', tone: 'mixed' },
        { id: 'interrupt', label: 'Interrupt scene', tone: 'mixed' },
      ],
      rule: 'mythic.scene_check',
    })
    registry.addProcedure('mythic.end_scene', (state, command) => this.endScene(state, command), AUTO, {
      label: 'End scene', kind: 'scene', about: 'Moves the chaos factor and counts the scene.',
      inputs: pyDict([[
        'chaos',
        { type: 'string', label: 'The party was', choices: ['In control', 'No change', 'Out of control'], default: 'No change', display: 'scale' },
      ]]),
      outcomes: [{ id: 'ended', label: 'Scene ends', tone: 'mixed' }], rule: 'mythic.bookkeeping',
    })
    registry.addProcedure('mythic.scene_adjustment', (_state, _command, ctx) => [this.adjustment(ctx)], AUTO, {
      label: 'Scene adjustment', kind: 'scene', about: 'How an altered scene differs from the expected scene.',
      outcomes: [{ id: 'adjustment', label: 'Scene adjustment', tone: 'mixed' }], rule: 'mythic.scene_adjustment',
    })
    const drawOutcomes = [{ id: 'drawn', label: 'Drawn', tone: 'mixed' }, { id: 'choose', label: 'Empty line', tone: 'mixed' }]
    for (const list of ['threads', 'characters'] as const) {
      const one = list === 'threads' ? 'thread' : 'character'
      registry.addProcedure(`mythic.draw_${one}`, (state, _command, ctx) => {
        if (mythic(state)[list].length === 0) throw new IllegalActionError(`the ${LIST_LABEL[list]} list is empty`)
        const draw = this.draw(state, ctx, list)
        const drawn = card(`mythic.draw_${one}`, draw.name === null ? 'choose' : 'drawn', draw.name ?? 'Choose an entry', draw.dice, draw.rolls, draw.text)
        // The panel that the module draws marks this line on its sheet.
        return [{ ...drawn, list, line: draw.line }]
      }, AUTO, {
        label: `Draw a ${one}`, kind: 'draw', about: `One entry of the ${LIST_LABEL[list]} list, by its lines.`,
        outcomes: drawOutcomes, rule: 'mythic.adventure_lists',
      })
    }
    // A field spec cannot give the maximum of a track cell, so the module sets the 3 lines of each new entry.
    registry.addTrigger('field_edited', (state, event) => {
      if (event.plugin !== 'mythic' || event.op !== 'add') return []
      for (const list of ['threads', 'characters'] as const) {
        for (const row of mythic(state)[list]) {
          const lines = row.lines as { value: number; max: number }
          lines.max = 3
          lines.value = Math.max(1, Math.min(3, lines.value))
        }
      }
      return []
    })
    registry.addCampaignFields(this, pyDict<FieldSpecData>([
      ['chaos', { type: 'track', label: 'Chaos factor', edit: 'correction', min: 1, max_derived: true }],
      ['scenes', { type: 'integer', label: 'Scenes played', edit: 'derived' }],
      ['scene', { type: 'string', label: 'Scene now', edit: 'free' }],
      ['threads', listField('Threads', 'Thread', 'mythic.draw_thread')],
      ['characters', listField('Characters', 'Character', 'mythic.draw_character')],
    ]))
  }

  private fateCheck(state: State, command: Record<string, unknown>, ctx: CommandContext): Event[] {
    const inputs = command.inputs as PyDict<PyValue>
    const odds = ODDS.find(([label]) => label === inputs.odds)!
    const question = pyStrip(pyStr(inputs.question ?? ''))
    const cf = mythic(state).chaos.value
    const asked = question ? `“${question}” ` : ''
    let event: Event
    let random: boolean
    if (setting(ctx, 'fate_method', 'chart') === 'check') {
      const a = ctx.dice.roll(1, 10)
      const b = ctx.dice.roll(1, 10)
      const modifier = odds[2] + CHAOS_MODIFIER[cf - 1]!
      const total = a + b + modifier
      const outcome = total >= 18 ? 'exceptional_yes' : total >= 11 ? 'yes' : total <= 4 ? 'exceptional_no' : 'no'
      random = a === b && a <= cf
      event = {
        type: 'mechanics', procedure: 'mythic.fate_check', outcome, dice: '2d10', rolls: [a, b], total, rule: 'mythic.fate_check',
        ranges: [
          { outcome: 'exceptional_yes', min: 18 }, { outcome: 'yes', min: 11, max: 17 },
          { outcome: 'no', min: 5, max: 10 }, { outcome: 'exceptional_no', max: 4 },
        ].map((r) => pyDict(Object.entries(r))),
        detail: `2d10 ${signed(odds[2])} for ${odds[0]} odds, ${signed(CHAOS_MODIFIER[cf - 1]!)} for chaos factor ${cf}.`,
        text: `${asked}${odds[0]}, chaos factor ${cf}: ${LABEL[outcome]}.`,
      }
    } else {
      const tens = ctx.dice.roll(0, 9)
      const ones = ctx.dice.roll(0, 9)
      const roll = tens === 0 && ones === 0 ? 100 : tens * 10 + ones
      const t = thresholds(this.chart[odds[1]]![cf - 1]!)
      const outcome = roll <= t.exceptionalYes ? 'exceptional_yes' : roll <= t.yes ? 'yes' : roll >= t.exceptionalNo ? 'exceptional_no' : 'no'
      random = tens === ones && tens >= 1 && tens <= cf
      const ranges: Record<string, PyValue>[] = []
      if (t.exceptionalYes >= 1) ranges.push({ outcome: 'exceptional_yes', min: 1, max: t.exceptionalYes })
      ranges.push({ outcome: 'yes', min: t.exceptionalYes + 1, max: t.yes })
      if (t.exceptionalNo - 1 > t.yes) ranges.push({ outcome: 'no', min: t.yes + 1, max: t.exceptionalNo - 1 })
      if (t.exceptionalNo <= 100) ranges.push({ outcome: 'exceptional_no', min: t.exceptionalNo, max: 100 })
      event = {
        type: 'mechanics', procedure: 'mythic.fate_check', outcome, dice: 'd100', rolls: [roll], total: roll,
        ranges: ranges.map((r) => pyDict(Object.entries(r))),
        detail: `${odds[0]} odds at chaos factor ${cf}: yes on ${t.yes} or less. Doubles of ${cf} or less raise a random event.`,
        text: `${asked}${odds[0]}, chaos factor ${cf}: ${LABEL[outcome]}.`,
      }
    }
    if (!random) return [event]
    event.flags = ['random event']
    return [event, ...this.randomEvent(state, ctx, 'Actions', false)]
  }

  /** The card of a random event. In Referee interpretation, a wake follows it, unless the player asked for the event. */
  private randomEvent(state: State, ctx: CommandContext, table: string, asked: boolean): Event[] {
    const focus = rollTable('mythic/event-focus', this.dataDir, ctx.dice)
    const rolls = [focus.roll]
    let headline = focus.result
    let detail = `Event focus ${focus.roll}.`
    const list = FOCUS_LIST[focus.result]
    if (list !== undefined) {
      if (mythic(state)[list].length === 0) {
        detail += ` The ${LIST_LABEL[list]} list is empty, so read it as Current Context.`
      } else {
        const draw = this.draw(state, ctx, list)
        headline += `: ${draw.name ?? 'choose one'}`
        detail += ` ${draw.text}`
      }
    }
    const words = this.words(ctx, table)
    rolls.push(...words.rolls)
    const event = card('mythic.random_event', 'event', headline, 'd100', rolls, `${words.pair} (${table}).`)
    event.detail = detail
    if (!asked && setting(ctx, 'interpretation', 'player') === 'referee') return [event, wake(`a Mythic random event: ${headline}, ${words.pair}`)]
    return [event]
  }

  private words(ctx: CommandContext, table: string): { pair: string; rolls: number[] } {
    const names = this.meaning.get(table)
    if (names === undefined) throw new IllegalActionError(`no meaning table '${table}'`)
    const first = rollTable(names[0], this.dataDir, ctx.dice)
    const second = rollTable(names[1], this.dataDir, ctx.dice)
    return { pair: `${first.result} / ${second.result}`, rolls: [first.roll, second.roll] }
  }

  private meaningCard(ctx: CommandContext, table: string): Event {
    const words = this.words(ctx, table)
    return card('mythic.meaning', 'meaning', words.pair, 'd100', words.rolls, `${table} meaning table.`)
  }

  private adjustment(ctx: CommandContext): Event {
    const first = rollTable('mythic/scene-adjustment', this.dataDir, ctx.dice)
    const rolls = [first.roll]
    let results = [first.result]
    if (first.roll >= 7) {
      results = []
      while (results.length < 2) {
        const next = rollTable('mythic/scene-adjustment', this.dataDir, ctx.dice)
        rolls.push(next.roll)
        if (next.roll < 7) results.push(next.result)
      }
    }
    const text = first.roll >= 7 ? 'Make 2 adjustments. A second 7 to 10 is rolled again.' : 'One adjustment to the expected scene.'
    return card('mythic.scene_adjustment', 'adjustment', results.join(' + '), 'd10', rolls, text)
  }

  private startScene(state: State, command: Record<string, unknown>, ctx: CommandContext): Event[] {
    const data = mythic(state)
    const expected = pyStrip(pyStr((command.inputs as PyDict<PyValue>).expected ?? ''))
    const cf = data.chaos.value
    const roll = ctx.dice.roll(1, 10)
    const outcome = roll > cf ? 'expected' : roll % 2 === 1 ? 'altered' : 'interrupt'
    data.scene = expected || `Scene ${data.scenes + 1}`
    const event: Event = {
      type: 'mechanics', procedure: 'mythic.start_scene', outcome, dice: 'd10', rolls: [roll], total: roll,
      detail: `Over chaos factor ${cf}: the expected scene. ${cf} or less: odd alters the scene, even interrupts it.`,
      text: `Scene ${data.scenes + 1}${expected ? `: “${expected}”` : ''}. Rolled ${roll} against chaos factor ${cf}.`,
    }
    if (outcome === 'expected') return [event]
    const follow = outcome === 'altered' ? [this.adjustment(ctx)] : this.randomEvent(state, ctx, 'Actions', true)
    const wakes = setting(ctx, 'interpretation', 'player') === 'referee' ? [wake(`the Mythic scene is ${outcome === 'altered' ? 'altered' : 'interrupted'}`)] : []
    return [event, ...follow, ...wakes]
  }

  private endScene(state: State, command: Record<string, unknown>): Event[] {
    const data = mythic(state)
    const choice = pyStr((command.inputs as PyDict<PyValue>).chaos)
    const old = data.chaos.value
    const step = choice === 'Out of control' ? 1 : choice === 'In control' ? -1 : 0
    data.chaos.value = Math.max(1, Math.min(9, old + step))
    data.scenes += 1
    data.scene = ''
    const moved = data.chaos.value === old ? `The chaos factor stays at ${old}.` : `Chaos factor ${old} → ${data.chaos.value}.`
    return [card('mythic.end_scene', 'ended', `Scene ${data.scenes} ends`, '', [], `${choice}. ${moved}`)]
  }

  /**
   * Roll on a list as the book does: the entries fill the 25 lines in order, the count of filled sections of 5 lines
   * picks the section die, and a d10 picks the line of the section. An empty line gives no name: the player chooses.
   */
  private draw(state: State, ctx: CommandContext, list: 'threads' | 'characters'): { name: string | null; dice: string; rolls: number[]; text: string; line: number } {
    const lines: string[] = []
    for (const row of mythic(state)[list]) {
      const count = (row.lines as { value?: number } | undefined)?.value ?? 1
      for (let i = 0; i < count; i++) lines.push(pyStr(row.name))
    }
    const sections = Math.max(1, Math.min(5, Math.ceil(lines.length / 5)))
    const rolls: number[] = []
    let section = 1
    if (sections > 1) {
      const die = ctx.dice.roll(1, sections * 2)
      rolls.push(die)
      section = Math.ceil(die / 2)
    }
    const d10 = ctx.dice.roll(1, 10)
    rolls.push(d10)
    const line = (section - 1) * 5 + Math.ceil(d10 / 2)
    const name = lines[line - 1] ?? null
    const dice = sections > 1 ? `d${sections * 2} + d10` : 'd10'
    return { name, dice, rolls, line, text: `${LIST_LABEL[list]} list, line ${line}${name === null ? ' is empty: choose an entry, or draw again' : ''}.` }
  }
}

function signed(value: number): string {
  return value < 0 ? `− ${-value}` : `+ ${value}`
}

/** A generator card: `headline` is its big line, and the one outcome names the kind of roll. */
function card(procedure: string, outcome: string, headline: string, dice: string, rolls: number[], text: string): Event {
  return { type: 'mechanics', procedure, outcome, headline, dice, rolls, total: null, text: `${headline}. ${text}` }
}
