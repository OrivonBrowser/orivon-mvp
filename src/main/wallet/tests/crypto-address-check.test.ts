import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { createConformanceAccount, CONFORMANCE_ACCOUNT_ID, NOSTR_CONFORMANCE } from '../../../wallet/nostr/conformance.js'
import { NOSTR_REQUIRES, NOSTR_SCHEME, createNostrCrypto } from '../../../wallet/nostr/nostr-crypto.js'
import { addressChecker } from '../crypto-address-check.js'
import { createIntegrationCrypto } from '../integration-crypto.js'
import type { WalletService } from '../wallet-service.js'

const builtin = createNostrCrypto()
const account = createConformanceAccount()
const row = { id: 'https://crypto.example#nostr', key: 'NOSTR_0_1', name: 'Test Nostr', type: 'crypto', builtIn: false } as IntegrationEntry
const SITE = 'https://bisq.eth'
const OTHER = 'https://other.example'

function setup (spell: (own: string | null) => unknown, callers: readonly string[] = [SITE], found: Awaited<ReturnType<WalletService['siteAddress']>> | 'none' = 'none', keyReadable = true) {
  const asked: string[] = []
  const service: Pick<WalletService, 'siteAddress' | 'accountOf'> = {
    siteAddress: async (principal) => {
      asked.push(principal)
      return found === 'none'
        ? { ok: true, address: { principal, code: 'NOSTR_0_1', accountEntryId: 'builtin:acct', accountId: CONFORMANCE_ACCOUNT_ID, listId: 'l', groupId: 'main', index: 0, path: NOSTR_CONFORMANCE.path, scheme: NOSTR_SCHEME } }
        : found
    },
    accountOf: () => keyReadable ? ({ accountGetKey: async (id: string, request: Parameters<typeof account.accountGetKey>[1]) => await account.accountGetKey(id, request) }) as never : undefined
  }
  const candidate = createIntegrationCrypto({
    code: 'NOSTR_0_1', requires: NOSTR_REQUIRES, builtin, by: { id: row.id, name: row.name },
    call: async (_fn, args) => spell(await builtin.addressFromKey(args[1] as Uint8Array, { path: args[2] as string })),
    strike: () => undefined
  })
  const check = addressChecker({
    service,
    connections: { list: () => callers.map((principal) => ({ principal, code: 'NOSTR_0_1', connectedAt: 1, how: 'asked' as const, switchedOff: [] })) },
    callersOf: () => [OTHER],
    cryptos: { candidate: () => candidate }
  })
  return { check, asked }
}

describe('whether a Crypto keeps the addresses of the sites connected to its coin', () => {
  it('finds none that move when it spells the key as the build does, and looks at every site that holds an address', async () => {
    const { check, asked } = setup((own) => own)
    expect(await check(row)).toBeUndefined()
    expect(asked).toEqual([SITE, OTHER])
  })

  it('names the site whose address would change', async () => {
    expect(await setup(() => 'npub1elsewhere').check(row)).toEqual({ site: 'bisq.eth', kind: 'moved' })
  })

  it('names the site when the Crypto cannot spell the key at all', async () => {
    expect(await setup(() => null).check(row)).toEqual({ site: 'bisq.eth', kind: 'moved' })
  })

  it('leaves out a site that holds no address', async () => {
    expect(await setup(() => 'npub1elsewhere', [SITE], { ok: false, reason: 'no-account' }).check(row)).toBeUndefined()
  })

  it('refuses when the Account of a site that holds an address cannot say its key now', async () => {
    const { check } = setup((own) => own, [SITE], 'none', false)
    expect(await check(row)).toEqual({ site: 'bisq.eth', kind: 'unchecked' })
  })

  it('refuses a person with more connected sites than it checks', async () => {
    const many = Array.from({ length: 501 }, (_, index) => `https://site${index}.example`)
    expect(await setup((own) => own, many).check(row)).toEqual({ site: '502 sites', kind: 'unchecked' })
  })

  it('names the row itself when the build has no Crypto of its coin to compare with', async () => {
    const check = addressChecker({ service: { siteAddress: async () => ({ ok: false, reason: 'no-account' }), accountOf: () => undefined }, connections: { list: () => [] }, callersOf: () => [], cryptos: { candidate: () => undefined } })
    expect(await check(row)).toEqual({ site: 'Test Nostr', kind: 'moved' })
  })
})
