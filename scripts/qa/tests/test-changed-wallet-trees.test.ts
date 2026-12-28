import { describe, expect, it } from 'vitest'
import { declaredReads, planTestRun } from '../test-changed.mjs'

// test:changed reads src/wallet/ src/packages/coin-lib/

const ETH = 'src/packages/coin-lib/eth/tests/eth-imports.test.ts'
const BTC = 'src/packages/coin-lib/btc/tests/imports.test.ts'
const KEYS = 'src/packages/coin-lib/keys/tests/imports.test.ts'

describe('the import tests of the wallet', () => {
  const declared = declaredReads()
  /** The tests a change to one file brings, the file itself left out. */
  const brought = (path: string): string[] => {
    const plan = planTestRun([path], () => [], () => declared)
    return plan.mode === 'related' ? plan.files.filter((file) => file !== path) : []
  }

  it('are brought by a change to code in any folder of the wallet, which no import of theirs reaches', () => {
    for (const path of ['src/packages/coin-lib/eth/dns-name.ts', 'src/packages/coin-lib/btc/btc-build.ts', 'src/packages/coin-lib/keys/hd.ts', 'src/packages/coin-lib/sign-payloads/eth-sign.ts']) {
      expect(brought(path), path).toEqual(expect.arrayContaining([ETH, BTC, KEYS]))
    }
  })

  it('include the one of the Ethereum folder for a change to the file it reads outside the wallet', () => {
    expect(brought('src/standards/decoders/hidden-characters.ts')).toContain(ETH)
  })

  it('are left out by a change to code outside what they read', () => {
    for (const test of [ETH, BTC, KEYS]) expect(brought('src/telemetry/consent.ts'), test).not.toContain(test)
  })
})
