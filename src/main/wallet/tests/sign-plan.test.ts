import { bytesToHex } from '@noble/hashes/utils.js'
import { parseTransaction } from 'viem'
import { describe, expect, it } from 'vitest'
import { ETHFS_PRINCIPAL, PAYMENTS_PRINCIPAL } from '../../../broker/policy/principal.js'
import { encodeUpload } from '../../../protocols/ethfs/encoding.js'
import { FakeChain } from '../../../protocols/ethfs/tests/chain.test-helpers.js'
import { planWrite, signable } from '../../../protocols/ethfs/write.js'
import { createConnections } from '../connections.js'
import { createWalletConnect } from '../wallet-connect.js'
import { codeOf, INTEGRATION, SITE, walletFixture } from './wallet-fixture.js'
import type { WalletFixture } from './wallet-fixture.js'

async function series (count = 1): Promise<Array<ReturnType<typeof signable>>> {
  const chain = new FakeChain()
  const planned = []
  for (let i = 0; i < count; i++) {
    const upload = encodeUpload(new TextEncoder().encode(`file number ${String(i)}`), `site/f${String(i)}.txt`, { type: 'text/plain' })
    const plan = await planWrite(chain.reader(), { chainId: 1, filename: upload.filename, content: upload.content, metadata: upload.metadata })
    planned.push(...plan.transactions.map(signable))
  }
  return planned
}

/** The series as main asks for it: through the internal door, for the site that uploads, on the tab that asked. */
const sign = async (fixture: WalletFixture, transactions: unknown, options: { sender?: number, background?: true } = {}): Promise<unknown> =>
  await fixture.router.callInternal(ETHFS_PRINCIPAL, 'ETH_0_1', 'signTransactions', [transactions], { onBehalfOf: SITE, ...options })

