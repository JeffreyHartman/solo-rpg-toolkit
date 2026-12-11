/**
 * PROTOTYPE, never merge (#169). Midi-QOL as a harness module for OSE: an override of the OSE attack (A11) and of the
 * named damage rule (G8).
 *
 * The attack override runs the original attack, folds its attack and damage cards into one combo card that the
 * module's `card.body` component draws, and sends `midi_qol.damage_applied` for smaller modules. When the attack fells
 * a foe and the party still acts, it asks the cleave judgment call in the middle of the procedure. A "Cleave" answer
 * takes the attacker off OSE's acted list, a write to OSE plugin data that the override makes with OSE's rights.
 *
 * The damage override doubles the dice on a natural 20. The rule function does not get the attack throw, so the attack
 * override watches the dice of the original to learn it.
 */
import { judgmentRequest } from '../../judgment.ts'
import type { CommandContext, CommandHandler, Plugin, Registry, RuleFunction } from '../../registry.ts'
import type { DiceSource } from '../../rng.ts'
import type { Event, State } from '../../state.ts'

const NAME = 'midi_qol'
const CLEAVE = 'midi_qol.cleave'

/** True while the attack override runs an original attack whose throw was a natural 20. */
let critical = false

function diceGroups(card: Event): Record<string, unknown>[] {
  const rolls = (card.rolls ?? []) as number[]
  const m = /(\d*)d(\d+)/.exec(String(card.dice ?? ''))
  if (!m) return []
  return [{ faces: Number(m[2]), results: rolls, role: card.procedure === 'damage' ? 'damage' : 'attack' }]
}

function setting(ctx: CommandContext, key: string, fallback: string): string {
  const settings = ctx.settings as { get(section: string, key: string, fallback: string): string } | null
  return settings ? settings.get(NAME, key, fallback) : fallback
}

const attackOverride = (original: CommandHandler): CommandHandler => (state, command, ctx) => {
  const judgment = command.judgment as { answer?: string; data?: Record<string, unknown> } | undefined
  if (judgment) {
    const member = String(judgment.data?.member ?? '')
    if (judgment.answer !== 'Cleave') return [{ type: 'midi_qol.cleave_declined', text: `${member} does not cleave.` }]
    const ose = (state.combat as { plugins: Record<string, { acted: string[] }> }).plugins.ose!
    ose.acted = ose.acted.filter((name) => name !== member)
    return [{ type: 'midi_qol.cleave', member, text: `${member} cleaves on to a new foe and may attack again.` }]
  }

  let thrown = false
  const watched = new Proxy(ctx, {
    get(target, key) {
      if (key !== 'dice') return Reflect.get(target, key, target)
      return {
        roll(low: number, high: number) {
          const r = target.dice.roll(low, high)
          if (high === 20 && !thrown) {
            thrown = true
            critical = r === 20
          }
          return r
        },
      } as DiceSource
    },
  })
  let events: Event[]
  try {
    critical = false
    events = original(state, command, watched)
  } finally {
    critical = false
  }

  const attackCard = events.find((e) => e.type === 'mechanics' && e.procedure === 'attack')
  const damageCard = events.find((e) => e.type === 'mechanics' && e.procedure === 'damage')
  const out: Event[] = []
  if (attackCard) {
    attackCard.fold = true
    if (damageCard) damageCard.fold = true
    const hit = attackCard.outcome === 'hit'
    const combo: Event = {
      type: 'mechanics', procedure: 'midi_qol.combo', outcome: hit ? 'hit' : 'miss', tone: hit ? 'good' : 'bad',
      dice: damageCard ? `${String(attackCard.dice)} + ${String(damageCard.dice)}` : String(attackCard.dice),
      rolls: [...(attackCard.rolls as number[]), ...((damageCard?.rolls ?? []) as number[])],
      total: (damageCard?.total ?? attackCard.total) as number,
      dice_groups: [...diceGroups(attackCard), ...(damageCard ? diceGroups(damageCard) : [])],
      text: [attackCard.text, damageCard?.text].filter(Boolean).join(' '),
      midi: {
        attacker: attackCard.attacker, defender: attackCard.defender, need: (attackCard.target as { value?: number } | undefined)?.value ?? null,
        throw: attackCard.total, natural: (attackCard.rolls as number[])[0], hit,
        damage: damageCard ? { dice: damageCard.dice, rolls: damageCard.rolls, total: damageCard.total, critical: damageCard.midi_critical === true } : null,
      },
    }
    out.push(combo)
  }
  out.push(...events)
  const dealt = events.find((e) => e.type === 'damage')
  if (dealt) out.push({ type: 'midi_qol.damage_applied', target: dealt.target, amount: dealt.amount, text: '' })

  const down = events.find((e) => e.type === 'monster_down')
  const combat = state.combat as { rows: { out?: boolean }[]; plugins: Record<string, { phase: string }> } | null
  const foesLeft = combat ? combat.rows.some((r) => !r.out) : false
  const member = String((command.inputs as Record<string, unknown>).member)
  if (down && combat && combat.plugins.ose?.phase === 'party' && foesLeft && setting(ctx, 'cleave', 'ask') === 'ask') {
    out.push(judgmentRequest(CLEAVE, `${member} felled a foe. Cleave into another foe at once?`, {
      suggestion: 'Cleave', reason: 'Midi-QOL offers a cleave when an attack fells a foe.', options: ['Cleave', 'No'], data: { member },
    }))
  }
  return out
}

const damageOverride = (original: RuleFunction): RuleFunction => (...args: unknown[]) => {
  if (!critical) return original(...args)
  const notation = String(args[2])
  const doubled = notation.replace(/^(\d*)d(\d+)/, (_m, n: string, f: string) => `${2 * (n ? Number(n) : 1)}d${f}`)
  const events = original(args[0], args[1], doubled, ...args.slice(3)) as Event[]
  const card = events.find((e) => e.type === 'mechanics')
  if (card) {
    card.midi_critical = true
    card.text = `Critical hit, dice doubled (Midi-QOL). ${String(card.text)}`
  }
  return events
}

export class MidiQol implements Plugin {
  readonly name = NAME
  readonly kind = 'module' as const
  readonly rulesets = ['ose']

  register(registry: Registry): void {
    registry.addJudgmentCategory(CLEAVE, 'Cleave after a kill (Midi-QOL)')
    registry.addOutcomes('midi_qol.combo', [
      { id: 'hit', label: 'Hit', tone: 'good' }, { id: 'miss', label: 'Miss', tone: 'bad' },
    ], 'ose.attack_rolls')
    registry.addSetting(NAME, 'cleave', 'Offer a cleave after a kill (Midi-QOL)', ['ask', 'off'], 'ask')
    registry.override('ose.attack', attackOverride)
    registry.override('ose.damage', damageOverride)
    registry.note("emit('midi_qol.damage_applied')", 'open', 'G7', 'a plugin event that other modules can trigger on, with no version')
  }
}

/** A second module that also overrides the OSE attack, so that a campaign with both cannot open (A11). */
export class CritFumble implements Plugin {
  readonly name = 'crit_fumble'
  readonly kind = 'module' as const
  readonly rulesets = ['ose']

  register(registry: Registry): void {
    registry.override('ose.attack', (original: CommandHandler): CommandHandler => (state: State, command, ctx) => original(state, command, ctx))
  }
}
