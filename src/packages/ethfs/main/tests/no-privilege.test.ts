// test:changed reads src/protocols/verifier-host/ src/main/verifier/ src/trust/ src/main/marks/ src/main/integrations/ src/main/integration-host/ src/main/standards/registry-providers.ts src/integrations/ src/main/browsing/ src/main/permissions/ src/main/wallet/ src/main/network-nodes/
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ROOT, privilegedLines as privilegedLinesOf, sourcesUnder } from '../../../tests/privilege-scan.js'
import type { PrivilegeRule } from '../../../tests/privilege-scan.js'

/** What serves a page and judges it: none of it may know which row is the one the browser ships, so a file that deals with protocol rows may not mention a row being built in at all. */
const SERVING = ['src/protocols/verifier-host', 'src/main/verifier', 'src/trust', 'src/main/marks']
/**
 * What draws and keeps the person's choices about every row (Settings, Health, the registry's rules), what runs, routes and answers for the rows the person installed (the integration
 * host, the router's list of providers), and the wallet and the nodes the main process runs, which an EthFS file's upload still reaches: each tells built-in rows from installed ones for
 * many types, so only a line that does it for a protocol is refused.
 */
const SETTINGS = ['src/main/integrations', 'src/main/integration-host', 'src/main/wallet', 'src/main/network-nodes']
const SETTINGS_FILES = ['src/main/standards/registry-providers.ts']
/**
 * The files that say what a protocol row is filed under, revoked by, claimed through and capped by: none of them may mention a row being built in at all.
 * They are read as whole files because each is a helper whose lines never say "protocol", so the folder scans above pass over a branch in any of them.
 */
const TRUST_PATH = ['src/integrations/claimed-schemes.ts', 'src/integrations/revocations.ts', 'src/integrations/protocol-scopes.ts', 'src/main/browsing/site-trust.ts', 'src/main/permissions/site-trust-reader.ts']

/** The load row and the package's origin and files. The browser's own EthFS node row, `builtin:ethfs`, is a node the main process runs and no protocol row: it names the node, never the integration. */
const NAMES_THE_ROW = /builtin:load-ethfs|packages\/ethfs|\bETHFS_(?:ROW_ID|ORIGIN|ADDRESS|PACKAGE|DECLARATION\w*)\b|ethfs\.orivon\.(?:invalid|eth)/
const SPEAKS_OF_PROTOCOL_ROWS = /PROTOCOL_0_1|PROTOCOL_CODE|protocolProviderOf|'protocol'|claimedSchemes/
const BRANCHES_ON_BUILT_IN = /\bbuiltIn\b/
const ETHFS: PrivilegeRule = { names: NAMES_THE_ROW, speaksOf: SPEAKS_OF_PROTOCOL_ROWS, aboutType: /protocol/i }

const privilegedLines = (text: string, wholeFile = true, mayNameIt = false): readonly string[] => privilegedLinesOf(text, ETHFS, wholeFile, mayNameIt)

describe('the eth:// integration holds no privilege', () => {
  it('is named by no file on the path a protocol row is filed, revoked, claimed and capped through, and none of them mentions a row being built in', () => {
    const offending = TRUST_PATH.flatMap((path) => readFileSync(join(ROOT, path), 'utf8').split('\n').filter((line) => NAMES_THE_ROW.test(line) || BRANCHES_ON_BUILT_IN.test(line)).map((line) => `${path}: ${line.trim()}`))
    expect(offending).toEqual([])
  })

  it('is named by no file of serving, trust, Settings, the wallet or the nodes, and no file that deals with protocol rows branches on a row being built in', () => {
    const serving = SERVING.flatMap(sourcesUnder)
    const settings = [...SETTINGS.flatMap(sourcesUnder), ...SETTINGS_FILES]
    expect(serving.length).toBeGreaterThan(60)
    expect(settings.length).toBeGreaterThan(60)
    expect(settings).toEqual(expect.arrayContaining(['src/main/integration-host/channel.ts', 'src/main/standards/registry-providers.ts', 'src/main/wallet/sign-plan.ts', 'src/main/network-nodes/builtins.ts']))
    const offending = [
      ...serving.flatMap((path) => privilegedLines(readFileSync(join(ROOT, path), 'utf8')).map((line) => `${path}: ${line.trim()}`)),
      ...settings.flatMap((path) => privilegedLines(readFileSync(join(ROOT, path), 'utf8'), false).map((line) => `${path}: ${line.trim()}`))
    ]
    expect(offending).toEqual([])
  })

  it('finds a file that names the row, and one that branches on a row being built in beside protocol rows', () => {
    expect(privilegedLines("const row = 'builtin:load-ethfs'")).toHaveLength(1)
    expect(privilegedLines("import { ETHFS_PACKET } from '../../packages/ethfs/main/index.js'")).toHaveLength(1)
    expect(privilegedLines("const origin = 'https://ethfs.orivon.eth'")).toHaveLength(1)
    expect(privilegedLines("if (row.type === 'protocol' && row.builtIn) return true")).toHaveLength(1)
    expect(privilegedLines('const answer = PROTOCOL_CODE\nif (entry.builtIn) skip()')).toEqual(['if (entry.builtIn) skip()'])
    expect(privilegedLines('if (entry.builtIn) skip() // no protocol rows here')).toEqual([])
  })

  it('is named by no file that describes the rows the browser ships: the registry holds its row only once the packet is added', () => {
    const describing = sourcesUnder('src/main/integrations/builtins')
    expect(describing.length).toBeGreaterThan(10)
    expect(describing.filter((path) => NAMES_THE_ROW.test(readFileSync(join(ROOT, path), 'utf8')))).toEqual([])
  })
})
