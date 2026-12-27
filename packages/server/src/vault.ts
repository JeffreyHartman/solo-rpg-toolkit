/**
 * The campaign vault, ported from `vault.py`: its layout, and the files the engine writes into it. The engine writes the
 * raw session logs, the read-only `State.md`, and the mechanical block and the status of each character note. Beside the
 * vault it writes the Referee logs.
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import type { CampaignPaths } from './campaign.ts'
import { deathPlace } from './death.ts'
import { rowText, type FieldSpec } from './fields.ts'
import { itemsOf, itemText } from './items.ts'
import { status, type LightSource } from './light.ts'
import type { TimeUnit } from './time.ts'
import { isDead, PARTY } from './party.ts'
import { eventLine, isHidden, playerEvents, refereeLine, toldEvents } from './playerview.ts'
import { area, hasMap, maps, partyArea } from './mapstate.ts'
import { byCodePoint, pad3, pyDumps, pyReadTextStrict, pyReplace, pySplitlines, pyStr, pyStrip, truthy, type PyValue, pyPath } from './python.ts'
import type { StateNote } from './registry.ts'
import type { Event, Member, State } from './state.ts'

export const BLOCK_BEGIN = '%% engine:begin %%'
export const BLOCK_END = '%% engine:end %%'
export const PREMISE_HEADING = '## Premise'
export const NO_PREMISE = 'None yet. The Referee writes one line here at the start of the campaign.'
const UNSAFE_NAME = /[\\/:*?"<>|#^[\]]/g
/** Python's `[\w][\w .'-]*`: a `\w` is a letter, a number or `_`, and Python's `\w` takes non-ASCII letters too. */
const PLAIN_YAML = /^[\p{L}\p{N}_][\p{L}\p{N}_ .'-]*$/u

/** The status in the frontmatter of a character note. The engine changes only its own two words, not one that the owner wrote. */
const ENGINE_STATUS = /^(---\n(?:(?!---\n).*\n)*?status: )(?:active|dead)(?=\n)/

export const FOLDERS: [string, string][] = [
  ['Characters', 'The party. One note per character: who they are, what they want.'],
  ['NPCs', 'People met. One note per NPC: name, where met, what they want.'],
  ['Locations', 'Places visited or heard of. One note per place.'],
  ['Threads', 'Open leads, quests and mysteries. One note per thread.'],
  ['Lore & World', 'Gods, factions, creatures and history. One note per subject.'],
  ['Sessions', 'One clean note per session, written at End session.'],
  ['Sessions/Raw', 'One raw log per session. The engine writes these; do not edit them.'],
]

type Dict = Record<string, PyValue>

/**
 * Log the `events` of one command of `session`: each one that the player saw in the raw log, and each hidden one in the
 * Referee log. The raw log is made even with no line for it, because it marks the session as open (ADR 0007).
 */
export function logEvents(paths: CampaignPaths, session: number, events: Event[]): void {
  const told = toldEvents(events)
  appendFileSync(openRawLog(paths, session), logLines(playerEvents(told).map(eventLine)))
  const hidden = told.filter(isHidden)
  if (hidden.length) appendFileSync(openRefereeLog(paths, session), logLines(hidden.map(refereeLine)))
}

function logLines(lines: string[]): string {
  return lines.map((line) => `- ${line}\n`).join('')
}

/** The raw log of `session`, made with its heading and listed in `_index.md` when it does not exist yet. */
function openRawLog(paths: CampaignPaths, session: number): string {
  const path = paths.rawLog(session)
  mkdirSync(dirname(path), { recursive: true })
  if (!existsSync(path)) {
    writeFileSync(path, `# Session ${pad3(session)} raw log\n\n`)
    const stem = basename(path, '.md')
    appendFileSync(pyPath(dirname(path), '_index.md'), `- [[Sessions/Raw/${stem}|${stem}]]\n`)
  }
  return path
}

/** The Referee log of `session`, made with its heading when it does not exist yet. */
function openRefereeLog(paths: CampaignPaths, session: number): string {
  const path = paths.refereeLog(session)
  mkdirSync(dirname(path), { recursive: true })
  if (!existsSync(path)) writeFileSync(path, `# Session ${pad3(session)} Referee log\n\n`)
  return path
}

/** Add one chat message to the raw log of `session`, its later lines indented under the first. */
export function appendRawText(paths: CampaignPaths, session: number, speaker: string, text: string): void {
  const [first, ...rest] = pySplitlines(pyStrip(text))
  if (first === undefined) return
  const body = rest.map((line) => (line ? `  ${line}` : '')).join('\n')
  appendFileSync(openRawLog(paths, session), `- ${speaker}: ${first}\n${body ? `${body}\n` : ''}`)
}

/**
 * Rewrite `State.md`: the session, the party position, the light, the ruleset's clock text, the party and its gear, then
 * the `sections` of the plugins.
 */
export function writeStateNote(
  paths: CampaignPaths, state: State, clock: string | null = null, lightUnit: TimeUnit | null = null, sections: readonly StateNote[] = [],
): void {
  mkdirSync(dirname(paths.stateNote), { recursive: true })
  const members = state.party.members.map((m) => `- ${pyStr(m.name)}`).join('\n')
  const light = Object.hasOwn(state, 'light') ? (state.light as LightSource[]) : []
  writeFileSync(
    paths.stateNote,
    '---\ntype: state\nengine: true\n---\n' +
      '# State\n\n' +
      '> Written by the engine after every action. Edits here are overwritten.\n\n' +
      `Session: ${pyStr(state.session)}\n` +
      `Position: ${position(state)}\n` +
      `Light: ${status(state, light, lightUnit)}\n` +
      (clock === null ? '' : `Time: ${clock}\n`) +
      '\n' +
      `## Party\n\n${members}\n` +
      gearSection(state) +
      sections.map(({ heading, body }) => `\n## ${heading}\n\n${body}\n`).join(''),
  )
}

function position(state: State): string {
  return hasMap(state) ? pyStr(area(state, partyArea(state))!.name) : 'nowhere yet'
}

/** Coins as a text names them, for example "12 gp, 0 sp". */
function coinsText(coins: Record<string, number>): string {
  return Object.entries(coins).map(([coin, amount]) => `${pyStr(amount)} ${coin}`).join(', ')
}

function gearSection(state: State): string {
  const coins = coinsText(state.party.coins ?? {})
  const rows = itemsOf(state, PARTY).map((i) => `- ${itemText(i.name, i.quantity)}\n`).join('') || 'No items.\n'
  return `\n## Party gear\n\nCoins: ${coins || 'none'}\n${rows}`
}

/** The note of the party member called `name`. Characters Obsidian rejects in a name become `-`. */
export function characterNote(paths: CampaignPaths, name: string): string {
  return pyPath(paths.vault, 'Characters', `${noteStem(name)}.md`)
}

function noteStem(name: string): string {
  return pyStrip(name.replace(UNSAFE_NAME, '-')) || 'Unnamed'
}

/**
 * Move the note of the member `old` to the note of `new_` and fix its link in `Characters/_index.md`. Nothing moves
 * when `old` has no note or `new_` already has one. Links in other records keep the old name.
 */
export function renameCharacterNote(paths: CampaignPaths, old: string, new_: string): void {
  const source = characterNote(paths, old)
  const target = characterNote(paths, new_)
  if (!existsSync(source) || existsSync(target)) return
  renameSync(source, target)
  const index = pyPath(paths.vault, 'Characters', '_index.md')
  if (existsSync(index)) {
    writeFileSync(index, pyReplace(pyReadTextStrict(index), `- [[${noteStem(old)}]]\n`, `- [[${noteStem(new_)}]]\n`, -1))
  }
}

/** The start and end offsets of the mechanical block, markers included, or null when the text has no complete block. */
export function findBlock(text: string): [number, number] | null {
  const begin = text.indexOf(BLOCK_BEGIN)
  const end = begin >= 0 ? text.indexOf(BLOCK_END, begin + BLOCK_BEGIN.length) : -1
  return end < 0 ? null : [begin, end + BLOCK_END.length]
}

/**
 * Rewrite the mechanical block and the status in the note of each party member, and of each dead character whose body is
 * on a map, and keep the rest of the note. The block prints the member fields of `fields` with their labels, in order, the
 * items that the member carries, then each other key of the member but its id under its raw key. A missing note is created
 * and linked from `Characters/_index.md`.
 */
export function writeCharacterNotes(paths: CampaignPaths, state: State, fields: readonly FieldSpec[] = []): void {
  const party = state.party.members.map((member): [Member, string] => [member, memberPosition(state, member)])
  // The party comes last, so its member keeps the note that it shares with a body of the same name.
  for (const [member, areaName] of [...bodies(state), ...party]) {
    const { name } = member
    const note = characterNote(paths, name)
    const block = mechanicalBlock(member as unknown as Dict, areaName, fields, carriedText(state, member.id))
    const life = isDead(member) ? 'dead' : 'active'
    if (!existsSync(note)) {
      mkdirSync(dirname(note), { recursive: true })
      writeFileSync(note, newCharacterNote(name, life, block))
      appendFileSync(pyPath(paths.vault, 'Characters', '_index.md'), `- [[${noteStem(name)}]]\n`)
      continue
    }
    let text = pyReadTextStrict(note)
    const span = findBlock(text)
    if (span === null) text = text.replace(/\n+$/, '') + '\n\n' + block + '\n'
    else text = text.slice(0, span[0]) + block + text.slice(span[1])
    writeFileSync(note, text.replace(ENGINE_STATUS, `$1${life}`))
  }
}

/** The name of the area of the party, or for a dead member of the area where it died. */
function memberPosition(state: State, member: Member): string {
  const died = isDead(member) ? deathPlace(state, member) : null
  return died === null ? position(state) : state.maps[died[0]]!.areas[died[1]]!.name
}

/** Each dead character that left its body on a map, with the name of the area of the body. */
function bodies(state: State): [Member, string][] {
  return Object.values(maps(state)).flatMap((map) => map.tokens.filter((token) => token.kind === 'body')
    .map((token): [Member, string] => [token.member as Member, map.areas[token.area]!.name]))
}

/** The items that the member `id` carries on one line, for example "Torch x6, Rope", or "none". */
function carriedText(state: State, id: string): string {
  return itemsOf(state, id).map((i) => itemText(i.name, i.quantity)).join(', ') || 'none'
}

function mechanicalBlock(member: Dict, areaName: string, fields: readonly FieldSpec[], items: string): string {
  const lines = [`> - Position: ${areaName}`]
  for (const spec of fields) {
    if ((member[spec.key] ?? null) !== null) lines.push(`> - ${spec.label}: ${fieldText(spec, member[spec.key])}`)
  }
  if (Object.hasOwn(member, 'coins')) lines.push(`> - Coins: ${coinsText(member.coins as Record<string, number>) || 'none'}`)
  lines.push(`> - Items: ${items}`)
  const specced = new Set([...fields.map((spec) => spec.key), 'id', 'coins'])
  for (const [key, value] of Object.entries(member)) {
    if (!specced.has(key)) lines.push(`> - ${key}: ${plain(value)}`)
  }
  return `${BLOCK_BEGIN}\n\n> [!abstract] Mechanics (written by the engine)\n${lines.join('\n')}\n\n${BLOCK_END}`
}

function isDict(value: PyValue): value is Dict {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function fieldText(spec: FieldSpec, value: PyValue): string {
  if (spec.type === 'track' && isDict(value)) {
    return `${pyStr(Object.hasOwn(value, 'value') ? value.value : null)}/${pyStr(Object.hasOwn(value, 'max') ? value.max : null)}`
  }
  if (spec.type === 'group' && isDict(value)) {
    const labels = new Map(spec.parts)
    const order = [...spec.parts.map(([k]) => k).filter((k) => Object.hasOwn(value, k)), ...Object.keys(value).filter((k) => !labels.has(k))]
    return order.map((k) => `${labels.get(k) ?? k} ${pyStr(value[k])}`).join(', ')
  }
  if (spec.type === 'boolean') return truthy(value) ? 'yes' : 'no'
  if (spec.type === 'list' && Array.isArray(value)) return value.map((row) => rowText(spec, row as Dict)).join('; ') || 'none'
  return plain(value)
}

function plain(value: PyValue): string {
  if (isDict(value)) return Object.entries(value).map(([k, v]) => `${k} ${plain(v)}`).join(', ')
  if (Array.isArray(value)) return value.map(plain).join(', ')
  return pyStr(value)
}

/** `text` as a YAML scalar: as it is when YAML reads it as plain text, else quoted as `json.dumps` quotes it. */
function yamlText(text: string): string {
  return PLAIN_YAML.test(text) ? text : pyDumps(text)
}

function newCharacterNote(name: string, life: string, block: string): string {
  return (
    `---\nname: ${yamlText(name)}\ntype: character\nstatus: ${life}\n---\n` +
    `# ${name}\n\n${block}\n\n` +
    '## Backstory\n\n## Appearance\n\n## Goals\n'
  )
}

/**
 * Write the vault layout and make the referee folder. `premise` goes into the campaign note. Notes that already exist
 * are kept, so the owner's own writing survives a second call.
 */
export function createVault(paths: CampaignPaths, name: string, plugins: readonly string[], premise = ''): void {
  mkdirSync(paths.referee, { recursive: true })
  writeNew(pyPath(paths.vault, 'Home.md'), home(name))
  writeNew(pyPath(paths.vault, '_Campaign.md'), campaignNote(name, plugins, premise))
  writeNew(pyPath(paths.vault, 'Conventions.md'), CONVENTIONS)
  for (const [folder, purpose] of FOLDERS) {
    const title = folder.slice(folder.lastIndexOf('/') + 1)
    writeNew(pyPath(paths.vault, folder, '_index.md'), `---\ntype: index\nfolder: ${folder}\n---\n# ${title}\n\n${purpose}\n\n`)
  }
}

function writeNew(path: string, text: string): void {
  if (existsSync(path)) return
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

function indexLink(folder: string): string {
  return `[[${folder}/_index|${folder.slice(folder.lastIndexOf('/') + 1)}]]`
}

function home(name: string): string {
  const folders = FOLDERS.map(([folder]) => `- ${indexLink(folder)}`).join('\n')
  return (
    '---\ntype: home\nrole: player\nstatus: active\n---\n' +
    `# ${name}: Home\n\n` +
    '- [[_Campaign|The campaign]]\n' +
    "- [[State]]: the engine's live state (read-only)\n" +
    '- [[Conventions]]: how the records in this vault are written\n\n' +
    `## Vault map\n\n${folders}\n`
  )
}

function campaignNote(name: string, plugins: readonly string[], premise: string): string {
  return (
    `---\ntype: campaign\nname: ${yamlText(name)}\nplugins: [${plugins.join(', ')}]\nstatus: active\n---\n` +
    `# ${name}\n\n` +
    `${PREMISE_HEADING}\n\n${pyStrip(premise) || NO_PREMISE}\n\n` +
    `## The party\n\nSee ${indexLink('Characters')}.\n\n` +
    `## Sessions\n\nSee ${indexLink('Sessions')}.\n`
  )
}

export const CONVENTIONS = `---
type: conventions
---
# Conventions

How the records in this vault are written. The Referee follows these rules, and the owner can change them.

## Folders

- \`Characters/\`: the party, and its dead. \`type: character\`, \`status\` (active, dead), which the engine writes.
- \`NPCs/\`: one note per person. \`type: npc\`, \`status\` (alive, dead, missing, unknown), \`met\` (the session, for example \`Session 001\`), \`location\` (a wikilink), \`disposition\` (friendly, neutral, hostile, unknown).
- \`Locations/\`: one note per place. \`type: location\`, \`status\` (visited, heard-of), \`region\`, \`first-visit\`.
- \`Threads/\`: one note per lead, quest or mystery. \`type: thread\`, \`status\` (open, resolved, abandoned), \`started\`.
- \`Lore & World/\`: one note per god, faction, creature or piece of history. \`type: lore\`, \`first_heard\`.
- \`Sessions/\`: one clean note per session, \`Session NNN - Title.md\`. \`type: session\`, \`session\`.
- \`Sessions/Raw/\`: the engine's raw logs. Read them; never edit them.

## Records

- The note's file name is the record's name, for example \`NPCs/Old Mag.md\`. Start it with YAML frontmatter that has \`name\` and \`type\`, then a \`# Name\` heading.
- Link records by name with wikilinks: \`[[Old Mag]]\`, \`[[Long Hall]]\`. Make a note for every name you link.
- When you make a record, add one line to its folder's \`_index.md\`: \`- [[Name]] - one-line summary\`.
- Write what play established. Keep secrets the player has not found (unfound traps, hidden plans) in the referee folder, not here.

## Engine-written parts

- \`State.md\` and \`Sessions/Raw/\` are written by the engine.
- Each character note has a mechanical block between \`%% engine:begin %%\` and \`%% engine:end %%\`. The engine rewrites it after every action; nobody else edits it.
- Live trackers (HP, AC, slots, torches, rations, coins, position, clocks) stay out of story notes. They live in \`State.md\` and the mechanical block.
`

/** The vault path of the clean note for `session` in `Sessions/` (`Session NNN - Title.md`), or null if it has none yet. */
export function sessionNote(paths: CampaignPaths, session: number): string | null {
  const folder = pyPath(paths.vault, 'Sessions')
  if (!existsSync(folder)) return null
  const prefix = `Session ${pad3(session)}`
  const notes = readdirSync(folder).filter((f) => f.startsWith(prefix) && f.endsWith('.md') && f.length >= prefix.length + 3).sort(byCodePoint)
  return notes[0] !== undefined ? `Sessions/${notes[0]}` : null
}
