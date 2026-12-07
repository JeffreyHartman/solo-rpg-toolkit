/** Finds the git work tree that holds a folder, so an importer never writes book text into a repository. */
import { existsSync } from 'node:fs'
import { dirname } from 'node:path'
import { pyResolve } from './python.ts'

/** The nearest folder at or above `folder` that holds `.git`, or null. */
export function gitWorkTree(folder: string): string | null {
  for (let path = pyResolve(folder); ; path = dirname(path)) {
    if (existsSync(`${path === '/' ? '' : path}/.git`)) return path
    if (path === '/') return null
  }
}
