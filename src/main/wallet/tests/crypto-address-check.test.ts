import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { createConformanceAccount, CONFORMANCE_ACCOUNT_ID, NOSTR_CONFORMANCE } from '../../../packages/coin-lib/nostr/conformance.js'
import { NOSTR_REQUIRES, NOSTR_SCHEME, NOSTR_SPELLING } from '../../../packages/coin-lib/nostr/nostr-code.js'
import { addressChecker, connectedAddresses } from '../crypto-address-check.js'
import type { ConnectedAddressDeps, Speller } from '../crypto-address-check.js'
import type { WalletService } from '../wallet-service.js'

const builtin = NOSTR_SPELLING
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
  const candidate: Speller = { addressFromKey: async (publicKey, request) => spell(await builtin.addressFromKey(publicKey, request)) as string | null }
  const inPlace = { ...row, id: 'https://first.example#nostr', name: 'First Nostr' } as IntegrationEntry
  const check = addressChecker({
    service,
    connections: { list: () => callers.map((principal) => ({ principal, code: 'NOSTR_0_1', connectedAt: 1, how: 'asked' as const, switchedOff: [] })) },
    callersOf: () => [OTHER],
    against: { activeRow: () => inPlace, speller: (of) => of === inPlace ? builtin : candidate }
  })
  return { check, asked }
}

describe('whether a Crypto keeps the addresses of the sites connected to its coin', () => {
  it('finds none that move when it spells the key as the Crypto in place does, and looks at every site that holds an address', async () => {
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

  it('names the row itself when it cannot be asked how it spells', async () => {
    const check = addressChecker({ service: { siteAddress: async () => ({ ok: false, reason: 'no-account' }), accountOf: () => undefined }, connections: { list: () => [] }, callersOf: () => [], against: { activeRow: () => row, speller: () => undefined } })
    expect(await check(row)).toEqual({ site: 'Test Nostr', kind: 'moved' })
  })
})

describe('a Replace while an Account that is on gives no address', () => {
  const inPlace = { ...row, id: 'https://first.example#nostr' } as IntegrationEntry
  const checked = (reason: 'no-account' | 'account-unavailable' | 'no-list' | 'list-unavailable', pinned: ConnectedAddressDeps['pinned'], next: Speller = builtin) => addressChecker({
    service: { siteAddress: async () => ({ ok: false, reason }), accountOf: () => undefined }, connections: { list: () => [] }, callersOf: () => [SITE], accountOn: () => true,
    ...(pinned === undefined ? {} : { pinned }),
    against: { activeRow: () => inPlace, speller: (of) => of === inPlace ? builtin : next }
  })(row)

  it('is refused when the keys of the site cannot be told', async () => {
    for (const reason of ['no-account', 'account-unavailable', 'no-list', 'list-unavailable'] as const) {
      expect(await checked(reason, undefined)).toEqual({ site: 'bisq.eth', kind: 'unchecked' })
      expect(await checked(reason, async () => undefined)).toEqual({ site: 'bisq.eth', kind: 'unchecked' })
    }
  })

  it('goes on for a site that was never given an address, and compares the keys held for one that was', async () => {
    const key = await account.accountGetKey(CONFORMANCE_ACCOUNT_ID, { scheme: NOSTR_SCHEME, path: NOSTR_CONFORMANCE.path })
    const held = async () => key.ok ? [{ publicKey: key.publicKey, path: NOSTR_CONFORMANCE.path }] : undefined
    expect(await checked('account-unavailable', async () => [])).toBeUndefined()
    expect(await checked('account-unavailable', held)).toBeUndefined()
    expect(await checked('account-unavailable', held, { addressFromKey: async () => 'npub1elsewhere' })).toEqual({ site: 'bisq.eth', kind: 'moved' })
  })
})

describe('whether a Crypto keeps the addresses the one answering its coin gives now', () => {
  const active = { ...row, id: 'https://first.example#nostr', name: 'First Nostr' } as IntegrationEntry
  const spelled = (prefix: string): Speller => ({ addressFromKey: async () => `${prefix}-address` })

  /** `answering` is what the active Crypto says, `next` what the one that would replace it says; null is a Crypto that answers nothing. */
  function compared (answering: Speller | undefined, next: Speller | undefined, activeRow: IntegrationEntry | null = active) {
    const service: Pick<WalletService, 'siteAddress' | 'accountOf'> = {
      siteAddress: async (principal) => ({ ok: true, address: { principal, code: 'NOSTR_0_1', accountEntryId: 'builtin:acct', accountId: CONFORMANCE_ACCOUNT_ID, listId: 'l', groupId: 'main', index: 0, path: NOSTR_CONFORMANCE.path, scheme: NOSTR_SCHEME } }),
      accountOf: () => ({ accountGetKey: async (id: string, request: Parameters<typeof account.accountGetKey>[1]) => await account.accountGetKey(id, request) }) as never
    }
    const asked: string[] = []
    const check = addressChecker({
      service,
      connections: { list: () => [{ principal: SITE, code: 'NOSTR_0_1', connectedAt: 1, how: 'asked' as const, switchedOff: [] }] },
      callersOf: () => [],
      against: { activeRow: () => activeRow ?? undefined, speller: (of) => { asked.push(of.name); return of === active ? answering : next } }
    })
    return { check, asked }
  }

  it('finds none that move when the two spell the key alike, and asks the active Crypto and the one that would take its place', async () => {
    const { check, asked } = compared(spelled('a'), spelled('a'))
    expect(await check(row)).toBeUndefined()
    expect(asked).toEqual(['First Nostr', 'Test Nostr'])
  })

  it('names the site whose address would change', async () => {
    expect(await compared(spelled('a'), spelled('b')).check(row)).toEqual({ site: 'bisq.eth', kind: 'moved' })
  })

  it('cannot clear a site when the active Crypto says nothing of the key, or there is none', async () => {
    const silent: Speller = { addressFromKey: async () => null }
    expect(await compared(silent, spelled('b')).check(row)).toEqual({ site: 'bisq.eth', kind: 'unchecked' })
    expect(await compared(undefined, spelled('b')).check(row)).toEqual({ site: 'bisq.eth', kind: 'unchecked' })
    expect(await compared(spelled('a'), spelled('a'), null).check(row)).toEqual({ site: 'bisq.eth', kind: 'unchecked' })
  })

  it('names the row itself when it cannot be asked', async () => {
    expect(await compared(spelled('a'), undefined).check(row)).toEqual({ site: 'Test Nostr', kind: 'moved' })
  })
})

describe('the addresses the connected sites have now', () => {
  it('takes no Account that answers now for no Account at all: a site connected to one that is locked was not checked', async () => {
    const heldBy = (accountOn: boolean, reason: 'no-account' | 'account-unavailable') => connectedAddresses({
      service: { siteAddress: async () => ({ ok: false, reason }), accountOf: () => undefined }, connections: { list: () => [] }, callersOf: () => [SITE], speller: () => builtin, accountOn: () => accountOn
    })(row)
    expect(await heldBy(true, 'no-account')).toEqual({ addresses: [], unchecked: ['bisq.eth'] })
    expect(await heldBy(true, 'account-unavailable')).toEqual({ addresses: [], unchecked: ['bisq.eth'] })
    expect(await heldBy(false, 'no-account')).toEqual({ addresses: [] })
  })
})
