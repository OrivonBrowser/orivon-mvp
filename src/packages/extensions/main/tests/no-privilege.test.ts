// test:changed reads src/main/extensions/ src/main/integrations/ src/renderer/
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ROOT, privilegedLines as privilegedLinesOf, sourcesUnder } from '../../../tests/privilege-scan.js'
import type { PrivilegeRule } from '../../../tests/privilege-scan.js'

/** What installs, lists, switches and draws extensions, and what groups the rows under packages: none of it may know which extension the browser carries. */
const CORE = ['src/main/extensions', 'src/main/integrations', 'src/renderer']
/** The extension's release id, the row id the browser once gave it, and its name in any case or spelling. */
const NAMES_THE_EXTENSION = /ublock|fkgkibajhfbepljeaefdnfnegdcjomkh/i
/** The extension has no row of its own to branch on, so only a line that names it counts: no line shows a file deals with its type. */
const NEVER = /(?!)/
const EXTENSIONS: PrivilegeRule = { names: NAMES_THE_EXTENSION, speaksOf: NEVER, aboutType: NEVER }

const privilegedLines = (text: string): readonly string[] => privilegedLinesOf(text, EXTENSIONS)

describe('the extension the Default Extensions package carries holds no privilege', () => {
  it('is named by no source file of the extensions, of the integrations or of the renderer', () => {
    const files = CORE.flatMap(sourcesUnder)
    expect(files.length).toBeGreaterThan(300)
    expect(files).toEqual(expect.arrayContaining(['src/main/extensions/install-runner.ts', 'src/main/integrations/packages.ts', 'src/renderer/pages/integrations/types/extensions/views/list.ts']))
    const offending = files.flatMap((path) => privilegedLines(readFileSync(join(ROOT, path), 'utf8')).map((line) => `${path}: ${line.trim()}`))
    expect(offending).toEqual([])
  })

  it('finds a line that names the extension by its name, its release id or the row it once had', () => {
    expect(privilegedLines("const row = 'builtin:ublock'")).toHaveLength(1)
    expect(privilegedLines("const id = 'fkgkibajhfbepljeaefdnfnegdcjomkh'")).toHaveLength(1)
    expect(privilegedLines('// uBlock Origin keeps its row')).toHaveLength(1)
    expect(privilegedLines('const blocker = extension.name')).toEqual([])
    expect(privilegedLines('if (entry.builtIn) hide()')).toEqual([])
  })

  it('is named by the package that carries it', () => {
    expect(privilegedLines(readFileSync(join(ROOT, 'src/packages/extensions/integration/declaration.ts'), 'utf8')).length).toBeGreaterThan(0)
  })
})
