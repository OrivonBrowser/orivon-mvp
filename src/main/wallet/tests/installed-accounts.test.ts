import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountDescriptor, AccountIntegration } from '../../../contracts/index.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { VAULT_DESCRIPTOR } from '../../passwords/vault-account.js'
import { createInstalledAccounts, LIST_TTL_MS, LIST_WAIT_MS } from '../installed-accounts.js'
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

  it('gives up waiting for an Account that does not answer and lists what it last said, or nothing', async () => {
    let silent = false
    const { accounts, advance } = setup([row('a')], async () => silent ? await new Promise<never>(() => {}) : summary)
    const provider = accounts.sources()[0]?.provider
    expect(await provider?.accountList()).toHaveLength(1)
    silent = true
    advance(LIST_TTL_MS + 1)
    const waiting = provider?.accountList()
    await vi.advanceTimersByTimeAsync(LIST_WAIT_MS)
    expect(await waiting).toHaveLength(1)

    const fresh = setup([row('z')], async () => await new Promise<never>(() => {}))
    const none = fresh.accounts.sources()[0]?.provider.accountList()
    await vi.advanceTimersByTimeAsync(LIST_WAIT_MS)
    expect(await none).toEqual([])
  })

  it('lists the accounts of an installed vault Account as references to ask, and no other kind', async () => {
    const { accounts } = setup([row('v', {}, vaultDescriptors), row('a')])
    const refs = await accounts.vaults()
    expect(refs.map((ref) => [ref.entryId, ref.accountId, ref.name])).toEqual([[`${ORIGIN}#v`, 'one', 'Savings (acct.example)']])
  })
})
