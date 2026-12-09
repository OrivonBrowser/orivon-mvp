// test:changed reads src/main/standards/ src/main/integrations/ src/main/integration-host/ src/main/networks/ src/main/verifier/ src/main/wallet/ src/main/payments/ src/main/shell/ src/protocols/verifier-host/ src/broker/ src/main/preinstalled/
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ROOT, privilegedLines as privilegedLinesOf, sourcesUnder } from '../../../tests/privilege-scan.js'
import type { PrivilegeRule } from '../../../tests/privilege-scan.js'

/**
 * What decides, routes, answers, proves and judges for every row, and what draws one: core. None of it may know which row is the Ethereum light client the browser adds, nor name it:
 * the client is a row added from a site's files, and reaches the router as any installed node does, through its row and its declaration, and its answers are proven by its word.
 * The one place core names the package is the list of packets, through the package's door, and the main file that starts what the door lends.
 */
const FOLDERS = ['src/protocols/verifier-host', 'src/main/verifier', 'src/main/standards', 'src/main/integrations', 'src/main/integration-host', 'src/main/wallet', 'src/main/payments', 'src/main/networks', 'src/main/shell', 'src/main/preinstalled', 'src/broker']
const BUILTINS = 'src/main/integrations/builtins/'
const LISTS_THE_PACKETS = 'src/packages/preinstalled.ts'

const NAMES_THE_ROW = /builtin:helios|builtin-ethereum|\bHELIOS_(?:ID|PACKET|NAME|ADDRESS|ORIGIN|DECLARATION\w*)\b|packages\/helios|helios\.orivon\.eth|orivon\.helios/
const HELIOS: PrivilegeRule = { names: NAMES_THE_ROW, speaksOf: /(?!)/, aboutType: /provides:\s*\[[^\]]*(?:ETH|SEPOLIA|HOODI|GNOSIS)_NET_0_|provides\.includes\(['"](?:ETH|SEPOLIA|HOODI|GNOSIS)_NET_0_/ }

const privilegedLines = (text: string, wholeFile = true): readonly string[] => privilegedLinesOf(text, HELIOS, wholeFile)

describe('the Ethereum light client the browser adds holds no privilege', () => {
  it('is named by no file of the router, the registry, the host, the verifier, the wallet, the payments, the networks, the shell or the broker', () => {
    const files = FOLDERS.flatMap(sourcesUnder).filter((path) => !path.startsWith(BUILTINS))
    expect(files.length).toBeGreaterThan(400)
    expect(files).toEqual(expect.arrayContaining(['src/main/standards/hosted-providers.ts', 'src/main/verifier/provider-handles.ts', 'src/protocols/verifier-host/service.ts', 'src/main/preinstalled/start.ts']))
    const offending = files.flatMap((path) => privilegedLines(readFileSync(join(ROOT, path), 'utf8'), false).map((line) => `${path}: ${line.trim()}`))
    expect(offending).toEqual([])
  }, 30_000)

  it('is listed by the one file that lists the packets, through the package\'s door', () => {
    const listed = readFileSync(join(ROOT, LISTS_THE_PACKETS), 'utf8')
    expect(listed).toContain("from './helios/main/index.js'")
    expect(listed).toContain('HELIOS_PACKET')
  })

  it('finds a line that names the row, the door, the origin or the package, and a built-in row of a code of the type, and leaves another node alone', () => {
    expect(privilegedLines("const row = 'builtin:helios'", false)).toHaveLength(1)
    expect(privilegedLines("import { HELIOS_PACKET } from '../../packages/helios/main/index.js'", false)).toHaveLength(1)
    expect(privilegedLines("const origin = 'https://helios.orivon.eth'", false)).toHaveLength(1)
    expect(privilegedLines("if (row.builtIn && row.provides.includes('ETH_NET_0_1')) skip()", false)).toHaveLength(1)
    expect(privilegedLines("if (row.builtIn && row.provides.includes('BTC_NET_0_1')) skip()", false)).toEqual([])
  })
})
