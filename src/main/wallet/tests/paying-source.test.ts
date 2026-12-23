// Where a payment is signed from, over a wallet that gives the payments an address and an Account that gives keys: the whole source, and what happens when the person changes the Account meanwhile.
import { describe, expect, it } from 'vitest'
import { PAYMENTS_PRINCIPAL } from '../../../broker/policy/principal.js'
import type { AccountProvider } from '../../../wallet/account.js'
import type { SiteAddress, SiteAddressResult } from '../../../wallet/triage.js'
import type { KeyAsk } from '../crypto-client.js'
import { payingSource } from '../paying-source.js'
import type { PayingSource } from '../paying-source.js'

const signal = new AbortController().signal
const HELD: SiteAddress = { principal: PAYMENTS_PRINCIPAL, code: 'BTC_0_1', accountEntryId: 'keys', accountId: 'one', listId: 'segwit', groupId: 'main', index: 2, path: 'm/84\'/0\'/0\'/0/2', scheme: 'ecdsa', format: 'p2wpkh' }
const PUBLIC = Uint8Array.from([2, 3, 4])

interface Wallet {
  /** The place the wallet gives the payments, at each read; the last one stands. */
  places: SiteAddressResult[]
  own: readonly number[]
  accounts: readonly string[]
  readonly asked: string[]
  readonly keys: Array<{ readonly account: string, readonly ask: KeyAsk, readonly signal: AbortSignal | undefined }>
  key: () => Promise<Awaited<ReturnType<AccountProvider['accountGetKey']>>>
}

const at = (over: Partial<SiteAddress> = {}): SiteAddressResult => ({ ok: true, address: { ...HELD, ...over } })
const wallet = (over: Partial<Wallet> = {}): Wallet => ({ places: [at()], own: [], accounts: ['keys'], asked: [], keys: [], key: async () => ({ ok: true, publicKey: PUBLIC }), ...over })

async function sourceOf (w: Wallet, spoken: () => Promise<string> = async () => 'bc1payer'): Promise<PayingSource | null> {
  const provider = { accountGetKey: async (account: string, ask: KeyAsk, options?: { readonly signal?: AbortSignal }) => { w.keys.push({ account, ask, signal: options?.signal }); return await w.key() } } as unknown as AccountProvider
  let read = 0
  return await payingSource({
    siteAddress: async (principal, code) => { w.asked.push(`${principal} ${code}`); return w.places[Math.min(read++, w.places.length - 1)] as SiteAddressResult },
    accountOf: (entry) => w.accounts.includes(entry) ? provider : undefined,
    ownIndexes: () => w.own
  }, 'BTC_0_1', spoken, signal)
}

describe('the paying source', () => {
  it('is whole: the path, the scheme and the format the wallet gives the payments, and the address as its Crypto spells it', async () => {
    const w = wallet()
    expect(await sourceOf(w)).toMatchObject({ path: HELD.path, scheme: 'ecdsa', format: 'p2wpkh', address: 'bc1payer', receive: [] })
    expect(new Set(w.asked)).toEqual(new Set([`${PAYMENTS_PRINCIPAL} BTC_0_1`]))
    const { format: _none, ...plain } = HELD
    expect(await sourceOf(wallet({ places: [{ ok: true, address: plain }] }))).not.toHaveProperty('format')
  })

  it.each([
    ['another Account', { accountId: 'two' }],
    ['an Account of another integration', { accountEntryId: 'other' }],
    ['another path', { path: 'm/84\'/0\'/0\'/0/3' }],
    ['another scheme', { scheme: 'schnorr' }],
    ['another format', { format: 'p2tr' }]
  ] as const)('is none when the wallet gives the payments %s after the address was read than before', async (_what, changed) => {
    const w = wallet({ places: [at(), at(changed)], accounts: ['keys', 'other'] })
    let spoke = 0
    expect(await sourceOf(w, async () => { spoke += 1; return 'bc1payer' })).toBeNull()
    expect(spoke).toBe(1)
    expect(w.asked).toHaveLength(2)
    // The change alone is what ends it: the same wallet, settled, gives the source.
    expect(await sourceOf(wallet({ places: [at(changed)], accounts: ['keys', 'other'] }))).not.toBeNull()
  })

  it('is none when the wallet gives the payments no place, before or after, and when the Account is gone', async () => {
    const refused: SiteAddressResult = { ok: false, reason: 'no-account' }
    let spoke = 0
    expect(await sourceOf(wallet({ places: [refused] }), async () => { spoke += 1; return 'bc1payer' })).toBeNull()
    expect(spoke, 'no address is asked for').toBe(0)
    expect(await sourceOf(wallet({ places: [at(), refused] }))).toBeNull()
    expect(await sourceOf(wallet({ accounts: [] }))).toBeNull()
  })

  it('fails as the wallet does when no address can be read, and names none', async () => {
    await expect(sourceOf(wallet(), async () => { throw new Error('locked') })).rejects.toThrow('locked')
  })
})

describe('the keys of a paying source', () => {
  it('names the receive keys at the indexes the wallet took for the person, but the paying one', async () => {
    const found = await sourceOf(wallet({ own: [0, 2, 11] }))
    expect(found?.receive).toEqual([{ scheme: 'ecdsa', path: 'm/84\'/0\'/0\'/0/0' }, { scheme: 'ecdsa', path: 'm/84\'/0\'/0\'/0/11' }])
  })

  it('names none for a list whose index is not the last number of its path, where another index would be another account\'s', async () => {
    expect((await sourceOf(wallet({ own: [0, 1], places: [at({ path: 'm/44\'/60\'/2\'/0/0' })] })))?.receive).toEqual([])
    expect((await sourceOf(wallet({ own: [0, 1], places: [at({ path: 'm/84\'/0\'/0\'/0/12' })] })))?.receive).toEqual([])
  })

  it('come from the Account the address is of, and are none when it gives none', async () => {
    const w = wallet()
    const source = await sourceOf(w)
    const ask = { scheme: 'ecdsa', path: 'm/84\'/0\'/0\'/1/2' }
    expect(await source?.key(ask)).toEqual(PUBLIC)
    expect(w.keys).toEqual([{ account: 'one', ask, signal }])
    w.key = async () => ({ ok: false, reason: 'locked' }) as never
    expect(await source?.key(ask)).toBeNull()
    w.key = async () => { throw new Error('gone') }
    expect(await source?.key(ask)).toBeNull()
  })
})
