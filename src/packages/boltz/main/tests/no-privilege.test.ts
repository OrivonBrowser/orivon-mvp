// test:changed reads src/main/standards/ src/main/integrations/ src/main/integration-host/ src/main/networks/ src/broker/ src/main/preinstalled/
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ROOT, privilegedLines as privilegedLinesOf, sourcesUnder } from '../../../tests/privilege-scan.js'
import type { PrivilegeRule } from '../../../tests/privilege-scan.js'

/**
 * What decides, routes, answers and judges for every row: the standards' router and its providers, the registry, Settings and Health, the integration host, the person's
 * order of networks, the broker, and what adds a package's site at a profile's first start. None of it may know which row is the Boltz node the browser adds, nor name it: the
 * node reaches the router as any added node does, through its row and its declaration. The one place core lists a package is the list of packets.
 */
const FOLDERS = ['src/main/standards', 'src/main/integrations', 'src/main/integration-host', 'src/main/networks', 'src/broker', 'src/main/preinstalled']
const LISTS_PACKETS = (path: string): boolean => path === 'src/main/preinstalled/packets.ts'

/** The Boltz swap route's own row (\`builtin:boltz-swap\`) is another row, which is core's until the facilitators move. */
const NAMES_THE_NODE = /builtin:boltz(?!-)|builtin-boltz|boltz\.orivon\.eth|packages\/boltz/
/** Rows of the type are described by many sources (the model providers, Claude's own row), so a row being built in is no sign of this one: only a name is. */
const NEVER = /(?!)/
const BOLTZ: PrivilegeRule = { names: NAMES_THE_NODE, speaksOf: NEVER, aboutType: NEVER }

const privilegedLines = (text: string, wholeFile = true): readonly string[] => privilegedLinesOf(text, BOLTZ, wholeFile)

describe('the Boltz node the browser adds holds no privilege', () => {
  it('is named by no file of the standards, the registry, Settings, the integration host, the networks, the broker or the first-start install, but the list of packets', () => {
    const files = FOLDERS.flatMap(sourcesUnder).filter((path) => !LISTS_PACKETS(path))
    expect(files.length).toBeGreaterThan(300)
    expect(files).toEqual(expect.arrayContaining(['src/main/standards/hosted-providers.ts', 'src/main/integration-host/channel.ts', 'src/broker/use-contracts.ts', 'src/main/preinstalled/start.ts']))
    const offending = files.flatMap((path) => privilegedLines(readFileSync(join(ROOT, path), 'utf8'), false).map((line) => `${path}: ${line.trim()}`))
    expect(offending).toEqual([])
  })

  it('is named in the list of packets and by no other file of core that reads it', () => {
    const listed = readFileSync(join(ROOT, 'src/main/preinstalled/packets.ts'), 'utf8')
    expect(NAMES_THE_NODE.test(listed)).toBe(true)
    expect(listed.match(/\bBOLTZ_PACKET\b/g)).toHaveLength(2)
  })

  it('leaves the main process with no node, no way out, no row and no test seam of its own', () => {
    for (const path of sourcesUnder('src/main/network-nodes')) expect(/boltz/i.test(readFileSync(join(ROOT, path), 'utf8')), path).toBe(false)
    for (const path of ['src/main/verifier/test-seam.ts', 'src/main/network-nodes/builtins.ts', 'src/main/standards/install-standards.ts', 'src/main/index.ts']) {
      const text = readFileSync(join(ROOT, path), 'utf8')
      expect(/ORIVON_TEST_BOLTZ_URL|boltzTestUrl|NodeSources|mainNodeSources|fetchFor\(BOLTZ/.test(text), path).toBe(false)
    }
  })

  it('finds a line that names the node, an origin, a door or a package, and leaves the swap route and a network node of another kind alone', () => {
    expect(privilegedLines("const row = 'builtin:boltz'", false)).toHaveLength(1)
    expect(privilegedLines("const provider = 'builtin-boltz'", false)).toHaveLength(1)
    expect(privilegedLines("import { BOLTZ_PACKET } from '../../packages/boltz/main/index.js'", false)).toHaveLength(1)
    expect(privilegedLines("const origin = 'https://boltz.orivon.eth'", false)).toHaveLength(1)
    expect(privilegedLines("const route = 'builtin:boltz-swap'", false)).toEqual([])
    expect(privilegedLines("const row = 'builtin:helios'\nif (entry.type === 'network-node' && entry.builtIn) skip()", false)).toEqual([])
  })
})