describe('a series signing through the wallet', () => {
  it('asks once for the whole series on the tab of the site, and signs every transaction after the one Confirm', async () => {
    const fixture = await walletFixture()
    fixture.auto.answer = 'confirm'
    const tab = fixture.newTab(4)
    const planned = await series(2)
    expect(planned).toHaveLength(4)
    const signed = await sign(fixture, planned, { sender: 4 }) as Uint8Array[]
    expect(signed).toHaveLength(4)
    expect(fixture.sheets).toHaveLength(1)
    expect(fixture.sheets[0]?.contents).toBe(tab)
    expect(fixture.sheets[0]?.spec.asker).toMatchObject({ kind: 'site', origin: SITE })
    const facts = JSON.stringify(fixture.sheets[0]?.spec.facts)
    expect(facts).toContain('Store 2 files on EthFS with 4 transactions')
    expect(facts).toContain('site/f0.txt')
    expect(facts).toContain('Nonces')
    expect(fixture.operate).toHaveBeenCalledTimes(4)
    expect(fixture.log.recent().map((entry) => [entry.principal, entry.outcome])).toEqual(Array.from({ length: 4 }, () => [SITE, 'signed']))
  })

  it('signs from the address the site was given, and from the main one only when it has none of its own', async () => {
    const fixture = await walletFixture()
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    const planned = await series(1)
    const main = await fixture.service.siteAddress(SITE, 'ETH_0_1')
    await sign(fixture, planned, { sender: 4 })
    const fromMain = fixture.sheets[0]?.spec.facts
    const connections = createConnections({ triage: fixture.triage, log: () => {} })
    const offer = await createWalletConnect({ service: fixture.service, triage: fixture.triage, connections }).offer(SITE, SITE, [{ code: 'ETH_0_1', group: 'addresses' }], { unlock: false, autoConnectOn: true })
    await offer?.settle('asked', { codes: ['ETH_0_1'], separate: true })
    const own = await fixture.service.siteAddress(SITE, 'ETH_0_1')
    expect(main.ok && own.ok && main.address.path !== own.address.path).toBe(true)
    fixture.operate.mockClear()
    await sign(fixture, planned, { sender: 4 })
    const signers = fixture.operate.mock.calls.map((call) => JSON.stringify(call))
    expect(own.ok && signers.every((line) => line.includes(own.address.path))).toBe(true)
    expect(main.ok && signers.some((line) => line.includes(main.address.path))).toBe(false)
    expect(JSON.stringify(fixture.sheets[1]?.spec.facts)).not.toBe(JSON.stringify(fromMain))
  })

  it('signs exactly the transactions it showed: the same destinations and data, nonces in order from the account\'s count', async () => {
    const fixture = await walletFixture()
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    const seen = fixture.reply.eth
    fixture.reply.eth = (fn, args) => fn === 'getTransactionCount' ? 7 : seen(fn, args)
    const planned = await series(1)
    const signed = await sign(fixture, planned, { sender: 4 }) as Uint8Array[]
    const parsed = signed.map((raw) => parseTransaction(`0x${bytesToHex(raw)}`))
    expect(parsed.map((tx) => tx.nonce)).toEqual([7, 8])
    expect(parsed.map((tx) => tx.to?.toLowerCase())).toEqual(planned.map((tx) => tx.to.toLowerCase()))
    expect(parsed.map((tx) => tx.data)).toEqual(planned.map((tx) => `0x${bytesToHex(tx.data)}`))
    expect(JSON.stringify(fixture.sheets[0]?.spec.facts)).toContain('7 to 8')
  })

  it('reads the chain once for the whole series, not once for each transaction', async () => {
    const fixture = await walletFixture()
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    await sign(fixture, await series(3), { sender: 4 })
    const count = (fn: string): number => fixture.netCalls.filter((call) => call.fn === fn).length
    expect(count('getTransactionCount')).toBe(1)
    expect(count('gasPrice')).toBeLessThanOrEqual(1)
    // The wallet reads the chain id once to place the transactions and the Crypto once to prepare: two for the whole series, never one each.
    expect(count('chainId')).toBeLessThanOrEqual(2)
  })

  it('signs nothing when the person rejects, and nothing when the sheet closes', async () => {
    const fixture = await walletFixture()
    fixture.newTab(4)
    fixture.auto.answer = 'reject'
    expect(await codeOf(sign(fixture, await series(1), { sender: 4 }))).toBe('denied')
    fixture.auto.answer = 'cancelled'
    expect(await codeOf(sign(fixture, await series(1), { sender: 4 }))).toBe('closed')
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('asks nowhere when no tab asked or the tab is not one, and on the wallet\'s page for an integration\'s own work, naming it', async () => {
    const fixture = await walletFixture()
    fixture.auto.answer = 'confirm'
    const planned = await series(1)
    expect(await codeOf(sign(fixture, planned))).toBe('closed')
    expect(await codeOf(sign(fixture, planned, { sender: 99 }))).toBe('closed')
    expect(await codeOf(sign(fixture, planned, { background: true }))).toBe('closed')
    expect(fixture.sheets).toEqual([])
    const signed = await fixture.router.callInternal(ETHFS_PRINCIPAL, 'ETH_0_1', 'signTransactions', [planned], { onBehalfOf: INTEGRATION, background: true }) as Uint8Array[]
    expect(signed).toHaveLength(2)
    expect(fixture.sheets[0]?.anchored).toEqual({ kind: 'integration', principal: INTEGRATION })
    expect(JSON.stringify(fixture.sheets[0]?.spec.asker)).toContain('attila.example')
  })

  it('is the EthFS node\'s alone: no page, no look-alike name and no other internal caller can ask for a series', async () => {
    const fixture = await walletFixture()
    fixture.auto.answer = 'confirm'
    const tab = fixture.newTab(4)
    const planned = await series(1)
    expect(await codeOf(fixture.call('ETH_0_1', 'signTransactions', [planned], { tab }))).toBe('denied')
    expect(await codeOf(fixture.call('ETH_0_1', 'signTransactions', [planned], { caller: ETHFS_PRINCIPAL, tab }))).toBe('denied')
    expect(await codeOf(fixture.call('ETH_0_1', 'signTransactions', [planned], { caller: ETHFS_PRINCIPAL, onBehalfOf: SITE, sender: 4 }))).toBe('denied')
    expect(await codeOf(fixture.router.callInternal(PAYMENTS_PRINCIPAL, 'ETH_0_1', 'signTransactions', [planned], { onBehalfOf: SITE, sender: 4 }))).toBe('denied')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('refuses a member the Ethereum Crypto does not accept, and a series over the limit, before any sheet', async () => {
    const fixture = await walletFixture()
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    const planned = await series(1)
    expect(await codeOf(sign(fixture, planned.map((tx, i) => i === 1 ? { ...tx, chainId: 11155111 } : tx), { sender: 4 }))).toBe('invalid')
    expect(await codeOf(sign(fixture, [], { sender: 4 }))).toBe('invalid')
    expect(await codeOf(sign(fixture, Array.from({ length: 257 }, () => planned[0]), { sender: 4 }))).toBe('invalid')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('asks nothing else of the wallet for the EthFS node but the address a series is signed from: the chain or a single transaction is denied', async () => {
    const fixture = await walletFixture()
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    const ask = async (fn: string, args: unknown[]): Promise<string> => await codeOf(fixture.router.callInternal(ETHFS_PRINCIPAL, 'ETH_0_1', fn, args, { onBehalfOf: SITE, sender: 4 }))
    expect(await ask('chainId', [])).toBe('denied')
    expect(await ask('signTransaction', [(await series(1))[0]])).toBe('denied')
    expect(fixture.sheets).toEqual([])
  })

  it('answers the EthFS node the address a series for the site is signed from, which is the From of the sheet', async () => {
    const fixture = await walletFixture()
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    const answered = await fixture.router.callInternal(ETHFS_PRINCIPAL, 'ETH_0_1', 'getAddresses', [], { onBehalfOf: SITE, sender: 4 }) as string[]
    expect(answered).toHaveLength(1)
    expect(answered[0]).toMatch(/^0x[0-9a-fA-F]{40}$/)
    await sign(fixture, await series(1), { sender: 4 })
    expect(JSON.stringify(fixture.sheets[0]?.spec.facts)).toContain(answered[0])
    expect(fixture.sheets).toHaveLength(1)
  })
})
