// test:changed reads src/main/standards/ src/main/integrations/ src/main/integration-host/ src/main/networks/ src/broker/
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ROOT, privilegedLines as privilegedLinesOf, sourcesUnder } from '../../../tests/privilege-scan.js'
import type { PrivilegeRule } from '../../../tests/privilege-scan.js'

/**
 * What decides, routes, answers and judges for every row: the standards' router and its providers, the registry, Settings and Health, the integration host, the person's
 * order of networks and the broker. None of it may know which row is the THORNode node the browser ships, nor name it: the node reaches the router as any installed
 * node does, through its row and its declaration.
 */
const FOLDERS = ['src/main/standards', 'src/main/integrations', 'src/main/integration-host', 'src/main/networks', 'src/broker']
/** Where the rows the browser ships are described and seeded: the one place that names them. */
const DESCRIBES_ROWS = (path: string): boolean => path.startsWith('src/main/integrations/builtins/') || path === 'src/main/integrations/seed-builtins.ts'

const NAMES_THE_ROW = /builtin:thornode|builtin-thornode|thorchain\.orivon\.invalid|packages\/thorchain|\bTHORNODE_(?:ROW_ID|DECLARATION\w*)\b|\bTHORCHAIN_(?:ORIGIN|SHIPPED)\b|embeddedThorchain/
/** Rows of the type are described by many sources (the model providers, Claude's own row), so a row being built in is no sign of this one: only a name is. */
const NEVER = /(?!)/
const THORNODE: PrivilegeRule = { names: NAMES_THE_ROW, speaksOf: NEVER, aboutType: NEVER }

const privilegedLines = (text: string, wholeFile = true): readonly string[] => privilegedLinesOf(text, THORNODE, wholeFile)

describe('the built-in THORChain node holds no privilege', () => {
  it('is named by no file of the standards, the registry, Settings, the integration host, the networks or the broker, outside the folder that describes the rows', () => {
    const files = FOLDERS.flatMap(sourcesUnder).filter((path) => !DESCRIBES_ROWS(path))
    expect(files.length).toBeGreaterThan(300)
    expect(files).toEqual(expect.arrayContaining(['src/main/standards/hosted-providers.ts', 'src/main/integration-host/channel.ts', 'src/broker/use-contracts.ts']))
    const offending = files.flatMap((path) => privilegedLines(readFileSync(join(ROOT, path), 'utf8'), false).map((line) => `${path}: ${line.trim()}`))
    expect(offending).toEqual([])
  })

  it('is named, with the rest of the shipped rows, in the folders that describe them and read the list of shipped integrations: nowhere else of core', () => {
    const described = readFileSync(join(ROOT, 'src/main/integrations/builtins/packaged-nodes.ts'), 'utf8')
    expect(NAMES_THE_ROW.test(described)).toBe(true)
    // The list of every shipped integration reads the packaged nodes' entries and names none.
    const listed = readFileSync(join(ROOT, 'src/main/integrations/builtins/shipped.ts'), 'utf8')
    expect(NAMES_THE_ROW.test(listed)).toBe(false)
    expect(listed).toContain('PACKAGED_NODES_SHIPPED')
    for (const reader of ['src/main/integration-host/integration-host-subsystem.ts', 'src/main/install/integration-install-subsystem.ts']) {
      const text = readFileSync(join(ROOT, reader), 'utf8')
      expect(NAMES_THE_ROW.test(text), reader).toBe(false)
      expect(text, reader).toContain('SHIPPED_INTEGRATIONS')
    }
  })

  it('keeps no strike kind, no node report and no test seam of its own in the nodes of the main process', () => {
    for (const path of ['src/main/network-nodes/node-conditions.ts', 'src/integrations/strikes.ts', 'src/main/verifier/test-seam.ts']) {
      const text = readFileSync(join(ROOT, path), 'utf8')
      expect(/differed|agreed\(|vaultsOf|'disagreement'|thornodeTestUrls|ORIVON_TEST_THORNODE_URL/.test(text), path).toBe(false)
    }
  })

  it('finds a line that names a row, an origin, a door or a package, and leaves a network node of another kind alone', () => {
    expect(privilegedLines("const row = 'builtin:thornode'", false)).toHaveLength(1)
    expect(privilegedLines("const provider = 'builtin-thornode'", false)).toHaveLength(1)
    expect(privilegedLines("import { THORNODE_ROW_ID } from '../../packages/thorchain/main/index.js'", false)).toHaveLength(1)
    expect(privilegedLines("const origin = 'https://thorchain.orivon.invalid'", false)).toHaveLength(1)
    expect(privilegedLines("const row = 'builtin:helios'\nif (entry.type === 'network-node' && entry.builtIn) skip()", false)).toEqual([])
  })
})
