/**
 * The OSE thief skills (ADR 0023): the table in `<dataDir>/thief-skills.json`, the group of the character sheet, and
 * the procedure `ose.thief_skill`, which keeps from the player the result that the thief cannot judge (ADR 0021).
 */
import { IllegalActionError } from '../../../packages/server/src/errors.ts'
import type { FieldSpecData } from '../../../packages/server/src/fields.ts'
import { member } from '../../../packages/server/src/party.ts'
import { loads, pyDict, pyPath, pyReadTextStrict, type PyDict } from '../../../packages/server/src/python.ts'
import { MEMBER_INPUT, type CommandHandler, type InputSpec, type Registry } from '../../../packages/server/src/registry.ts'
import { noRoll, wake, type Event, type Member } from '../../../packages/server/src/state.ts'
import { levelOf } from './levels.ts'

const THIEF_SKILL = 'ose.thief_skill'

interface ThiefSkill {
  name: string
  die: 6 | 100
  /** True when the thief cannot judge the attempt, so only the Referee gets the result. */
  hidden: boolean
  /** The highest roll that succeeds, for each level from level 1. */
  chances: number[]
}

export function thiefSkills(dataDir: string): ThiefSkill[] {
  return loads(pyReadTextStrict(pyPath(dataDir, 'thief-skills.json'))) as unknown as ThiefSkill[]
}

/** The "Thief skills" group of the character sheet, with a roll button for each skill. */
export function thiefSkillsField(skills: ThiefSkill[]): FieldSpecData {
  return {
    type: 'group', label: 'Thief skills', edit: 'derived', stacked: true, parts: pyDict(skills.map(({ name }) => [name, name])),
    roll: { procedure: THIEF_SKILL, member: 'member', part: 'skill' },
  }
}

export function register(registry: Registry, skills: ThiefSkill[]): void {
  registry.addProcedure(THIEF_SKILL, thiefSkill(skills), undefined, {
    label: 'Thief skill',
    inputs: pyDict<InputSpec>([
      ['member', { type: MEMBER_INPUT, label: 'Character' }],
      ['skill', { type: 'string', label: 'Skill', choices: skills.map(({ name }) => name) }],
    ]),
    outcomes: [
      { id: 'success', label: 'Success', tone: 'good' },
      { id: 'failure', label: 'Failure', tone: 'bad' },
      { id: 'untold', label: 'Hidden roll', tone: 'mixed' },
    ],
    rule: 'ose.thief_skills',
  })
}

const isThief = (who: Member) => who.class === 'Thief'

/** The chance of `skill` at the level of `who`. A level past the table keeps the last chance. */
function chanceOf(skill: ThiefSkill, who: Member): number {
  return skill.chances[Math.max(levelOf(who), 1) - 1] ?? skill.chances.at(-1)!
}

/** The chance of each skill of `who` as the character sheet shows it, or null for a member who is not a thief. */
export function shownChances(skills: ThiefSkill[], who: Member): PyDict<string> | null {
  if (!isThief(who)) return null
  return pyDict(skills.map((skill) => [skill.name, skill.die === 100 ? `${chanceOf(skill, who)}%` : `${chanceOf(skill, who)}-in-${skill.die}`]))
}

function thiefSkill(skills: ThiefSkill[]): CommandHandler {
  return (state, command, ctx) => {
    const inputs = command.inputs as { member: string; skill: string }
    const who = member(state, inputs.member)
    if (!isThief(who)) throw new IllegalActionError(`${who.name} is not a thief`)
    const skill = skills.find(({ name }) => name === inputs.skill)!
    const attempt = `${who.name} tries to ${skill.name.toLowerCase()}`
    const result = resultCard(skill, who, attempt, ctx.dice.roll(1, skill.die))
    if (!skill.hidden) return [result]
    return [
      { type: 'mechanics', procedure: THIEF_SKILL, outcome: 'untold', ...noRoll(), text: `${attempt}. Only the Referee knows how well.` },
      { ...result, hidden: true },
      wake(`${attempt}, and only you know how well`),
    ]
  }
}

function resultCard(skill: ThiefSkill, who: Member, attempt: string, rolled: number): Event {
  // The chance to pick pockets goes above 100% in the table, but the rule keeps a 1% chance of failure.
  const needs = Math.min(chanceOf(skill, who), 99)
  const success = rolled <= needs
  return {
    type: 'mechanics',
    procedure: THIEF_SKILL,
    outcome: success ? 'success' : 'failure',
    dice: `d${skill.die}`,
    rolls: [rolled],
    total: rolled,
    target: { value: needs, compare: '<=', source: `${who.name}'s ${skill.name} chance` },
    ranges: [{ outcome: 'success', max: needs }, { outcome: 'failure', min: needs + 1 }],
    text: `${attempt}: rolled ${rolled}, needs ${needs} or less. ${success ? 'Success' : 'Failure'}.`,
  }
}
