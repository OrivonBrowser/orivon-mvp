import { describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { replaceActive } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { CONFORMANCE_ACCOUNT_ID, NOSTR_CONFORMANCE, createConformanceAccount } from '../../../packages/coin-lib/nostr/conformance.js'
import { NOSTR_SCHEME } from '../../../packages/coin-lib/nostr/nostr-code.js'
import { ORIGIN, installed, seeded } from '../../integrations/tests/support.js'
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { cryptoSource } from '../builtins.js'
import { pinOfList } from '../../../wallet/address-list.js'
import { createInstalledCryptos, walletCallInside } from '../installed-cryptos.js'
import type { InstalledCryptosDeps } from '../installed-cryptos.js'

const nostr: Integration = { type: 'crypto', id: 'test-nostr', name: 'Test Nostr', codes: ['NOSTR_0_1'] }
const list: Integration = { type: 'address-list', id: 'my-list', name: 'My accounts', codes: ['ETH_0_1'] }
const NOSTR_ROW = `${ORIGIN}#test-nostr`
const LIST_ROW = `${ORIGIN}#my-list`
const PRINCIPAL = `integration:${NOSTR_ROW}`

/** A build's own Crypto of a coin an installed one can take the place of: the build ships none of Nostr, so the row stands for the kind of row `effective` hands a failing Crypto back to. */
const NOSTR_CRYPTO_ID = 'builtin:test-own-nostr'
const OWN_NOSTR: NewBuiltIn = { builtIn: true, id: NOSTR_CRYPTO_ID, type: 'crypto', key: 'NOSTR_0_1', name: 'Own Nostr', provides: ['NOSTR_0_1'], installedAt: 0 }

function registry (...extra: Array<ReturnType<typeof installed>>): readonly IntegrationEntry[] {
  return seeded(...cryptoSource(), OWN_NOSTR, ...extra)
}

const replaced = (entries: readonly IntegrationEntry[], id: string, key: string): readonly IntegrationEntry[] => {
  const edit = replaceActive(entries, { id, key })
  if (!edit.ok) throw new Error(edit.reason)
  return edit.entries
}

const pinOf = (pathTemplate: string): string => pinOfList({ id: LIST_ROW, code: 'ETH_0_1', label: 'List', kind: 'derivation', pathTemplate })
const TEMPLATE = 'm/44\'/60\'/0\'/1/{i}'

function cryptosOf (entries: () => readonly IntegrationEntry[], extra: Partial<InstalledCryptosDeps> = {}) {
  const calls: Array<{ principal: string, code: string, fn: string, args: readonly unknown[] }> = []
  const strikes: string[] = []
  const cryptos = createInstalledCryptos({
    entries,
    revocationOf: () => undefined,
    skipped: () => false,
    pinnedList: () => pinOf(TEMPLATE),
    strike: (_principal, reason) => { strikes.push(reason) },
    call: (principal, code) => async (fn, args) => {
      calls.push({ principal, code, fn, args })
      if (fn === 'describe') return { kind: 'derivation', pathTemplate: 'm/44\'/60\'/0\'/1/{i}' }
      return undefined
    },
    ...extra
  })
  return { cryptos, calls, strikes }
}

describe('the installed Cryptos the wallet reads', () => {
  describe('what can be held and paid', () => {
    const assets = [{ code: 'NOSTR_0_1' as const, asset: 'ZAP', title: 'Zaps', decimals: 0 }, { code: 'ETH_0_1' as const, asset: 'ETH', title: 'Ethereum', decimals: 18 }]
    const listing = (): readonly IntegrationEntry[] => replaced(registry(installed(nostr, 'NOSTR_0_1')), NOSTR_ROW, 'NOSTR_0_1')
      .map((row) => row.id === NOSTR_ROW ? { ...row, declaration: { ...(row.declaration as object), type: 'crypto', assets } as never } : row)

    it('is what the active installed Crypto declares for its code, and nothing of a code it is not the Crypto of', () => {
      expect(cryptosOf(listing).cryptos.assets()).toEqual([assets[0]])
    })

    it('has no rows once the Crypto is revoked, keeps failing or is removed', () => {
      expect(cryptosOf(listing, { revocationOf: () => 'turned off' }).cryptos.assets()).toEqual([])
      expect(cryptosOf(listing, { skipped: () => true }).cryptos.assets()).toEqual([])
      expect(cryptosOf(() => registry()).cryptos.assets()).toEqual([])
    })
  })

  describe('who spells a key for the wallet\'s own views', () => {
    // With no other Crypto of the coin to hand it back to, as in the build.
    const active = (): readonly IntegrationEntry[] => replaced(registry(installed(nostr, 'NOSTR_0_1')), NOSTR_ROW, 'NOSTR_0_1').filter((row) => !row.builtIn || row.type !== 'crypto')

    it('is the active installed Crypto, asked on the wallet\'s own behalf', async () => {
      const { cryptos, calls } = cryptosOf(active)
      await cryptos.speller('NOSTR_0_1')?.addressFromKey(new Uint8Array(32).fill(1), { path: 'm/44\'/1237\'/0\'/0/0' })
      expect(calls.map((call) => call.fn)).toEqual(['addressFromKey'])
    })

    it('is nobody once the Crypto is revoked, keeps failing or is removed', () => {
      expect(cryptosOf(active, { revocationOf: () => 'turned off' }).cryptos.speller('NOSTR_0_1')).toBeUndefined()
      expect(cryptosOf(active, { skipped: () => true }).cryptos.speller('NOSTR_0_1')).toBeUndefined()
      expect(cryptosOf(() => registry()).cryptos.speller('NOSTR_0_1')).toBeUndefined()
    })
  })

  describe('where a signed transaction goes', () => {
    const way = { code: 'NOSTR_0_1', node: 'BTC_NET_0_1', fn: 'broadcastTransaction', takes: 'bytes' } as const
    const sending = (): readonly IntegrationEntry[] => replaced(registry(installed({ ...nostr, sends: [way, { ...way, code: 'ETH_0_1' }] } as Integration, 'NOSTR_0_1')), NOSTR_ROW, 'NOSTR_0_1')

    it('is what the active Crypto of the code says of it, and nowhere for a code it is not the Crypto of', () => {
      const { cryptos } = cryptosOf(sending)
      expect(cryptos.sends('NOSTR_0_1')).toEqual([way])
      expect(cryptos.sends('ETH_0_1')).toEqual([])
    })

    it('is nowhere while the Crypto is not the active one, or once it is revoked', () => {
      expect(cryptosOf(() => registry(installed({ ...nostr, sends: [way] } as Integration, 'NOSTR_0_1'))).cryptos.sends('NOSTR_0_1')).toEqual([])
      expect(cryptosOf(sending, { revocationOf: () => 'turned off' }).cryptos.sends('NOSTR_0_1')).toEqual([])
    })
  })

  describe('what a finished signature is told as', () => {
    const serving = { signal: new AbortController().signal } as never
    const finish = async (reply: object, within: never | undefined = serving): Promise<unknown[]> => {
      const told: unknown[] = []
      const active = replaced(registry(installed(nostr, 'NOSTR_0_1')), NOSTR_ROW, 'NOSTR_0_1')
      const { cryptos } = cryptosOf(() => active, { call: () => async () => reply, finished: (code, result, context) => { told.push([code, result, context === serving]) } })
      await cryptos.clientFor('NOSTR_0_1', within as never)?.finish({ name: 'signTransaction', args: [] }, undefined, new Uint8Array(64), [])
      return told
    }

    it('is its answer, for one the Crypto named a transaction, with the call it was made in', async () => {
      expect(await finish({ ok: true, result: '"02f8"', sent: { id: 'ab' } })).toEqual([['NOSTR_0_1', '02f8', true]])
    })

    it('is nothing for a signature that is no transaction, one the Crypto refused, or one it named in no shape the standard has', async () => {
      expect(await finish({ ok: true, result: '"02f8"' })).toEqual([])
      expect(await finish({ ok: false, reason: 'bad-signature' })).toEqual([])
      expect(await finish({ ok: true, result: '"02f8"', sent: { id: 5 } })).toEqual([])
    })
  })

  describe('which Crypto answers', () => {
    it('spells an address again once other files run, whatever their declaration says, and once for each key of the same files', async () => {
      let files = 'one'
      const { cryptos, calls } = cryptosOf(() => replaced(registry(installed(nostr, 'NOSTR_0_1')), NOSTR_ROW, 'NOSTR_0_1'), { bundleOf: () => files, call: () => async (fn, args) => { calls.push({ principal: '', code: '', fn, args }); return `npub1${files}` } })
      const spelled = async (): Promise<string | null | undefined> => await cryptos.clientFor('NOSTR_0_1', {} as never)?.addressFromKey(new Uint8Array(32), { path: 'm/44\'/1237\'/0\'/0/0' })
      expect([await spelled(), await spelled()]).toEqual(['npub1one', 'npub1one'])
      expect(calls).toHaveLength(1)
      files = 'two'
      expect(await spelled()).toBe('npub1two')
    })

    it('is the build\'s while the installed one is idle, and the installed one once it is active', () => {
      const idle = registry(installed(nostr, 'NOSTR_0_1'))
      expect(idle.find((row) => row.id === NOSTR_ROW)?.state).toBe('idle')
      const { cryptos } = cryptosOf(() => idle)
      expect(cryptos.effective(idle)).toBe(idle)
      expect(cryptos.clientFor('NOSTR_0_1', {} as never)).toBeUndefined()

      const active = replaced(idle, NOSTR_ROW, 'NOSTR_0_1')
      const second = cryptosOf(() => active)
      expect(second.cryptos.clientFor('NOSTR_0_1', {} as never)?.code).toBe('NOSTR_0_1')
      expect(second.cryptos.clientFor('ETH_0_1', {} as never)).toBeUndefined()
    })

    it('hands a Crypto Orivon turned off, or one that keeps failing, back to the build\'s own for the wallet', () => {
      const active = replaced(registry(installed(nostr, 'NOSTR_0_1')), NOSTR_ROW, 'NOSTR_0_1')
      for (const extra of [{ revocationOf: () => 'turned off' }, { skipped: () => true }] as Array<Partial<InstalledCryptosDeps>>) {
        const { cryptos } = cryptosOf(() => active, extra)
        const rows = cryptos.effective(active)
        expect(rows.find((row) => row.id === NOSTR_ROW)?.state).toBe('idle')
        expect(rows.find((row) => row.id === NOSTR_CRYPTO_ID)?.state).toBe('on')
        expect(cryptos.clientFor('NOSTR_0_1', {} as never)).toBeUndefined()
      }
    })

    it('leaves the active Crypto of another coin alone', () => {
      const bitcoin: Integration = { type: 'crypto', id: 'test-bitcoin', name: 'Test Bitcoin', codes: ['BTC_0_1'] }
      const first = replaced(registry(installed(nostr, 'NOSTR_0_1'), installed(bitcoin, 'BTC_0_1')), NOSTR_ROW, 'NOSTR_0_1')
      const active = replaced(first, `${ORIGIN}#test-bitcoin`, 'BTC_0_1')
      const rows = cryptosOf(() => active, { skipped: (principal) => principal === PRINCIPAL }).cryptos.effective(active)
      expect(rows.find((row) => row.id === NOSTR_ROW)?.state).toBe('idle')
      expect(rows.find((row) => row.id === `${ORIGIN}#test-bitcoin`)?.state).toBe('on')
    })
  })

  describe('what the triage is offered', () => {
    it('offers an installed Crypto with what the build\'s Crypto of its coin needs, and none that is off', async () => {
      const entries = registry(installed(nostr, 'NOSTR_0_1'))
      const { cryptos, calls } = cryptosOf(() => entries)
      const { cryptos: offered } = await cryptos.offers()
      expect(offered).toHaveLength(1)
      expect(offered[0]).toMatchObject({ id: NOSTR_ROW, code: 'NOSTR_0_1', requires: { scheme: 'secp256k1-schnorr' } })
      expect(calls).toEqual([])

      const off = entries.map((row) => row.id === NOSTR_ROW ? { ...row, state: 'off' as const } : row)
      expect((await cryptosOf(() => off).cryptos.offers()).cryptos).toEqual([])
    })

    it('describes a list through its channel once, keeps what it said and asks only for the coin', async () => {
      const entries = registry(installed(list, 'ETH_0_1'))
      const { cryptos, calls } = cryptosOf(() => entries)
      const first = await cryptos.offers()
      expect(first.lists).toEqual([{ id: LIST_ROW, code: 'ETH_0_1', label: entries.find((row) => row.id === LIST_ROW)?.name, kind: 'derivation', pathTemplate: 'm/44\'/60\'/0\'/1/{i}' }])
      await cryptos.offers()
      expect(calls).toHaveLength(1)
      expect(calls[0]).toMatchObject({ code: 'ADDRESS_LIST_0_1', fn: 'describe', args: ['ETH_0_1'] })
    })

    it('does not ask a list that is off', async () => {
      const entries = registry(installed(list, 'ETH_0_1')).map((row) => row.id === LIST_ROW ? { ...row, state: 'off' as const } : row)
      const { cryptos, calls } = cryptosOf(() => entries)
      expect((await cryptos.offers()).lists).toEqual([])
      expect(calls).toEqual([])
    })

    it('drops a list whose addresses could be those of a list accepted before it, in the registry\'s order, and keeps one that cannot', async () => {
      const earlier: Integration = { type: 'address-list', id: 'earlier-list', name: 'Earlier accounts', codes: ['ETH_0_1'] }
      const entries = registry(installed(earlier, 'ETH_0_1'), installed(list, 'ETH_0_1'))
      const templates = (mine: string): Partial<InstalledCryptosDeps> => ({
        pinnedList: (principal) => pinOf(principal === `integration:${ORIGIN}#earlier-list` ? 'm/44\'/60\'/{i}\'/0/0' : mine),
        call: (principal) => async () => ({ kind: 'derivation', pathTemplate: principal === `integration:${ORIGIN}#earlier-list` ? 'm/44\'/60\'/{i}\'/0/0' : mine })
      })
      const collides = cryptosOf(() => entries, templates('m/44\'/60\'/1\'/0/{i}'))
      expect((await collides.cryptos.offers()).lists.map((offered) => offered.id)).toEqual([`${ORIGIN}#earlier-list`])
      const kept = cryptosOf(() => entries, templates('m/44\'/60\'/0\'/0/{i}'))
      expect((await kept.cryptos.offers()).lists.map((offered) => offered.id)).toEqual([`${ORIGIN}#earlier-list`, LIST_ROW])
    })

    it('stops offering a list that describes another template than the one it was added with, and strikes it', async () => {
      const entries = registry(installed(list, 'ETH_0_1'))
      let template = TEMPLATE
      let at = 0
      const { cryptos, strikes } = cryptosOf(() => entries, { now: () => at, call: () => async () => ({ kind: 'derivation', pathTemplate: template }) })
      expect((await cryptos.offers()).lists).toHaveLength(1)
      template = 'm/44\'/60\'/{i}\'/1/25'
      at = 120_000
      await cryptos.offers()
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect((await cryptos.offers()).lists).toEqual([])
      expect(strikes).toEqual(['described a template other than the one it was added with'])
    })

    it('offers no list that was pinned nothing', async () => {
      const entries = registry(installed(list, 'ETH_0_1'))
      const { cryptos } = cryptosOf(() => entries, { pinnedList: () => undefined })
      expect((await cryptos.offers()).lists).toEqual([])
    })

    it('says nothing of a list that cannot answer in time, and tells the wallet when it answers later', async () => {
      vi.useFakeTimers()
      try {
        const entries = registry(installed(list, 'ETH_0_1'))
        let answer!: (value: unknown) => void
        const slow = new Promise<unknown>((resolve) => { answer = resolve })
        const { cryptos } = cryptosOf(() => entries, { call: () => async () => await slow })
        const changed = vi.fn()
        cryptos.onChange(changed)
        const reading = cryptos.offers()
        await vi.advanceTimersByTimeAsync(2_000)
        expect((await reading).lists).toEqual([])
        answer({ kind: 'derivation', pathTemplate: 'm/44\'/60\'/0\'/1/{i}' })
        await vi.advanceTimersByTimeAsync(0)
        expect(changed).toHaveBeenCalled()
        expect((await cryptos.offers()).lists).toHaveLength(1)
      } finally {
        vi.useRealTimers()
      }
    })
  })

  describe('a call that needs the lists of one code', () => {
    const other: Integration = { type: 'address-list', id: 'other-list', name: 'Other accounts', codes: ['NOSTR_0_1'] }

    it('reads the lists of that code alone', async () => {
      const entries = registry(installed(list, 'ETH_0_1'), installed(other, 'NOSTR_0_1'))
      const { cryptos, calls } = cryptosOf(() => entries)
      await cryptos.offers({ code: 'ETH_0_1' })
      expect(calls.map((call) => call.principal)).toEqual([`integration:${LIST_ROW}`])
    })

    it('waits for a first read that is on its way, past the wait of a read that is not asked for it, and gives what it said', async () => {
      vi.useFakeTimers()
      try {
        const entries = registry(installed(list, 'ETH_0_1'))
        let answer!: (value: unknown) => void
        const slow = new Promise<unknown>((resolve) => { answer = resolve })
        const { cryptos } = cryptosOf(() => entries, { call: () => async () => await slow })
        // A read begun at the start of the browser, which the first call finds on its way after the wait of any other read has ended.
        const early = cryptos.offers()
        await vi.advanceTimersByTimeAsync(2_000)
        expect((await early).lists).toEqual([])
        const waiting = cryptos.offers({ code: 'ETH_0_1', settled: true })
        await vi.advanceTimersByTimeAsync(3_000)
        answer({ kind: 'derivation', pathTemplate: 'm/44\'/60\'/0\'/1/{i}' })
        expect((await waiting).lists).toHaveLength(1)
      } finally {
        vi.useRealTimers()
      }
    })

    it('reads no list when it is asked for none, so no host starts for one', async () => {
      const entries = registry(installed(list, 'ETH_0_1'))
      const { cryptos, calls } = cryptosOf(() => entries)
      expect((await cryptos.offers({ none: true })).lists).toEqual([])
      expect(calls).toEqual([])
    })

    it('waits for no read that has ended: a list that failed is not waited for again', async () => {
      const entries = registry(installed(list, 'ETH_0_1'))
      const { cryptos, calls } = cryptosOf(() => entries, { call: () => async () => { throw new Error('silent') } })
      expect((await cryptos.offers()).lists).toEqual([])
      expect((await cryptos.offers({ code: 'ETH_0_1', settled: true })).lists).toEqual([])
      expect(calls).toEqual([])
    })
  })

  it('asks a candidate on the wallet\'s own behalf and the active Crypto inside the site\'s call', async () => {
    const entries = registry(installed(nostr, 'NOSTR_0_1'))
    const calls: Array<{ principal: string, code: string, serving: unknown }> = []
    const { cryptos } = cryptosOf(() => entries, { call: (principal, code) => async (_fn, _args, serving) => { calls.push({ principal, code, serving }); return null } })
    const row = entries.find((each) => each.id === NOSTR_ROW) as IntegrationEntry
    const account = createConformanceAccount()
    const read = await account.accountGetKey(CONFORMANCE_ACCOUNT_ID, { scheme: NOSTR_SCHEME, path: NOSTR_CONFORMANCE.path })
    if (!read.ok) throw new Error('no key')
    const key = read.publicKey
    const candidate = cryptos.clientCandidate(row)
    await candidate?.addressFromKey(key, { path: 'm/1' })
    const active = replaced(entries, NOSTR_ROW, 'NOSTR_0_1')
    const context = { signal: new AbortController().signal } as never
    await cryptosOf(() => active, { call: (principal, code) => async (_fn, _args, serving) => { calls.push({ principal, code, serving }); return null } }).cryptos.clientFor('NOSTR_0_1', context)?.addressFromKey(key, { path: 'm/1' })
    expect(PRINCIPAL).toBe(row.principal)
    expect(calls.map((call) => [call.principal, call.code, call.serving === undefined])).toEqual([[PRINCIPAL, 'CRYPTO_RULES_0_2', true], [PRINCIPAL, 'CRYPTO_RULES_0_2', false]])
  })
})

describe('an installed Address list hosted as data', () => {
  const data = (pathTemplate: string): Integration => ({ type: 'address-list', id: 'my-list', name: 'My accounts', hosting: 'data', codes: ['ETH_0_1'], paths: [{ code: 'ETH_0_1', pathTemplate }] })

  it('is offered with its declared path and calls no host, on the first ask', async () => {
    const entries = registry(installed(data(TEMPLATE), 'ETH_0_1'))
    const { cryptos, calls, strikes } = cryptosOf(() => entries)
    expect((await cryptos.offers()).lists).toEqual([{ id: LIST_ROW, code: 'ETH_0_1', label: 'My accounts', kind: 'derivation', pathTemplate: TEMPLATE }])
    expect(calls).toEqual([])
    expect(strikes).toEqual([])
  })

  it('is not offered when its path is not the one it was added with', async () => {
    const entries = registry(installed(data('m/44\'/60\'/0\'/2/{i}'), 'ETH_0_1'))
    const { cryptos, strikes } = cryptosOf(() => entries)
    expect((await cryptos.offers()).lists).toEqual([])
    expect(strikes).toEqual(['described a template other than the one it was added with'])
  })

  it('is not offered while its row is off', async () => {
    const entries = registry(installed(data(TEMPLATE), 'ETH_0_1')).map((row) => row.id === LIST_ROW ? { ...row, state: 'off' as const } : row)
    expect((await cryptosOf(() => entries).cryptos.offers()).lists).toEqual([])
  })
})

describe('the context the wallet calls an installed Crypto in, inside the call that asked', () => {
  const SITE = 'https://shop.example'
  const MIDDLE = 'integration:https://middle.example#middle'
  const serving = { depth: 1, deadlineAt: Date.now() + 60_000 }

  it('is the wallet\'s call inside the chain of the site an integration serves: the root is the site\'s, never the integration\'s', () => {
    const inside = walletCallInside({ caller: MIDDLE, root: SITE, onBehalfOf: SITE, sender: 7 }, serving, Date.now(), undefined)
    expect(inside).toMatchObject({ caller: 'internal:wallet', root: SITE, onBehalfOf: SITE, sender: 7, depth: 2 })
  })

  it('is rooted at the site that asked itself, and at no root for a chain the browser began', () => {
    expect(walletCallInside({ caller: SITE, sender: 7 }, serving, Date.now(), undefined)).toMatchObject({ caller: 'internal:wallet', root: SITE, onBehalfOf: SITE })
    expect(walletCallInside({ caller: 'internal:verifier', onBehalfOf: SITE }, serving, Date.now(), undefined)).toMatchObject({ caller: 'internal:wallet', root: 'internal:verifier' })
  })
})

describe('a Crypto of a package the build carries', () => {
  const SHIPPED = 'https://shipped.example'
  const shippedId = `${SHIPPED}#ours`

  it('takes the coin back from an installed Crypto that cannot answer', () => {
    const rows = replaced(registry(installed(nostr, 'NOSTR_0_1'), installed({ ...nostr, id: 'ours' }, 'NOSTR_0_1', SHIPPED)), NOSTR_ROW, 'NOSTR_0_1').filter((row) => !row.builtIn)
    const { cryptos } = cryptosOf(() => rows, { own: (row) => row.builtIn || row.origin === SHIPPED, skipped: (principal) => principal === PRINCIPAL })
    expect(cryptos.effective(rows).filter((row) => row.state === 'on').map((row) => row.id)).toEqual([shippedId])
  })
})
