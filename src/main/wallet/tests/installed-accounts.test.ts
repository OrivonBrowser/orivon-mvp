import { compressedPublicKey } from '../../../../test/support/recorded-coin-bytes.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountDescriptor, AccountIntegration } from '../../../contracts/index.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { VAULT_DESCRIPTOR } from '../../passwords/vault-account.js'
import { createAccountKeyPins } from '../account-key-pins.js'
import { createInstalledAccounts, endOfCall, LIST_TTL_MS, LIST_WAIT_MS, MAX_REREADS } from '../installed-accounts.js'
import { STRIKE_LIMIT } from '../../../integrations/strikes.js'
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
  const lines: string[] = []
  let clock = 0
  const deps: InstalledAccountsDeps = {
    entries: () => rows,
    revocationOf: (entry) => revoked.get(entry.id),
    callFor: (principal) => async (fn) => { calls.push({ principal, fn }); return await answer(principal) },
    strike,
    now: () => clock,
    log: (line) => { lines.push(line) }
  }
  return { accounts: createInstalledAccounts(deps), rows, revoked, calls, strike, lines, advance: (ms: number) => { clock += ms } }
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

  it('settles once each Account that is on has answered its first list, and does not wait on one that is off', async () => {
    let release: (value: unknown) => void = () => {}
    const slow = new Promise<unknown>((resolve) => { release = resolve })
    const { accounts } = setup([row('a'), row('b', { state: 'off' })], async () => await slow)
    let done = false
    const waiting = accounts.settled().then(() => { done = true })
    await vi.advanceTimersByTimeAsync(LIST_WAIT_MS - 100)
    expect(done).toBe(false)
    release(summary)
    await waiting
    expect(done).toBe(true)
    expect(await accounts.sources()[0]?.provider.accountList()).toEqual(summary.map((each) => expect.objectContaining({ id: each.id })))
  })

  it('stops waiting for an Account that does not answer once its first wait is out, and settles at once with none installed', async () => {
    const { accounts } = setup([row('a')], async () => await new Promise<unknown>(() => {}))
    const waiting = accounts.settled()
    await vi.advanceTimersByTimeAsync(LIST_WAIT_MS + 10)
    await waiting
    await expect(setup([]).accounts.settled()).resolves.toBeUndefined()
  })

  it('waits for a first list on its way past the first wait, and for none that is held, failed or not asked', async () => {
    let release: (value: unknown) => void = () => {}
    const slow = new Promise<unknown>((resolve) => { release = resolve })
    const { accounts } = setup([row('a')], async () => await slow)
    await expect(accounts.firstReadsEnd()).resolves.toBeUndefined()
    const first = accounts.sources()[0]?.provider.accountList()
    await vi.advanceTimersByTimeAsync(LIST_WAIT_MS + 10)
    expect(await first).toEqual([])
    let done = false
    const waiting = accounts.firstReadsEnd().then(() => { done = true })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(done).toBe(false)
    release(summary)
    await waiting
    expect(done).toBe(true)
    await expect(accounts.firstReadsEnd()).resolves.toBeUndefined()
  })

  it('says a first list is on its way from the first ask until the read ends, whether it was waited for or not, and never for one held or failed', async () => {
    let release: (value: unknown) => void = () => {}
    const slow = new Promise<unknown>((resolve) => { release = resolve })
    const { accounts } = setup([row('a')], async () => await slow)
    expect(accounts.firstReadsOnTheirWay(), 'nothing asked yet').toBe(false)
    const first = accounts.sources()[0]?.provider.accountList()
    expect(accounts.firstReadsOnTheirWay()).toBe(true)
    await vi.advanceTimersByTimeAsync(LIST_WAIT_MS + 10)
    expect(await first).toEqual([])
    expect(accounts.firstReadsOnTheirWay(), 'the wait for it ended, the read did not').toBe(true)
    release(summary)
    await accounts.firstReadsEnd()
    expect(accounts.firstReadsOnTheirWay()).toBe(false)
    const failing = setup([row('b')], async () => { throw new Error('the host is gone') })
    await failing.accounts.sources()[0]?.provider.accountList()
    expect(failing.accounts.firstReadsOnTheirWay()).toBe(false)
  })

  it('waits for the first list of an Account that never failed, and for none that failed once, a read made again included', async () => {
    let release: (value: unknown) => void = () => {}
    const slow = new Promise<unknown>((resolve) => { release = resolve })
    const reads = new Map<string, number>()
    const { accounts, rows, advance } = setup([row('a')], async (principal) => {
      const count = (reads.get(principal) ?? 0) + 1
      reads.set(principal, count)
      if (principal.endsWith('#a') && count === 1) throw new Error('the host is gone')
      return await slow
    })
    await accounts.sources()[0]?.provider.accountList()
    expect(accounts.coldReadsOnTheirWay(), 'it failed').toBe(false)

    advance(LIST_TTL_MS)
    const again = accounts.sources()[0]?.provider.accountList()
    expect(accounts.firstReadsOnTheirWay(), 'the read made again is on its way').toBe(true)
    expect(accounts.coldReadsOnTheirWay(), 'but the Account failed once').toBe(false)
    await expect(accounts.coldReadsEnd()).resolves.toBeUndefined()
    let waited = false
    void accounts.firstReadsEnd().then(() => { waited = true })
    await vi.advanceTimersByTimeAsync(LIST_WAIT_MS + 10)
    expect(await again).toEqual([])
    expect(waited, 'the router\'s wait still holds for it').toBe(false)

    rows.push(row('b'))
    void accounts.sources()[1]?.provider.accountList()
    expect(accounts.coldReadsOnTheirWay(), 'an Account never read is waited for').toBe(true)
    let done = false
    void accounts.coldReadsEnd().then(() => { done = true })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(done).toBe(false)
    release(summary)
    await vi.advanceTimersByTimeAsync(0)
    expect(done).toBe(true)
    expect(accounts.coldReadsOnTheirWay()).toBe(false)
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

describe('an installed Account whose first list failed, while a site\'s question follows the wallet', () => {
  /** An Account whose list fails for as many of its first reads as `failures` says, then answers. */
  const failing = (failures: number) => {
    let reads = 0
    return setup([row('a')], async () => { reads += 1; if (reads <= failures) throw new Error('the host could not be started'); return summary })
  }
  const listReads = (calls: ReadonlyArray<{ fn: string }>): number => calls.filter((call) => call.fn === 'accountList').length

  it('reads a first list that failed again, and tells the question once the read answers', async () => {
    const { accounts, calls, lines } = failing(1)
    const followed = vi.fn()
    const permanent = vi.fn()
    accounts.onChange(permanent)
    accounts.follow(followed)
    const provider = accounts.sources()[0]!.provider
    expect(await provider.accountList()).toEqual([])
    expect(followed).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(LIST_TTL_MS)
    expect(listReads(calls)).toBe(2)
    expect(followed).toHaveBeenCalledTimes(1)
    expect(permanent).toHaveBeenCalledTimes(1)
    expect(lines.map((line) => line.replace(/^\[wallet\] [^ ]+ /, ''))).toEqual(['its first list failed: the host could not be started', 'its first list is read again (1 of 2) for the question that is open'])
    expect(await provider.accountList()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(LIST_TTL_MS * 10)
    expect(listReads(calls), 'a list that answered is read again by use alone').toBe(2)
  })

  it('reads again a first list that failed before the question began to follow, once it does', async () => {
    const { accounts, calls } = failing(1)
    const followed = vi.fn()
    const provider = accounts.sources()[0]!.provider
    expect(await provider.accountList()).toEqual([])
    await vi.advanceTimersByTimeAsync(LIST_TTL_MS * 3)
    expect(listReads(calls), 'nothing follows yet, so nothing is read').toBe(1)
    accounts.follow(followed)
    await vi.advanceTimersByTimeAsync(LIST_TTL_MS)
    expect(listReads(calls)).toBe(2)
    expect(followed).toHaveBeenCalledTimes(1)
  })

  it('reads again a first read that was still on its way when the question began to follow and then failed', async () => {
    let fail: (() => void) | undefined
    let reads = 0
    const { accounts, calls } = setup([row('a')], async () => {
      reads += 1
      if (reads > 1) return summary
      return await new Promise<never>((_resolve, reject) => { fail = () => { reject(new Error('timed out')) } })
    })
    const followed = vi.fn()
    const provider = accounts.sources()[0]!.provider
    const first = provider.accountList()
    await vi.advanceTimersByTimeAsync(LIST_WAIT_MS)
    expect(await first).toEqual([])
    accounts.follow(followed)
    await vi.advanceTimersByTimeAsync(LIST_TTL_MS * 3)
    expect(listReads(calls), 'one read is in flight at a time, and the follow does not start another').toBe(1)
    fail?.()
    await vi.advanceTimersByTimeAsync(LIST_TTL_MS)
    expect(listReads(calls)).toBe(2)
    expect(followed).toHaveBeenCalledTimes(1)
  })

  it('does not read a failed list again when no question follows, and a listener that stays is no question', async () => {
    const { accounts, calls } = failing(1)
    const permanent = vi.fn()
    accounts.onChange(permanent)
    const provider = accounts.sources()[0]!.provider
    expect(await provider.accountList()).toEqual([])
    await vi.advanceTimersByTimeAsync(LIST_TTL_MS * 10)
    expect(listReads(calls)).toBe(1)
    expect(permanent).not.toHaveBeenCalled()
  })

  it('reads a failed list again at most MAX_REREADS times for one question, and again for the next', async () => {
    const { accounts, calls, lines } = failing(Infinity)
    const stop = accounts.follow(() => {})
    const provider = accounts.sources()[0]!.provider
    expect(await provider.accountList()).toEqual([])
    await vi.advanceTimersByTimeAsync(LIST_TTL_MS * 10)
    expect(listReads(calls)).toBe(1 + MAX_REREADS)
    expect(lines.at(-1)).toContain('and is not read again')
    stop()
    stop()
    await vi.advanceTimersByTimeAsync(LIST_TTL_MS * 10)
    expect(listReads(calls), 'a question that ended asks nothing more').toBe(1 + MAX_REREADS)
    const next = accounts.follow(() => {})
    await vi.advanceTimersByTimeAsync(LIST_TTL_MS * 10)
    expect(listReads(calls), 'the next question gets its own streak').toBe(1 + 2 * MAX_REREADS)
    next()
  })

  it('ends the streak when the question ends before the next read, and when the Account is switched off or its declaration changes', async () => {
    const { accounts, calls, rows } = failing(Infinity)
    const stop = accounts.follow(() => {})
    const provider = accounts.sources()[0]!.provider
    await provider.accountList()
    await vi.advanceTimersByTimeAsync(LIST_TTL_MS - 1)
    stop()
    await vi.advanceTimersByTimeAsync(LIST_TTL_MS * 10)
    expect(listReads(calls)).toBe(1)

    const off = accounts.follow(() => {})
    await vi.advanceTimersByTimeAsync(LIST_TTL_MS - 1)
    rows[0] = row('a', { state: 'off' })
    expect(accounts.sources()).toEqual([])
    await vi.advanceTimersByTimeAsync(LIST_TTL_MS * 10)
    expect(listReads(calls), 'an Account that is off is not started by a question').toBe(1)
    off()
  })

  it('does not read again an Account whose list failed after it had answered, whatever follows', async () => {
    let mode: 'good' | 'fails' = 'good'
    const { accounts, calls, advance } = setup([row('a')], async () => { if (mode === 'fails') throw new Error('the deadline passed'); return summary })
    accounts.follow(() => {})
    const provider = accounts.sources()[0]!.provider
    expect(await provider.accountList()).toHaveLength(1)
    mode = 'fails'
    advance(LIST_TTL_MS + 1)
    expect(await provider.accountList()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(LIST_TTL_MS * 10)
    expect(listReads(calls), 'the list held stands and is read by use, not by a timer').toBe(2)
  })

  it('reads again no more once the reads that ran to their deadline are one short of the strikes that make an Account failing, for this question and the next', async () => {
    let reads = 0
    const { accounts, calls } = setup([row('a')], async () => { reads += 1; throw Object.assign(new Error('the deadline passed'), { code: 'timeout' }) })
    const stop = accounts.follow(() => {})
    const provider = accounts.sources()[0]!.provider
    expect(await provider.accountList()).toEqual([])
    await vi.advanceTimersByTimeAsync(LIST_TTL_MS * 10)
    expect(listReads(calls)).toBe(STRIKE_LIMIT - 1)
    stop()
    const next = accounts.follow(() => {})
    await vi.advanceTimersByTimeAsync(LIST_TTL_MS * 10)
    expect(reads, 'a question that follows later finds an Account that keeps running out of time left alone').toBe(STRIKE_LIMIT - 1)
    next()
  })

  it('counts a failure that came at once, as a host that is slow to start gives, as no miss', async () => {
    const { accounts, calls } = setup([row('a')], async () => { throw Object.assign(new Error('the integration cannot be started'), { code: 'unavailable' }) })
    accounts.follow(() => {})
    await accounts.sources()[0]!.provider.accountList()
    await vi.advanceTimersByTimeAsync(LIST_TTL_MS * 10)
    expect(listReads(calls)).toBe(1 + MAX_REREADS)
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
