/**
 * The browse dialog of the Books screen, ported from `browse.py`: one folder of the server's disk, as the names of its
 * folders and PDFs.
 *
 * The path comes from the network. A listing holds names only, never file content, and it reads no file. The listing
 * uses the async file calls of Node, so a drive that stopped answering blocks no other message.
 */
import { opendir, stat } from 'node:fs/promises'
import { isPdfName, parentOf } from './books.ts'
import { BookError } from './errors.ts'
import { byCodePoint, pyCasefold, pyNormpath, pyPath, pyStrerror, pyStrip } from './python.ts'

/** The most entries that one listing sends. A larger folder is cut, and the listing says so. */
export const LIST_LIMIT = 2000

export interface Listing {
  path: string
  parent: string | null
  folders: string[]
  pdfs: string[]
  truncated: boolean
}

/**
 * `{path, parent, folders, pdfs, truncated}` for the folder `path`: an absolute path, `~/...`, or empty for `home`.
 *
 * Hidden names and broken symlinks are left out, and a symlink to a folder lists as a folder. The listing is cut in the
 * order that the file system gives, as `os.scandir` reads it. Throws `BookError` for a relative path, a path that is
 * no folder, or a folder the server cannot read. A file and a missing path get the same answer, so the dialog never
 * tells whether a file that is no PDF exists.
 */
export async function listFolder(path: string, home: string, limit = LIST_LIMIT): Promise<Listing> {
  const folder = absolute(pyStrip(path), home)
  if (!(await isDirectory(folder))) throw new BookError(`No folder at ${folder}.`)
  const folders: string[] = []
  const pdfs: string[] = []
  let truncated = false
  try {
    const entries = await opendir(folder)
    for await (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      if (folders.length + pdfs.length >= limit) {
        truncated = true
        break
      }
      const full = pyPath(folder, entry.name)
      if (entry.isDirectory() || (entry.isSymbolicLink() && (await isDirectory(full)))) folders.push(entry.name)
      else if (isPdfName(entry.name) && (entry.isFile() || (entry.isSymbolicLink() && (await isRegular(full))))) pdfs.push(entry.name)
    }
  } catch (error) {
    if (error instanceof BookError) throw error
    throw new BookError(`Cannot read ${folder}: ${pyStrerror(error)}.`, { cause: error })
  }
  const parent = parentOf(folder)
  return {
    path: folder,
    parent: parent !== folder ? parent : null,
    folders: byCasefold(folders),
    pdfs: byCasefold(pdfs),
    truncated,
  }
}

/** `sorted(names, key=str.casefold)`: a stable sort on the casefolded names, by code point. */
export function byCasefold(names: string[]): string[] {
  return names.map((name) => [pyCasefold(name), name] as const).sort((a, b) => byCodePoint(a[0], b[0])).map(([, name]) => name)
}

function absolute(text: string, home: string): string {
  if (text === '' || text === '~') return pyPath(home)
  if (text.startsWith('~/')) return pyPath(pyNormpath(pyPath(home, text.slice(2))))
  if (!text.startsWith('/')) throw new BookError(`Type a full path, starting with / or ~/: ${text}`)
  return pyPath(pyNormpath(text))
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

async function isRegular(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}
