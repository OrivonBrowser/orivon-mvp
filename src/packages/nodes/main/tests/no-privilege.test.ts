// test:changed reads src/main/ src/broker/ src/integrations/ src/protocols/ src/renderer/ src/trust/ src/wallet/
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ROOT, privilegedLines as privilegedLinesOf, sourcesUnder } from '../../../tests/privilege-scan.js'
import type { PrivilegeRule } from '../../../tests/privilege-scan.js'

/**
 * What decides, routes, answers and judges for every row, and what draws one: all of core's code. None of it may know which rows are the Bitcoin node and the prices node
 * this build pre-installs, nor name them: the nodes are rows added from a site's files, and reach the router as any installed node does, through their rows and
 * declarations. The one core file that names the package is the list of the packets the build pre-installs.
 */
const FOLDERS = ['src/main', 'src/broker', 'src/integrations', 'src/protocols', 'src/renderer', 'src/trust', 'src/wallet']
const LISTS_THE_PACKETS = 'src/main/preinstalled/packets.ts'

const NAMES_THE_ROWS = /builtin:esplora|builtin:chainlink-prices|builtin-esplora|builtin-chainlink-prices|nodes\.orivon\.(?:invalid|eth)|packages\/nodes|\b(?:BITCOIN|PRICES)_(?:ROW_ID|DECLARATION\w*)\b|\bNODES_(?:ORIGIN|SHIPPED|DECLARATIONS|PACKET|ADDRESS)\b|embeddedNodes/
/** Rows of the type are described by many sources (the model providers, Claude's own row), so a row being built in is no sign of these two: only a name is. */
const NEVER = /(?!)/
const NODES: PrivilegeRule = { names: NAMES_THE_ROWS, speaksOf: NEVER, aboutType: NEVER }

const privilegedLines = (text: string, wholeFile = true): readonly string[] => privilegedLinesOf(text, NODES, wholeFile)

describe('the Bitcoin and prices nodes this build pre-installs hold no privilege', () => {
  it('are named by no file of core, but the list of the packets the build pre-installs', () => {
    const files = FOLDERS.flatMap(sourcesUnder).filter((path) => path !== LISTS_THE_PACKETS)
    expect(files.length).toBeGreaterThan(1000)
    expect(files).toEqual(expect.arrayContaining(['src/main/standards/hosted-providers.ts', 'src/main/integration-host/channel.ts', 'src/broker/use-contracts.ts', 'src/main/integrations/builtins/index.ts']))
    const offending = files.flatMap((path) => privilegedLines(readFileSync(join(ROOT, path), 'utf8'), false).map((line) => `${path}: ${line.trim()}`))
    expect(offending).toEqual([])
  }, 30_000)

  it('are listed by the one file that lists the packets, through the package\'s door', () => {
    const listed = readFileSync(join(ROOT, LISTS_THE_PACKETS), 'utf8')
    expect(listed).toContain("from '../../packages/nodes/main/index.js'")
    expect(listed).toContain('NODES_PACKET')
  })

  it('finds a line that names a row, an origin, a door or a package, and leaves a network node of another kind alone', () => {
    expect(privilegedLines("const row = 'builtin:esplora'", false)).toHaveLength(1)
    expect(privilegedLines("const row = 'builtin:chainlink-prices'", false)).toHaveLength(1)
    expect(privilegedLines("import { NODES_PACKET } from '../../packages/nodes/main/index.js'", false)).toHaveLength(1)
    expect(privilegedLines("const origin = 'https://nodes.orivon.invalid'", false)).toHaveLength(1)
    expect(privilegedLines("const origin = 'https://nodes.orivon.eth'", false)).toHaveLength(1)
    expect(privilegedLines("const row = 'builtin:helios'\nif (entry.type === 'network-node' && entry.builtIn) skip()", false)).toEqual([])
  })
})
