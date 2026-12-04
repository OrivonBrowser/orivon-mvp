// test:changed reads src/main/ src/broker/ src/preload/ src/renderer/ src/integrations/ src/loader/ src/trust/
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ROOT, sourcesUnder } from '../../tests/privilege-scan.js'

/**
 * What names the wallet package, its packet, its address or its principal in a file of core. Core holds an installed Account as it holds any other: the package gets no row, no branch and no list of its own
 * in it. The one file that may name it is the list of packets, which imports the package's listing from its door. The package name `orivon.wallet` is left out: core's own table of packages groups the
 * built-in wallet rows under it until the built-in Account is deleted, and the browser lets a packet and that table hold one name as one card.
 */
const NAMES_THE_PACKAGE = /packages\/wallet\b|\bWALLET_PACKET\b|wallet\.orivon\.eth|integration:https:\/\/wallet\.orivon/i
const CORE = ['src/main', 'src/broker', 'src/preload', 'src/renderer', 'src/integrations', 'src/loader', 'src/trust', 'src/standards', 'src/wallet', 'src/shared', 'src/protocols', 'src/payments']
/** The list a build names its packets in: its one line for the package is the only place the browser's code may name it. */
const LIST_OF_PACKETS = 'src/packages/preinstalled.ts'

describe('the wallet package holds no privilege in core', () => {
  const files = CORE.flatMap(sourcesUnder)

  it('is named by no file of core, and the list of packets is not one of them', () => {
    expect(files.length).toBeGreaterThan(1500)
    expect(files).not.toContain(LIST_OF_PACKETS)
    const offending = files.flatMap((path) => readFileSync(join(ROOT, path), 'utf8').split('\n').filter((line) => NAMES_THE_PACKAGE.test(line)).map((line) => `${path}: ${line.trim()}`))
    expect(offending).toEqual([])
  })

  it('is in the list of packets in this build by its Address lists alone: the Account is added by the test seam', () => {
    const text = readFileSync(join(ROOT, LIST_OF_PACKETS), 'utf8')
    expect(text).toMatch(/\bWALLET_PREINSTALLED\b/)
    expect(text).not.toMatch(/\bWALLET_PACKET\b/)
  })

  it('finds a file that names the package by its folder, its listing, its address or its principal', () => {
    for (const line of ["import { WALLET_PACKET } from '../../packages/wallet/main/index.js'", "const origin = 'https://wallet.orivon.eth'", "const who = 'integration:https://wallet.orivon.eth#account'"]) expect(NAMES_THE_PACKAGE.test(line), line).toBe(true)
    for (const line of ["const wallet = 'orivon.walletconnect'", 'const accountId = 1', "import { x } from '../wallet/account.js'", "const page = 'orivon://wallet'"]) expect(NAMES_THE_PACKAGE.test(line), line).toBe(false)
  })
})
