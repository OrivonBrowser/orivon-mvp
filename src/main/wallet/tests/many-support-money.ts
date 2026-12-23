// The money of the Ethereum Crypto as core asks it (the package's rules behind the checked client), over a node a test answers: what numbers a transaction's place.
import { coinRequires } from '../../../wallet/crypto.js'
import { rulesOver } from '../../../packages/wallet/eth/tests/read-support.js'
import { createCryptoMoney } from '../crypto-money.js'
import type { CryptoMoney } from '../crypto-money.js'

export function ethMoneyOver (read: (fn: string, args: readonly unknown[]) => unknown, strike: (reason: string) => void = () => {}): CryptoMoney {
  const rules = rulesOver(read)
  return createCryptoMoney({
    code: 'ETH_0_1',
    by: { id: 'fixture-crypto', name: 'Fixture coin' },
    requires: coinRequires('ETH_0_1'),
    call: async (fn, args) => await (rules as unknown as (name: string, ...given: unknown[]) => Promise<unknown>)(fn, ...args),
    strike
  })
}
