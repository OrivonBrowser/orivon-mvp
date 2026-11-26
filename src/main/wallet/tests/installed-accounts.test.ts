import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountDescriptor, AccountIntegration } from '../../../contracts/index.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { VAULT_DESCRIPTOR } from '../../passwords/vault-account.js'
import { compressedPublicKey } from '../../../wallet/keys/secp256k1.js'
import { createAccountKeyPins } from '../account-key-pins.js'
import { createInstalledAccounts, endOfCall, LIST_TTL_MS, LIST_WAIT_MS } from '../installed-accounts.js'
import type { ProviderContext } from '../../standards/standard-router.js'
import type { InstalledAccountsDeps } from '../installed-accounts.js'

const ORIGIN = 'https://acct.example'
const descriptors: readonly AccountDescriptor[] = [{ algorithm: { mode: 'hd-wallet', scheme: 'secp256k1-ecdsa', capabilities: ['sign'] }, key: { keyList: ['m/9\'/0\'/0\'/{*}'], held: 'here' }, context: { maxPayloadSize: 1024 } }]
const vaultDescriptors: readonly AccountDescriptor[] = [VAULT_DESCRIPTOR]
const declaration = (id: string, set: readonly AccountDescriptor[] = descriptors): AccountIntegration => ({ type: 'account', id, name: id, descriptors: set })
const row = (id: string, over: Partial<IntegrationEntry> = {}, set: readonly AccountDescriptor[] = descriptors): IntegrationEntry =>
  ({ id: `${ORIGIN}#${id}`, principal: `integration:${ORIGIN}#${id}`, type: 'account', key: 'account', origin: ORIGIN, builtIn: false, name: id, scope: 'browser', state: 'on', order: 0, declaration: declaration(id, set), declarationHash: `hash-${id}`, installedAt: 1, ...over }) as IntegrationEntry

const summary = [{ id: 'one', type: 'test', label: 'Savings', createdAt: 5, backedUp: true, state: 'ready' }]

