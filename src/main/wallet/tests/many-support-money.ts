// The money of the Ethereum Crypto as core asks it (the package's rules behind the checked client), over a node a test answers: what numbers a transaction's place.
import { coinRequires } from '../../../wallet/crypto.js'
import { moneyOver } from '../../../packages/wallet/eth/money/tests/support.js'
import type { Answer } from '../../../packages/wallet/eth/money/tests/support.js'
import { createCryptoMoney } from '../crypto-money.js'
import type { CryptoMoney } from '../crypto-money.js'

export function ethMoneyOver (read: (fn: string, args: readonly unknown[]) => unknown, strike: (reason: string) => void = () => {}): CryptoMoney {
  // Asked with proof, the node answers `{ value, proven }`, as the router hands a Crypto one that checked its answer.
  const answers = new Proxy<Record<string, Answer>>({}, { get: (_target, fn) => (args: readonly unknown[]) => read(String(fn), args) })
  const rules = moneyOver({ proves: true, unchecked: new Set(), missing: new Set(), of: {}, calls: [], answers })
  return createCryptoMoney({
    code: 'ETH_0_1',
    by: { id: 'fixture-crypto', name: 'Fixture coin' },
    requires: coinRequires('ETH_0_1'),
    call: async (fn, args) => await rules(fn, ...args),
    strike
  })
}
