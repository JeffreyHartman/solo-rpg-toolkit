/** What the server asks about a path on disk. A path that is missing or cannot be read is no file and no folder. */
import { statSync, type Stats } from 'node:fs'
import { stat as statAsync } from 'node:fs/promises'
import { sep } from 'node:path'

function stat(path: string): Stats | null {
  try {
    return statSync(path)
  } catch {
    return null
  }
}

export function isDir(path: string): boolean {
  return stat(path)?.isDirectory() ?? false
}

export function isFile(path: string): boolean {
  return stat(path)?.isFile() ?? false
}

/** The stat of `path`, or null, read off the event loop, so a drive that does not answer stops no other work. */
export async function statOrNull(path: string): Promise<Stats | null> {
  try {
    return await statAsync(path)
  } catch {
    return null
  }
}

export async function isDirAsync(path: string): Promise<boolean> {
  return (await statOrNull(path))?.isDirectory() ?? false
}

export async function isFileAsync(path: string): Promise<boolean> {
  return (await statOrNull(path))?.isFile() ?? false
}

/** Whether `path` is `folder` or lies under it. Both are resolved paths. */
export function within(folder: string, path: string): boolean {
  return path === folder || path.startsWith(folder.endsWith(sep) ? folder : folder + sep)
}