function setup (rows: IntegrationEntry[], answer: (principal: string) => Promise<unknown> = async () => summary) {
  const revoked = new Map<string, string>()
  const calls: Array<{ principal: string, fn: string }> = []
  const strike = vi.fn()
  let clock = 0
  const deps: InstalledAccountsDeps = {
    entries: () => rows,
    revocationOf: (entry) => revoked.get(entry.id),
    callFor: (principal) => async (fn) => { calls.push({ principal, fn }); return await answer(principal) },
    strike,
    now: () => clock
  }
  return { accounts: createInstalledAccounts(deps), rows, revoked, calls, strike, advance: (ms: number) => { clock += ms } }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('the Accounts the person installed', () => {
  it('offers one source for each Account that is on, none for a node, an off row, a built-in or a revoked one', () => {
    const { accounts, rows, revoked } = setup([row('a'), row('b', { state: 'off' }), row('c', { type: 'integration' as never }), row('d', { builtIn: true }), row('e')])
    revoked.set(`${ORIGIN}#e`, 'Orivon turned it off')
    expect(accounts.sources().map((source) => source.entryId)).toEqual([`${ORIGIN}#a`])
    rows.push(row('f'))
    expect(accounts.sources().map((source) => source.entryId)).toEqual([`${ORIGIN}#a`, `${ORIGIN}#f`])
  })

  it('keeps the provider of an Account while its pinned declaration stands and makes a new one when it changes', () => {
    const { accounts, rows } = setup([row('a')])
    const first = accounts.sources()[0]?.provider
    expect(accounts.sources()[0]?.provider).toBe(first)
    rows[0] = row('a', { declarationHash: 'hash-new' })
    expect(accounts.sources()[0]?.provider).not.toBe(first)
  })

  it('holds an Account to the first key it answered through a new declaration, a switch off and on, and a new set of Accounts over the same pins', async () => {
    const pins = createAccountKeyPins({ log: () => {} })
    const rows = [row('a')]
    let key = compressedPublicKey(Uint8Array.from({ length: 32 }, (_unused, at) => at + 1))
    const strike = vi.fn()
    const start = (): ReturnType<typeof createInstalledAccounts> => createInstalledAccounts({
      entries: () => rows,
      revocationOf: () => undefined,
      callFor: () => async (fn) => fn === 'accountGetKey' ? { ok: true, publicKey: key } : summary,
      strike,
      pins
    })
    const ask = async (accounts: ReturnType<typeof createInstalledAccounts>): Promise<unknown> =>
      await accounts.sources()[0]?.provider.accountGetKey('one', { scheme: 'secp256k1-ecdsa', path: 'm/9\'/0\'/0\'/0/0' })
    const accounts = start()
    expect(await ask(accounts)).toMatchObject({ ok: true })
    key = compressedPublicKey(Uint8Array.from({ length: 32 }, (_unused, at) => at + 90))
    rows[0] = row('a', { declarationHash: 'hash-new' })
    expect(await ask(accounts)).toEqual({ ok: false, reason: 'failed' })
    rows[0] = row('a', { state: 'off' })
    expect(accounts.sources()).toEqual([])
    rows[0] = row('a')
    expect(await ask(accounts)).toEqual({ ok: false, reason: 'failed' })
    expect(await ask(start())).toEqual({ ok: false, reason: 'failed' })
    expect(strike).toHaveBeenCalledTimes(3)
  })

  it('reads a list again only after its time to live, so the wallet does not call an Account for every read', async () => {
    const { accounts, calls, advance } = setup([row('a')])
    const provider = accounts.sources()[0]?.provider
    await provider?.accountList()
    await provider?.accountList()
    expect(calls.filter((call) => call.fn === 'accountList')).toHaveLength(1)
    advance(LIST_TTL_MS + 1)
    await provider?.accountList()
    expect(calls.filter((call) => call.fn === 'accountList')).toHaveLength(2)
  })

  it('gives up waiting for an Account that does not answer, and remembers that it did not for one time to live', async () => {
    const { accounts, calls, advance } = setup([row('a')], async () => await new Promise<never>(() => {}))
    const provider = accounts.sources()[0]?.provider
    const first = provider?.accountList()
    await vi.advanceTimersByTimeAsync(LIST_WAIT_MS)
    expect(await first).toEqual([])
    // A second ask inside the time to live waits for nothing and calls nothing.
    expect(await provider?.accountList()).toEqual([])
    expect(calls.filter((call) => call.fn === 'accountList')).toHaveLength(1)
    advance(LIST_TTL_MS + 1)
    const again = provider?.accountList()
    await vi.advanceTimersByTimeAsync(LIST_WAIT_MS)
    expect(await again).toEqual([])
  })

  it('gives a list it holds at once, reads it again in the background, and keeps it when that read fails', async () => {
    let mode: 'good' | 'silent' | 'fails' = 'good'
    const { accounts, calls, advance } = setup([row('a')], async () => {
      if (mode === 'fails') throw new Error('the deadline passed')
      return mode === 'silent' ? await new Promise<never>(() => {}) : summary
    })
    const provider = accounts.sources()[0]?.provider
    expect(await provider?.accountList()).toHaveLength(1)
    mode = 'silent'
    advance(LIST_TTL_MS + 1)
    expect(await provider?.accountList()).toHaveLength(1)
    expect(calls.filter((call) => call.fn === 'accountList')).toHaveLength(2)

    const failing = setup([row('b')], async () => {
      if (mode === 'fails') throw new Error('the deadline passed')
      return summary
    })
    mode = 'good'
    const other = failing.accounts.sources()[0]?.provider
    expect(await other?.accountList()).toHaveLength(1)
    mode = 'fails'
    failing.advance(LIST_TTL_MS + 1)
    expect(await other?.accountList()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    failing.advance(LIST_TTL_MS + 1)
    expect(await other?.accountList()).toHaveLength(1)
  })

  it('tells the wallet when a list changes, a late first answer included, and not when it stays', async () => {
    let release: (() => void) | undefined
    let answer: unknown = summary
    const { accounts, advance } = setup([row('a')], async () => { await new Promise<void>((resolve) => { release = resolve }); return answer })
    const changed = vi.fn()
    accounts.onChange(changed)
    const provider = accounts.sources()[0]?.provider
    const first = provider?.accountList()
    await vi.advanceTimersByTimeAsync(LIST_WAIT_MS)
    expect(await first).toEqual([])
    expect(changed).not.toHaveBeenCalled()
    release?.()
    await vi.advanceTimersByTimeAsync(0)
    expect(changed).toHaveBeenCalledTimes(1)
    expect(await provider?.accountList()).toHaveLength(1)

    advance(LIST_TTL_MS + 1)
    await provider?.accountList()
    release?.()
    await vi.advanceTimersByTimeAsync(0)
    expect(changed).toHaveBeenCalledTimes(1)

    answer = [{ ...summary[0], state: 'locked' }]
    advance(LIST_TTL_MS + 1)
    await provider?.accountList()
    release?.()
    await vi.advanceTimersByTimeAsync(0)
    expect(changed).toHaveBeenCalledTimes(2)
  })

  it('reads the lists again at their next use after a refresh, however young they are, and tells the wallet what changed', async () => {
    let list: unknown[] = []
    const { accounts, calls, advance } = setup([row('a')], async () => list)
    const changed = vi.fn()
    accounts.onChange(changed)
    const provider = accounts.sources()[0]!.provider
    await provider.accountList()
    advance(10)
    list = summary
    expect(await provider.accountList()).toEqual([])
    expect(calls).toHaveLength(1)
    accounts.refresh()
    expect(await provider.accountList()).toEqual([])
    await vi.advanceTimersByTimeAsync(0)
    expect(calls).toHaveLength(2)
    expect(changed).toHaveBeenCalledTimes(1)
    expect((await provider.accountList()).map((account) => account.id)).toEqual(['one'])
  })

  it('lists the accounts of an installed vault Account as references to ask, and no other kind', async () => {
    const { accounts } = setup([row('v', {}, vaultDescriptors), row('a')])
    const refs = await accounts.vaults()
    expect(refs.map((ref) => [ref.entryId, ref.accountId, ref.name])).toEqual([[`${ORIGIN}#v`, 'one', 'Savings (acct.example)']])
  })
})

describe('what ends a call to an Account', () => {
  const served = (controller: AbortController): ProviderContext => ({ depth: 1, deadlineAt: Infinity, signal: controller.signal })

  it('is the end of the call it serves, the scope\'s own signal (the person\'s Cancel), or whichever comes first; nothing for a call that serves none', () => {
    expect(endOfCall(undefined, undefined)).toBeUndefined()
    expect(endOfCall(undefined, {})).toBeUndefined()

    const call = new AbortController()
    expect(endOfCall(served(call), { serving: {} })).toBe(call.signal)

    const cancel = new AbortController()
    expect(endOfCall(undefined, { signal: cancel.signal })).toBe(cancel.signal)

    const both = endOfCall(served(call), { signal: cancel.signal })
    expect(both?.aborted).toBe(false)
    cancel.abort()
    expect(both?.aborted).toBe(true)

    const other = new AbortController()
    const later = endOfCall(served(other), { signal: new AbortController().signal })
    expect(later?.aborted).toBe(false)
    other.abort()
    expect(later?.aborted).toBe(true)
  })
})
