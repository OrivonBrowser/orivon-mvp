import { describe, expect, it } from 'vitest'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { describeBuiltins } from '../../integrations/builtins/index.js'
import { createPasswordsProvider } from '../../passwords/passwords-provider.js'
import { createWalletProviders } from '../../wallet/crypto-provider.js'
import { WALLET_PROVIDER_BY_CODE } from '../../wallet/builtins.js'
import type { CodeProvider } from '../standard-router.js'

/** Every provider the browser ships that answers for a row of the registry. None is called: only the name each one gives itself is read. */
function rowProviders (): readonly CodeProvider[] {
  const unused = {} as never
  return [
    createPasswordsProvider({ env: unused, accounts: async () => [] })
  ]
}

/** Every provider the browser ships that answers for no row: the wallet's, for the active Crypto of a code. */
function otherProviders (): readonly CodeProvider[] {
  // The wallet's providers read the sheet's decoder when they are made.
  const walletDeps = { flow: { decode: () => undefined } } as never
  return [
    ...createWalletProviders(walletDeps)
  ]
}

const rows = describeBuiltins({ modules: OFFICIAL_MODULES })

/** The built-in rows that name the provider answering for them, each with that provider's id. */
const bound = rows.flatMap((row) => row.provider === undefined ? [] : [[row.id, row.provider] as const])

describe('the name of a built-in row and of the provider that answers for it', () => {
  it('is one name: the row the person reads is the provider a question names', () => {
    const providers = rowProviders()
    expect(bound.length).toBeGreaterThan(0)
    for (const [rowId, providerId] of bound) {
      const row = rows.find((candidate) => candidate.id === rowId)
      const provider = providers.find((candidate) => candidate.id === providerId)
      expect(row, `the row ${rowId}`).toBeDefined()
      expect(provider, `the provider ${providerId}`).toBeDefined()
      expect(row?.name, `the name of ${rowId}`).toBe(provider?.name)
    }
  })

  it('binds every provider the browser ships for a row, so a new one cannot skip the check above', () => {
    expect(rowProviders().map((provider) => provider.id).sort()).toEqual(bound.map(([, providerId]) => providerId).sort())
  })

  it('names every provider that answers for no row too: the wallet\'s by the code it answers', () => {
    const pairs = otherProviders().map((provider) => [provider.codes[0], provider.id] as const)
    expect([...pairs].sort()).toEqual(Object.entries(WALLET_PROVIDER_BY_CODE).sort())
  })

  it('keeps the three ids the wallet\'s providers have had, since the levels of a connection and the notes of a report are keyed by them', () => {
    expect(WALLET_PROVIDER_BY_CODE).toEqual({ ETH_0_1: 'builtin-eth-wallet', BTC_0_1: 'builtin-btc-wallet', NOSTR_0_1: 'builtin-nostr-wallet' })
  })
})
