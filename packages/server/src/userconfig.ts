/**
 * The harness user config `$XDG_CONFIG_HOME/solo-rpg-toolkit/harness.json`, ported from `userconfig.py`. `campaigns`
 * is the folder of campaigns that `solo-harness serve` opens when it is given no folder. `books` holds the pick and the
 * last import report of each importer of the Books screen (#160).
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { UserConfigError } from './errors.ts'
import { loads, pyDict, pyDumps, pyOSErrorText, pyPath, type PyDict, type PyValue } from './python.ts'

/** `$XDG_CONFIG_HOME/solo-rpg-toolkit/harness.json`, which is `~/.config/solo-rpg-toolkit/harness.json` by default. */
export function configFile(env: Readonly<Record<string, string | undefined>>, home: string): string {
  const xdg = env.XDG_CONFIG_HOME
  return pyPath(xdg ? xdg : pyPath(home, '.config'), 'solo-rpg-toolkit', 'harness.json')
}

/** The campaigns folder saved in `file`, or null when `file` does not exist or saves none. Throws `UserConfigError`. */
export function savedCampaigns(file: string): string | null {
  if (!isFile(file)) return null
  const config = read(file)
  const folder = Object.hasOwn(config, 'campaigns') ? config.campaigns : null
  return typeof folder === 'string' && folder ? pyPath(folder) : null
}

/** Save `folder` as the campaigns folder in `file`, and keep the other keys of `file` when it parses. */
export function saveCampaigns(file: string, folder: string): void {
  saveValue(file, 'campaigns', pyPath(folder))
}

/** The value of `key` in `file`, or null when `file` does not exist, does not parse, or lacks the key. */
export function savedValue(file: string, key: string): PyValue {
  try {
    if (!isFile(file)) return null
    const config = read(file)
    return Object.hasOwn(config, key) ? config[key]! : null
  } catch (error) {
    if (error instanceof UserConfigError) return null
    throw error
  }
}

/** Save `value` under `key` in `file`, and keep the other keys of `file` when it parses. Throws `UserConfigError`. */
export function saveValue(file: string, key: string, value: PyValue): void {
  let config: PyDict
  try {
    config = isFile(file) ? read(file) : pyDict()
  } catch (error) {
    if (!(error instanceof UserConfigError)) throw error
    config = pyDict()
  }
  config[key] = value
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, pyDumps(config, 2) + '\n')
  } catch (error) {
    throw new UserConfigError(`cannot write the harness config ${file}: ${osError(error, file)}`, { cause: error })
  }
}

function isFile(file: string): boolean {
  try {
    return existsSync(file) && statSync(file).isFile()
  } catch {
    return false
  }
}

function read(file: string): PyDict {
  let config: PyValue
  try {
    config = loads(readFileSync(file, 'utf8'))
  } catch (error) {
    throw new UserConfigError(`cannot read the harness config ${file}: ${osError(error, file)}`, { cause: error })
  }
  if (config === null || typeof config !== 'object' || Array.isArray(config)) {
    throw new UserConfigError(`the harness config ${file} must be a JSON object`)
  }
  return config as PyDict
}

/** The text of an `OSError` as Python prints it, or the message of any other error, such as a JSON syntax error. */
function osError(error: unknown, file: string): string {
  const failed = error as NodeJS.ErrnoException
  return failed.code === undefined ? failed.message : pyOSErrorText(error, failed.path ?? file)
}
