// test:changed reads src/main/extensions/ src/main/integrations/ src/renderer/
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('../../../../../', import.meta.url))

/** What installs, lists, switches and draws extensions, and what groups the rows under packages: none of it may know which extension the browser carries. */
const CORE = ['src/main/extensions', 'src/main/integrations', 'src/renderer']
/** The extension's release id, the row id the browser once gave it, and its name in any case or spelling. */
const NAMES_THE_EXTENSION = /ublock|fkgkibajhfbepljeaefdnfnegdcjomkh/i

/** The lines of `text` that name the extension the package carries. */
export function namingLines (text: string): readonly string[] {
  return text.split('\n').filter((line) => NAMES_THE_EXTENSION.test(line))
}

function sourcesUnder (folder: string): string[] {
  const found: string[] = []
  for (const name of readdirSync(join(ROOT, folder))) {
    const path = `${folder}/${name}`
    if (name === 'tests' || name === 'node_modules') continue
    if (statSync(join(ROOT, path)).isDirectory()) found.push(...sourcesUnder(path))
    else if (name.endsWith('.ts') && !name.endsWith('.test.ts')) found.push(path)
  }
  return found
}

describe('the extension the Default Extensions package carries holds no privilege', () => {
  it('is named by no source file of the extensions, of the integrations or of the renderer', () => {
    const files = CORE.flatMap(sourcesUnder)
    expect(files.length).toBeGreaterThan(300)
    expect(files).toEqual(expect.arrayContaining(['src/main/extensions/install-runner.ts', 'src/main/integrations/packages.ts', 'src/renderer/pages/integrations/types/extensions/views/list.ts']))
    const offending = files.flatMap((path) => namingLines(readFileSync(join(ROOT, path), 'utf8')).map((line) => `${path}: ${line.trim()}`))
    expect(offending).toEqual([])
  })

  it('finds a line that names the extension by its name, its release id or the row it once had', () => {
    expect(namingLines("const row = 'builtin:ublock'")).toHaveLength(1)
    expect(namingLines("const id = 'fkgkibajhfbepljeaefdnfnegdcjomkh'")).toHaveLength(1)
    expect(namingLines('// uBlock Origin keeps its row')).toHaveLength(1)
    expect(namingLines('const blocker = extension.name')).toEqual([])
  })

  it('is named by the package that carries it', () => {
    expect(namingLines(readFileSync(join(ROOT, 'src/packages/extensions/integration/declaration.ts'), 'utf8')).length).toBeGreaterThan(0)
  })
})
