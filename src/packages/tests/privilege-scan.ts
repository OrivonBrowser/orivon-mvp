// What the no-privilege test of every built-in package reads core with: the files under a folder of src/, and the lines of a file that name the package's row or that
// branch on a row being built in where the file deals with the package's type. A package's test says what names its row and what its type is; this finds the lines.
import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The root of the repository. */
export const ROOT = fileURLToPath(new URL('../../../', import.meta.url))

/** What a package's row is called in core, and what marks a file or a line as dealing with its type. */
export interface PrivilegeRule {
  /** A line that names the row the package ships: its id, its door's names, its origin. */
  readonly names: RegExp
  /** A line that shows a whole file deals with rows of the package's type. */
  readonly speaksOf: RegExp
  /** A line that names the package's type. */
  readonly aboutType: RegExp
}

const BRANCHES_ON_BUILT_IN = /\bbuiltIn\b/

/**
 * The lines of `text` that name the row the browser ships (unless `mayNameIt`), or that mention a row being built in where the file deals with the type (`wholeFile`)
 * or on the line that names the type.
 */
export function privilegedLines (text: string, rule: PrivilegeRule, wholeFile = true, mayNameIt = false): readonly string[] {
  const dealsWithType = wholeFile ? rule.speaksOf.test(text) : false
  return text.split('\n').filter((line) => (!mayNameIt && rule.names.test(line)) || (BRANCHES_ON_BUILT_IN.test(line) && (dealsWithType || (!wholeFile && rule.aboutType.test(line)))))
}

/** Every source file under `folder` (a path from the root), tests and `node_modules` left out. */
export function sourcesUnder (folder: string): string[] {
  const found: string[] = []
  for (const name of readdirSync(join(ROOT, folder))) {
    const path = `${folder}/${name}`
    if (name === 'tests' || name === 'node_modules') continue
    if (statSync(join(ROOT, path)).isDirectory()) found.push(...sourcesUnder(path))
    else if (name.endsWith('.ts') && !name.endsWith('.test.ts')) found.push(path)
  }
  return found
}
