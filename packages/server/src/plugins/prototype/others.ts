/**
 * PROTOTYPE, never merge (#169). The server halves of Dice So Nice, Monk's Combat Details, a second combat module, and
 * the prototype test tools.
 */
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { IllegalActionError } from '../../errors.ts'
import { hasMap, partyArea } from '../../mapstate.ts'
import { PLAYER, REFEREE, type Plugin, type Registry } from '../../registry.ts'
import type { Event, State } from '../../state.ts'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../../../../..')

/** Dice So Nice has no rules. Its server half names its asset folder (G6) and a dice color setting. */
export class DiceSoNice implements Plugin {
  readonly name = 'dice_so_nice'
  readonly kind = 'module' as const
  readonly assets = join(REPO, 'node_modules/@3d-dice/dice-box-threejs/public')

  register(registry: Registry): void {
    registry.addSetting('dice_so_nice', 'colorset', 'Dice colors (Dice So Nice)', ['white', 'black', 'bronze', 'bloodmoon', 'dragons', 'astralsea'], 'bronze')
    registry.addSetting('dice_so_nice', 'enabled', '3D dice (Dice So Nice)', ['on', 'off'], 'on')
    registry.note('campaign setting for a table preference', 'gap', 'G6', 'dice colors are a choice of the person at the table, not of the campaign')
  }
}

interface MonksData {
  hidden_rows: string[]
  turn: string | null
}

function monks(state: State): MonksData {
  return (state.monks_combat ??= { hidden_rows: [], turn: null }) as MonksData
}

/**
 * Monk's Combat Details: it hides monsters until their first turn, keeps whose turn it is, and tries to mark a foe
 * defeated. The rows are engine state, so the hiding is only on screen: the browser still gets every row (G2).
 */
export class MonksCombat implements Plugin {
  readonly name = 'monks_combat'
  readonly kind = 'module' as const

  register(registry: Registry): void {
    registry.addStateDefault('monks_combat', () => ({ hidden_rows: [], turn: null }))
    registry.addTrigger('combat_started', (state, event) => {
      const rows = (event.rows ?? []) as { id: string }[]
      monks(state).hidden_rows = [...new Set([...monks(state).hidden_rows, ...rows.map((r) => r.id)])]
      return []
    })
    registry.addTrigger('turn_started', (state, event) => {
      monks(state).turn = String(event.side)
      if (event.side === 'monsters') monks(state).hidden_rows = []
      return []
    })
    registry.addTrigger('combat_ended', (state) => {
      monks(state).hidden_rows = []
      monks(state).turn = null
      return []
    })
    // The engine has no command that sets `out`, so this direct write is the only path, and the write rule refuses it.
    registry.addCommand('monks_combat.defeat', (state, command) => {
      const combat = state.combat as { rows: { id: string; out?: boolean; name: string }[] } | null
      const row = combat?.rows.find((r) => r.id === command.row)
      if (!row) throw new IllegalActionError(`no foe ${String(command.row)}`)
      row.out = true
      return [{ type: 'monks_combat.defeated', row: row.id, text: `${row.name} is marked defeated.` }]
    }, [PLAYER, REFEREE])
  }
}

/** A second combat module, invented for the test: it wraps the combat panel too, beside Monk's Combat Details (G5). */
export class CombatNotes implements Plugin {
  readonly name = 'combat_notes'
  readonly kind = 'module' as const

  register(registry: Registry): void {
    registry.addStateDefault('combat_notes', () => ({ notes: {} }))
    registry.addCommand('combat_notes.note', (state, command) => {
      const data = (state.combat_notes ??= { notes: {} }) as { notes: Record<string, string> }
      data.notes[String(command.row)] = String(command.text ?? '')
      return []
    }, [PLAYER, REFEREE])
  }
}

/** Test buttons for the prototype: start a fight here. It runs Referee commands for the player, which no module may do. */
export class ProtoTools implements Plugin {
  readonly name = 'proto_tools'
  readonly kind = 'module' as const
  readonly hidden = true

  register(registry: Registry): void {
    registry.addCommand('proto_tools.test_fight', (state, command, ctx) => {
      if (!hasMap(state)) throw new IllegalActionError('place the party on a map first')
      if (state.combat) throw new IllegalActionError('a fight is already on')
      const area = partyArea(state)
      const kind = String(command.monster ?? 'goblin')
      const count = Number(command.count ?? 3)
      const label = `${count} ${kind}s`
      const events: Event[] = ctx.runAs(REFEREE, { type: 'token', change: 'place', kind: 'monster', ref: kind, label, area, reason: 'prototype test fight' })
      const placed = events.find((e) => e.token && (e.token as { label?: string }).label === label)?.token as { id: string } | undefined
      const id = placed?.id ?? findToken(state, label)
      return [...events, ...ctx.runAs(REFEREE, { type: 'start_fight', tokens: [id], reason: 'prototype test fight' })]
    }, [PLAYER])
  }
}

function findToken(state: State, label: string): string {
  const map = state.maps[state.active_map!]!
  const token = [...map.tokens].reverse().find((t) => t.label === label)
  if (!token) throw new IllegalActionError('the test fight token was not placed')
  return token.id
}
