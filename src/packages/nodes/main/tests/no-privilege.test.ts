// test:changed reads src/main/standards/ src/main/integrations/ src/main/integration-host/ src/main/networks/ src/broker/
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ROOT, privilegedLines as privilegedLinesOf, sourcesUnder } from '../../../tests/privilege-scan.js'
import type { PrivilegeRule } from '../../../tests/privilege-scan.js'

/**
 * What decides, routes, answers and judges for every row: the standards' router and its providers, the registry, Settings and Health, the integration host, the person's
 * order of networks and the broker. None of it may know which rows are the Bitcoin node and the prices node the browser ships, nor name them:
 * a node reaches the router as any installed node does, through its row and its declaration.
 */
const FOLDERS = ['src/main/standards', 'src/main/integrations', 'src/main/integration-host', 'src/main/networks', 'src/broker']
/** Where the rows the browser ships are described and seeded: the one place that names them. */
const DESCRIBES_ROWS = (path: string): boolean => path.startsWith('src/main/integrations/builtins/') || path === 'src/main/integrations/seed-builtins.ts'

const NAMES_THE_ROWS = /builtin:esplora|builtin:chainlink-prices|builtin-esplora|builtin-chainlink-prices|nodes\.orivon\.invalid|packages\/nodes|\b(?:BITCOIN|PRICES)_(?:ROW_ID|DECLARATION\w*)\b|\bNODES_(?:ORIGIN|SHIPPED|DECLARATIONS)\b|embeddedNodes/
/** Rows of the type are described by many sources (the model providers, Claude's own row), so a row being built in is no sign of these two: only a name is. */
const NEVER = /(?!)/
const NODES: PrivilegeRule = { names: NAMES_THE_ROWS, speaksOf: NEVER, aboutType: NEVER }

const privilegedLines = (text: string, wholeFile = true): readonly string[] => privilegedLinesOf(text, NODES, wholeFile)

describe('the built-in Bitcoin and prices nodes hold no privilege', () => {
  it('are named by no file of the standards, the registry, Settings, the integration host, the networks or the broker, outside the folder that describes the rows', () => {
    const files = FOLDERS.flatMap(sourcesUnder).filter((path) => !DESCRIBES_ROWS(path))
    expect(files.length).toBeGreaterThan(300)
    expect(files).toEqual(expect.arrayContaining(['src/main/standards/hosted-providers.ts', 'src/main/integration-host/channel.ts', 'src/broker/use-contracts.ts']))
    const offending = files.flatMap((path) => privilegedLines(readFileSync(join(ROOT, path), 'utf8'), false).map((line) => `${path}: ${line.trim()}`))
    expect(offending).toEqual([])
  })

  it('are named, with the rest of the shipped rows, in the folders that describe them and read the list of shipped integrations: nowhere else of core', () => {
    const described = readFileSync(join(ROOT, 'src/main/integrations/builtins/nodes.ts'), 'utf8')
    expect(NAMES_THE_ROWS.test(described)).toBe(true)
    const listed = readFileSync(join(ROOT, 'src/main/integrations/builtins/shipped.ts'), 'utf8')
    expect(NAMES_THE_ROWS.test(listed)).toBe(true)
    for (const reader of ['src/main/integration-host/integration-host-subsystem.ts', 'src/main/install/integration-install-subsystem.ts']) {
      const text = readFileSync(join(ROOT, reader), 'utf8')
      expect(NAMES_THE_ROWS.test(text), reader).toBe(false)
      expect(text, reader).toContain('SHIPPED_INTEGRATIONS')
    }
  })

  it('finds a line that names a row, an origin, a door or a package, and leaves a network node of another kind alone', () => {
    expect(privilegedLines("const row = 'builtin:esplora'", false)).toHaveLength(1)
    expect(privilegedLines("const row = 'builtin:chainlink-prices'", false)).toHaveLength(1)
    expect(privilegedLines("import { BITCOIN_ROW_ID } from '../../packages/nodes/main/index.js'", false)).toHaveLength(1)
    expect(privilegedLines("const origin = 'https://nodes.orivon.invalid'", false)).toHaveLength(1)
    expect(privilegedLines("const row = 'builtin:helios'\nif (entry.type === 'network-node' && entry.builtIn) skip()", false)).toEqual([])
  })
})
