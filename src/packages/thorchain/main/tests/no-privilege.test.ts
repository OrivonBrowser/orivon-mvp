// test:changed reads src/main/ src/broker/ src/integrations/ src/protocols/ src/renderer/ src/trust/ src/wallet/ src/packages/coin-lib/
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ROOT, privilegedLines as privilegedLinesOf, sourcesUnder } from '../../../tests/privilege-scan.js'
import type { PrivilegeRule } from '../../../tests/privilege-scan.js'

/**
 * What decides, routes, answers and judges for every row, and what draws one: all of core's code. None of it may know which row is the THORNode node this build pre-installs, nor name
 * it: the node is a row added from a site's files, and reaches the router as any installed node does, through its row and its declaration. No file of core names the package: the list
 * of the packets the build pre-installs is in `src/packages/`.
 */
const FOLDERS = ['src/main', 'src/broker', 'src/integrations', 'src/protocols', 'src/renderer', 'src/trust', 'src/wallet', 'src/packages/coin-lib']
const LISTS_THE_PACKETS = 'src/packages/preinstalled.ts'

const NAMES_THE_ROW = /builtin:thornode|builtin-thornode|thorchain\.orivon\.(?:invalid|eth)|packages\/thorchain|\bTHORNODE_(?:ROW_ID|DECLARATION\w*)\b|\bTHORCHAIN_(?:PACKET|ADDRESS|SHIPPED)\b|embeddedThorchain/
/** Rows of the type are described by many sources (the model providers, Claude's own row), so a row being built in is no sign of this one: only a name is. */
const NEVER = /(?!)/
const THORNODE: PrivilegeRule = { names: NAMES_THE_ROW, speaksOf: NEVER, aboutType: NEVER }

const privilegedLines = (text: string, wholeFile = true): readonly string[] => privilegedLinesOf(text, THORNODE, wholeFile)

describe('the THORNode node this build pre-installs holds no privilege', () => {
  it('is named by no file of core', () => {
    const files = FOLDERS.flatMap(sourcesUnder)
    expect(files.length).toBeGreaterThan(1000)
    expect(files).toEqual(expect.arrayContaining(['src/main/standards/hosted-providers.ts', 'src/main/integration-host/channel.ts', 'src/broker/use-contracts.ts', 'src/main/integrations/builtins/index.ts']))
    const offending = files.flatMap((path) => privilegedLines(readFileSync(join(ROOT, path), 'utf8'), false).map((line) => `${path}: ${line.trim()}`))
    expect(offending).toEqual([])
  }, 30_000)

  it('is listed by the one file that lists the packets, through the package\'s door', () => {
    const listed = readFileSync(join(ROOT, LISTS_THE_PACKETS), 'utf8')
    expect(listed).toContain("from './thorchain/main/index.js'")
    expect(listed).toContain('THORCHAIN_PACKET')
  })

  it('seeds no grant at a start and starts no host from an embedded bundle in the install or the integration host, and leaves no list of shipped integrations: only the agent is served that way', () => {
    for (const reader of ['src/main/integration-host/integration-host-subsystem.ts', 'src/main/install/integration-install-subsystem.ts']) {
      const text = readFileSync(join(ROOT, reader), 'utf8')
      expect(/SHIPPED_INTEGRATIONS|seedShippedGrant|shippedSpecOf/.test(text), reader).toBe(false)
    }
    const served = sourcesUnder('src/main/shipped-bundle').map((path) => path.slice(path.lastIndexOf('/') + 1))
    expect(served).not.toEqual(expect.arrayContaining(['grants.ts']))
    expect(served).not.toEqual(expect.arrayContaining(['shipped.ts']))
  })

  it('keeps no strike kind, no node report and no test seam of its own in the core of the main process', () => {
    for (const path of ['src/integrations/strikes.ts', 'src/main/verifier/test-seam.ts']) {
      const text = readFileSync(join(ROOT, path), 'utf8')
      expect(/differed|agreed\(|vaultsOf|'disagreement'|thornodeTestUrls|ORIVON_TEST_THORNODE_URL/.test(text), path).toBe(false)
    }
  })

  it('finds a line that names a row, an origin, a door or a package, and leaves a network node of another kind alone', () => {
    expect(privilegedLines("const row = 'builtin:thornode'", false)).toHaveLength(1)
    expect(privilegedLines("const provider = 'builtin-thornode'", false)).toHaveLength(1)
    expect(privilegedLines("import { THORCHAIN_PACKET } from '../../packages/thorchain/main/index.js'", false)).toHaveLength(1)
    expect(privilegedLines("const origin = 'https://thorchain.orivon.invalid'", false)).toHaveLength(1)
    expect(privilegedLines("const origin = 'https://thorchain.orivon.eth'", false)).toHaveLength(1)
    expect(privilegedLines("const row = 'builtin:helios'\nif (entry.type === 'network-node' && entry.builtIn) skip()", false)).toEqual([])
  })
})
