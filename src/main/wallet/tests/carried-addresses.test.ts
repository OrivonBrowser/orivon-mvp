import { describe, expect, it, vi } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { MAIN_GROUP_ID, emptyTriageState, ensureIndex } from '../../../wallet/address-groups.js'
import { createConformanceAccount, CONFORMANCE_ACCOUNT_ID, NOSTR_CONFORMANCE } from '../../../packages/coin-lib/nostr/conformance.js'
import { NOSTR_SCHEME, NOSTR_SPELLING } from '../../../packages/coin-lib/nostr/nostr-code.js'
import { ETH, freshSources } from '../../../wallet/tests/fixtures.js'
import { createAccountKeyPins, pinName } from '../account-key-pins.js'
import { addressKeeper, pinnedKeysOf } from '../carried-addresses.js'
import type { CarriedAddressDeps } from '../carried-addresses.js'
import type { Speller } from '../crypto-address-check.js'

const account = createConformanceAccount()
const row = { id: 'https://crypto.example#nostr', key: 'NOSTR_0_1', name: 'Test Nostr', type: 'crypto', builtIn: false } as IntegrationEntry
const SITE = 'https://bisq.eth'
const keyHeld = async (): Promise<Uint8Array> => {
  const given = await account.accountGetKey(CONFORMANCE_ACCOUNT_ID, { scheme: NOSTR_SCHEME, path: NOSTR_CONFORMANCE.path })
  if (!given.ok) throw new Error(given.reason)
  return given.publicKey
}
const other: Speller = { addressFromKey: async () => 'npub1other' }
const silent: Speller = { addressFromKey: async () => null }

/** `before` is what the files in place spell, and `after` what the ones that take their place do. */
function moving (before: Speller, after: Speller, more: Partial<CarriedAddressDeps> & { readonly keyReadable?: boolean } = {}) {
  let inPlace = before
  const listeners = new Set<() => void>()
  const told: string[] = []
  const { keyReadable = true, ...over } = more
  const keeper = addressKeeper({
    service: {
      siteAddress: async (principal) => ({ ok: true, address: { principal, code: 'NOSTR_0_1', accountEntryId: 'builtin:acct', accountId: CONFORMANCE_ACCOUNT_ID, listId: 'l', groupId: 'main', index: 0, path: NOSTR_CONFORMANCE.path, scheme: NOSTR_SCHEME } }),
      accountOf: () => keyReadable ? ({ accountGetKey: async (id: string, request: Parameters<typeof account.accountGetKey>[1]) => await account.accountGetKey(id, request) }) as never : undefined
    },
    connections: { list: () => [] },
    callersOf: () => [SITE],
    speller: () => inPlace,
    rowNow: (moved) => moved,
    onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    tell: (_row, site) => { told.push(site) },
    ...over
  })
  return {
    told,
    listening: () => listeners.size,
    async move () {
      const kept = await keeper(row)
      inPlace = after
      return await kept(row)
    },
    /** The Accounts say something while the files in place spell as `now` does. */
    async change (now: Speller) {
      inPlace = now
      for (const listener of [...listeners]) listener()
      await new Promise((resolve) => { setTimeout(resolve, 0) })
    }
  }
}

