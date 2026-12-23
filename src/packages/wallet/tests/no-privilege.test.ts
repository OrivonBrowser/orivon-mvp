// test:changed reads src/main/ src/broker/ src/preload/ src/renderer/ src/integrations/ src/loader/ src/trust/
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ROOT, sourcesUnder } from '../../tests/privilege-scan.js'

/**
 * What names the wallet package, its packet, its address or its principal in a file of core. Core holds an installed Account as it holds any other: the package gets no row, no branch and no list of its own
 * in it. The one file that names it is the list of packets, which sits with the packages and imports the package's listing from its door. The package name `orivon.wallet` is not in the pattern.
 */
const NAMES_THE_PACKAGE = /packages\/wallet\b|\bWALLET_PACKET\b|wallet\.orivon\.eth|integration:https:\/\/wallet\.orivon/i
const CORE = ['src/main', 'src/broker', 'src/preload', 'src/renderer', 'src/integrations', 'src/loader', 'src/trust', 'src/standards', 'src/wallet', 'src/packages/coin-lib', 'src/shared', 'src/protocols', 'src/payments']
/** The list a build names its packets in: it lives with the packages, so the scan of core never reads it, and its one line for the package is the only place the package is named outside its folder. */
const LIST_OF_PACKETS = 'src/packages/preinstalled.ts'

describe('the wallet package holds no privilege in core', () => {
  const files = CORE.flatMap(sourcesUnder)

  it('is named by no file of core', () => {
    expect(files.length).toBeGreaterThan(1500)
    expect(files).not.toContain(LIST_OF_PACKETS)
    const offending = files.flatMap((path) => readFileSync(join(ROOT, path), 'utf8').split('\n').filter((line) => NAMES_THE_PACKAGE.test(line)).map((line) => `${path}: ${line.trim()}`))
    expect(offending).toEqual([])
  })

  it('is in the list of packets in this build, by its door, in one import and one entry', () => {
    const list = readFileSync(join(ROOT, LIST_OF_PACKETS), 'utf8')
    expect(list).toContain("import { WALLET_PACKET } from './wallet/main/index.js'")
    expect(list.match(/\bWALLET_PACKET\b/g)).toHaveLength(2)
  })

  it('finds a file that names the package by its folder, its listing, its address or its principal', () => {
    for (const line of ["import { WALLET_PACKET } from '../../packages/wallet/main/index.js'", "const origin = 'https://wallet.orivon.eth'", "const who = 'integration:https://wallet.orivon.eth#account'"]) expect(NAMES_THE_PACKAGE.test(line), line).toBe(true)
    for (const line of ["const wallet = 'orivon.walletconnect'", 'const accountId = 1', "import { x } from '../wallet/account.js'", "const page = 'orivon://wallet'"]) expect(NAMES_THE_PACKAGE.test(line), line).toBe(false)
  })
})