describe('whether a Crypto whose files the browser moves keeps the addresses of the connected sites', () => {
  it('compares what the copy before spelled with what the one after spells', async () => {
    expect(await moving(NOSTR_SPELLING, NOSTR_SPELLING).move()).toEqual({ unchecked: [] })
    expect(await moving(NOSTR_SPELLING, other).move()).toEqual({ moved: 'bisq.eth', unchecked: [] })
  })

  it('compares by the keys held for a site when its Account gives none now, and when no Account is there to say where its address is', async () => {
    const pinned = async () => [{ publicKey: await keyHeld(), path: NOSTR_CONFORMANCE.path }]
    const locked = { keyReadable: false, pinned }
    expect(await moving(NOSTR_SPELLING, NOSTR_SPELLING, locked).move()).toEqual({ unchecked: [] })
    expect(await moving(NOSTR_SPELLING, other, locked).move()).toEqual({ moved: 'bisq.eth', unchecked: [] })
    const unlisted = { pinned, accountOn: () => true, service: { siteAddress: async () => ({ ok: false as const, reason: 'no-account' as const }), accountOf: () => undefined } }
    expect(await moving(NOSTR_SPELLING, other, unlisted).move()).toEqual({ moved: 'bisq.eth', unchecked: [] })
  })

  it('names a site that cannot be compared: no key of it can be told, or the copy in place spelled nothing', async () => {
    expect(await moving(NOSTR_SPELLING, NOSTR_SPELLING, { keyReadable: false }).move()).toEqual({ unchecked: ['bisq.eth'] })
    expect(await moving(silent, NOSTR_SPELLING).move()).toEqual({ unchecked: ['bisq.eth'] })
  })

  it('compares a site the new copy says nothing of yet at the changes that follow, and tells the person when its address is another one', async () => {
    const late = moving(NOSTR_SPELLING, silent)
    expect(await late.move()).toEqual({ unchecked: ['bisq.eth'] })
    await late.change(silent)
    expect(late.told).toEqual([])
    await late.change(other)
    expect(late.told).toEqual(['bisq.eth'])
    // Once told, or once found the same, nothing is compared again.
    expect(late.listening()).toBe(0)
    const same = moving(NOSTR_SPELLING, silent)
    await same.move()
    await same.change(NOSTR_SPELLING)
    expect({ told: same.told, listening: same.listening() }).toEqual({ told: [], listening: 0 })
  })

  it('stops looking once the Crypto is gone', async () => {
    const gone = moving(NOSTR_SPELLING, silent, { rowNow: () => undefined })
    await gone.move()
    await gone.change(other)
    expect({ told: gone.told, listening: gone.listening() }).toEqual({ told: [], listening: 0 })
  })
})

describe('the keys held for the places a site\'s address may be at', () => {
  const PRINCIPAL = 'integration:https://a.example#keys'
  const PATH = 'm/44\'/60\'/0\'/0/0'
  const SECOND = Uint8Array.from({ length: 33 }, (_, at) => at + 40)
  const FIRST = Uint8Array.from({ length: 33 }, (_, at) => at + 1)
  const rowOf = (state: 'on' | 'off') => ({ id: 'https://a.example#keys', type: 'account', key: 'account', state, principal: PRINCIPAL }) as IntegrationEntry
  const indexed = (() => { const made = ensureIndex(emptyTriageState(), MAIN_GROUP_ID, ETH); if (!made.ok) throw new Error(made.reason); return made.state })()

  function held (over: { readonly state?: 'on' | 'off', readonly triage?: typeof indexed, readonly heldBack?: string } = {}) {
    const pins = createAccountKeyPins({ log: () => {} })
    pins.put(PRINCIPAL, pinName('one', 'secp256k1-ecdsa', PATH), FIRST)
    pins.put(PRINCIPAL, pinName('two', 'secp256k1-ecdsa', PATH), SECOND)
    const sources = vi.fn(async () => ({ ...freshSources(), accounts: [] }))
    const read = pinnedKeysOf({ service: { sources }, triage: () => over.triage ?? indexed, entries: () => [rowOf(over.state ?? 'on')], pins: { get: pins.get, at: pins.at, heldBack: () => over.heldBack } })
    return read(SITE, ETH)
  }

  it('gives those of every account that answered there, since which one is the site\'s is not known', async () => {
    const keys = (await held())?.map((each) => each.publicKey)
    expect(keys).toContainEqual(FIRST)
    expect(keys).toContainEqual(SECOND)
  })

  it('gives none for a site that was never given an address', async () => {
    expect(await held({ triage: emptyTriageState() })).toEqual([])
  })

  it('cannot tell when no key is held there, when the Account is off, or when the file of keys cannot be used', async () => {
    expect(await held({ state: 'off' })).toBeUndefined()
    expect(await held({ heldBack: 'the file is not one this version reads' })).toBeUndefined()
  })
})
