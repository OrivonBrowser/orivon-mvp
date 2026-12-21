import { describe, expect, it } from 'vitest'
import type { AddressListIntegration, CodeHandle, CryptoIntegration, IntegrationCallContext, OrivonUse } from '../../../contracts/index.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { createEthCrypto } from '../../../packages/wallet/eth/crypto.js'
import { createTransactionReader } from '../../../packages/wallet/btc/net.js'
import { createBtcRules } from '../../../packages/wallet/btc/provider.js'
import { createChainReader } from '../../../packages/wallet/eth/net.js'
import { createEthRules } from '../../../packages/wallet/eth/provider.js'
import { conformanceNet } from '../../../wallet/eth/conformance.js'
import { createNostrCrypto } from '../../../packages/wallet/nostr/crypto.js'
import { rulesHost } from '../../wallet/tests/crypto-host.js'
import type { Tweak } from '../../wallet/tests/crypto-host.js'
import type { ListAnswer, ListDescriber } from '../carried-checks.js'
import type { ConformanceDeps } from '../conformance-at-install.js'
import type { CheckNetworks, StartedNode } from '../node-hosting.js'
import { checkWalletCode, walletCodeRefusals } from '../wallet-code-checks.js'

const registry = createStandardRegistry(OFFICIAL_MODULES as readonly StandardModule[])
const nostr: CryptoIntegration = { type: 'crypto', id: 'test-nostr', name: 'Test Nostr', codes: ['NOSTR_0_1'] }
const ethereum: CryptoIntegration = { type: 'crypto', id: 'test-eth', name: 'Test Ethereum', codes: ['ETH_0_1'] }
const bitcoin: CryptoIntegration = { type: 'crypto', id: 'test-btc', name: 'Test Bitcoin', codes: ['BTC_0_1'] }
const list: AddressListIntegration = { type: 'address-list', id: 'my-list', name: 'My accounts', codes: ['ETH_0_1'] }

interface Hosts { ended: number, started: number }

function depsOf (invoke: StartedNode | 'unstarted' | 'none', counts: Hosts = { ended: 0, started: 0 }): ConformanceDeps {
  const base = { files: { origin: 'https://crypto.example', read: async () => undefined }, registry }
  if (invoke === 'none') return base
  return {
    ...base,
    startNode: async () => {
      counts.started += 1
      return invoke === 'unstarted' ? { ok: false, reason: 'down' } : invoke
    }
  }
}

const started = (invokeFor: (code: string) => (fn: string, args: readonly unknown[]) => Promise<unknown>, counts: Hosts = { ended: 0, started: 0 }, end: () => Promise<void> = async () => { counts.ended += 1 }): StartedNode =>
  ({ ok: true, invokeFor: invokeFor as never, end })

const cryptoHost = (inner = createNostrCrypto(), tweak?: Tweak, counts?: Hosts): StartedNode => started(() => rulesHost(inner, tweak).call, counts)

describe('the coins an installed Crypto and Address list may list', () => {
  it.each([
    [nostr, 0],
    [ethereum, 0],
    [bitcoin, 0],
    [{ type: 'crypto', id: 'xmr', name: 'Xmr', codes: ['NOSTR_0_1', 'XMR_0_1'] }, 1],
    [list, 0],
    [{ type: 'address-list', id: 'btc-list', name: 'Btc list', codes: ['BTC_0_1', 'NOSTR_0_1'] }, 0],
    [{ type: 'address-list', id: 'xmr-list', name: 'Xmr list', codes: ['XMR_0_1'] }, 1],
    [{ type: 'account', id: 'a', name: 'A' }, 0]
  ])('%j is refused %i time(s)', (declaration, refusals) => {
    expect(walletCodeRefusals(declaration as never)).toHaveLength(refusals)
  })

  it('says which coins it can run an installed Crypto for', () => {
    expect(walletCodeRefusals({ type: 'crypto', codes: ['XMR_0_1'] })[0]).toMatchObject({ code: 'wallet-coin', words: 'This version of Orivon can run a crypto only for ETH_0_1 and BTC_0_1 and NOSTR_0_1, not for XMR_0_1.' })
  })

  it('runs an installed Crypto for a coin it has a test for, Bitcoin among them, and for no coin it has none for', () => {
    expect(walletCodeRefusals({ type: 'crypto', codes: ['BTC_0_1'] })).toEqual([])
    expect(walletCodeRefusals({ type: 'crypto', codes: ['BTC_0_1', 'XMR_0_1'] })[0]).toMatchObject({ code: 'wallet-coin' })
  })
})

describe('the tests of an installed Crypto', () => {
  it('runs the coin\'s vectors through the proxy over a test Account, counts what it answered, and ends the host', async () => {
    const counts = { ended: 0, started: 0 }
    const checked = await checkWalletCode(nostr, depsOf(cryptoHost(undefined, undefined, counts), counts))
    if (!('report' in checked) || checked.report === undefined) throw new Error('refused')
    expect(checked.report.failed).toEqual([])
    expect(checked.report.answered).toBeGreaterThan(0)
    expect(checked.report.passed).toBe(checked.report.ran)
    expect(counts).toEqual({ started: 1, ended: 1 })
  })

  it('does the same for Ethereum', async () => {
    const checked = await checkWalletCode(ethereum, depsOf(cryptoHost(createEthCrypto({ net: conformanceNet }))))
    expect('report' in checked && checked.report?.answered).toBeGreaterThan(0)
  })

  it('refuses a Crypto whose request is not the one it was sent a key for, with the count that failed', async () => {
    const hostile: Tweak = (fn, answer) => fn === 'prepare' && typeof answer === 'object' && answer !== null && answer['ok'] === true
      ? { ...answer, request: { ...(answer['request'] as object), path: 'm/44\'/1237\'/9\'/0/0' } }
      : answer
    const counts = { ended: 0, started: 0 }
    const checked = await checkWalletCode(nostr, depsOf(cryptoHost(createNostrCrypto(), hostile, counts), counts))
    expect(checked).toMatchObject({ refusal: { code: 'conformance-failed' } })
    expect('refusal' in checked && checked.refusal.words).toMatch(/^Test Nostr did not pass the tests for NOSTR_0_1: \d+ of \d+ failed\.$/)
    expect(counts.ended).toBe(1)
  })

  it('refuses a Crypto that spells an address another way', async () => {
    const checked = await checkWalletCode(nostr, depsOf(cryptoHost(createNostrCrypto(), (fn, answer) => fn === 'addressFromKey' ? `${String(answer)}x` : answer)))
    expect(checked).toMatchObject({ refusal: { code: 'conformance-failed' } })
  })

  it('refuses one that answers nothing', async () => {
    const checked = await checkWalletCode(nostr, depsOf(started(() => async () => { throw new Error('down') })))
    expect(checked).toMatchObject({ refusal: { code: 'conformance-failed' } })
  })

  it('is refused as not tested when the build cannot start a host, and as not started when the host does not come up', async () => {
    expect(await checkWalletCode(nostr, depsOf('none'))).toMatchObject({ refusal: { code: 'node-unchecked' } })
    expect(await checkWalletCode(nostr, depsOf('unstarted'))).toMatchObject({ refusal: { code: 'node-not-started', detail: 'down' } })
  })

  it('is refused when its host does not leave after the tests', async () => {
    const checked = await checkWalletCode(nostr, depsOf(started(() => rulesHost(createNostrCrypto()).call, undefined, async () => { throw new Error('stuck') })))
    expect(checked).toMatchObject({ refusal: { code: 'node-not-stopped' } })
  })
})

describe('the tests of an installed Address list', () => {
  const described = (answer: unknown): StartedNode => started(() => async (fn) => {
    if (fn === 'describe') return answer
    throw Object.assign(new Error('no'), { code: 'invalid' })
  })

  it('accepts a path inside the coin\'s keys that cannot hand two sites one address, and counts the description as an answered test', async () => {
    const checked = await checkWalletCode(list, depsOf(described({ kind: 'derivation', pathTemplate: 'm/44\'/60\'/0\'/1/{i}' })))
    if (!('report' in checked) || checked.report === undefined) throw new Error('refused')
    expect(checked.report.answered).toBeGreaterThanOrEqual(1)
    expect(checked.report.failed).toEqual([])
    expect(checked.lists).toEqual({ ETH_0_1: '["derivation","m/44\'/60\'/0\'/1/{i}",null]' })
  })

  it.each([
    ['a list that follows no standard', 7, 'does not follow the standard'],
    ['a path with no {i}', { kind: 'derivation', pathTemplate: 'm/44\'/60\'/0\'/1/0' }, 'does not follow the standard'],
    ['a path outside the keys of the coin', { kind: 'derivation', pathTemplate: 'm/84\'/0\'/0\'/0/{i}' }, 'is outside the keys of the coin'],
    ['a path that gives another site\'s address', { kind: 'derivation', pathTemplate: 'm/44\'/60\'/1\'/0/{i}' }, 'would give an address that Ledger Live path gives to another site']
  ])('refuses %s', async (_name, answer, why) => {
    const checked = await checkWalletCode(list, { ...depsOf(described(answer)), offeredLists: () => [{ label: 'Ledger Live path', pathTemplate: 'm/44\'/60\'/{i}\'/0/0' }] })
    expect(checked).toMatchObject({ refusal: { code: 'list-unusable', words: `My accounts gave a path for ETH_0_1 that ${why}, so it is not added.` } })
  })

  it('holds a list to the lists the wallet offers already and to nothing when it offers none', async () => {
    const answer = described({ kind: 'derivation', pathTemplate: 'm/44\'/60\'/1\'/0/{i}' })
    expect(await checkWalletCode(list, depsOf(answer))).toMatchObject({ lists: { ETH_0_1: expect.any(String) } })
    expect(await checkWalletCode(list, { ...depsOf(answer), offeredLists: (code) => code === 'BTC_0_1' ? [] : [{ label: 'Ledger Live path', pathTemplate: 'm/44\'/60\'/{i}\'/0/0' }] })).toMatchObject({ refusal: { code: 'list-unusable' } })
    expect(await checkWalletCode(list, { ...depsOf(answer), offeredLists: () => [] })).toMatchObject({ lists: { ETH_0_1: expect.any(String) } })
  })

  it('refuses a list that only shows addresses, since nothing of this version of Orivon shows them', async () => {
    expect(await checkWalletCode(list, depsOf(described({ kind: 'fixed' })))).toMatchObject({ refusal: { code: 'list-unusable' } })
  })
})

describe('the tests of a Crypto that reads the chain through its host', () => {
  type Rules = ReturnType<typeof createEthRules>

  /** What the host of the wallet package's Crypto does: its rules answer the proxy, and the chain is read through the handle `use` gives, which only the networks the check names can answer. */
  function hosted (rules: Rules, networks: CheckNetworks | undefined): StartedNode {
    const handleOf = (network: CheckNetworks[string]): CodeHandle => new Proxy({}, { get: (_target, name) => name === 'then' ? undefined : async (...args: unknown[]) => await network(String(name), args) }) as unknown as CodeHandle
    const use = (async (code: string) => networks !== undefined && Object.hasOwn(networks, code) ? handleOf(networks[code] as CheckNetworks[string]) : null) as unknown as OrivonUse
    const context = { depth: 1, deadlineAt: Number.POSITIVE_INFINITY, signal: new AbortController().signal, use, progress: () => {}, prove: () => {} } as unknown as IntegrationCallContext
    return started(() => async (fn, args) => await (rules[fn] as (context: IntegrationCallContext, ...given: readonly unknown[]) => unknown)(context, ...args))
  }
  const ethRules = (): Rules => createEthRules({ reader: createChainReader(() => 0) })
  const btcRules = (): Rules => createBtcRules({ reader: createTransactionReader() })

  /** The host the install starts, given the networks the check asked it to be tested with, or not given them. */
  const depsGiven = (rules: () => Rules, withNetworks: boolean, seen: Array<CheckNetworks | undefined> = []): ConformanceDeps => ({
    files: { origin: 'https://crypto.example', read: async () => undefined },
    registry,
    startNode: async (_declaration, networks) => { seen.push(networks); return hosted(rules(), withNetworks ? networks : undefined) }
  })

  it('names the chain its vectors read, which answers the chain\'s id and no other read', async () => {
    const seen: Array<CheckNetworks | undefined> = []
    await checkWalletCode(ethereum, depsGiven(ethRules, true, seen))
    const network = seen[0]?.['ETH_NET_0_1_READONLY']
    expect(network).toBeDefined()
    expect(await network?.('chainId', [])).toBe(1)
    await expect(network?.('getBalance', ['0x00', 'latest'])).rejects.toThrow()
  })

  it('names for a Bitcoin Crypto a chain that holds no transaction, and refuses every other read', async () => {
    const seen: Array<CheckNetworks | undefined> = []
    await checkWalletCode(bitcoin, depsGiven(btcRules, true, seen))
    const network = seen[0]?.['BTC_NET_0_1_READONLY']
    expect(network).toBeDefined()
    expect(await network?.('getTransaction', ['00'.repeat(32)])).toBeNull()
    await expect(network?.('getUTXOs', ['bc1q'])).rejects.toThrow()
  })

  it('passes the vectors of each coin when the host is answered by its chain', async () => {
    for (const [declaration, rules] of [[ethereum, ethRules], [bitcoin, btcRules]] as const) {
      const checked = await checkWalletCode(declaration, depsGiven(rules, true))
      expect('report' in checked && checked.report?.failed).toEqual([])
      expect('report' in checked && checked.report?.answered).toBeGreaterThan(0)
    }
  })

  it('names no chain for a Crypto of a coin that reads none, nor for an Address list', async () => {
    const seen: Array<CheckNetworks | undefined> = []
    await checkWalletCode(nostr, depsGiven(ethRules, true, seen))
    await checkWalletCode(list, depsGiven(ethRules, true, seen))
    expect(seen).toEqual([undefined, undefined])
  })

  it('fails the vectors that read the chain when nothing answers the host\'s use of the code', async () => {
    const checked = await checkWalletCode(ethereum, depsGiven(ethRules, false))
    expect(checked).toMatchObject({ refusal: { code: 'conformance-failed' } })
    expect('refusal' in checked && checked.refusal.words).toMatch(/Test Ethereum did not pass the tests for ETH_0_1: 6 of 15 failed\./)
  })
})

describe('what an Address list or a Crypto the build carries is held to with no host', () => {
  const metamask: ListAnswer = { kind: 'derivation', pathTemplate: 'm/44\'/60\'/0\'/1/{i}' }
  const carriedOf = (describe: ListDescriber, counts: Hosts, over: Partial<ConformanceDeps> = {}): ConformanceDeps => ({ ...depsOf(cryptoHost(undefined, undefined, counts), counts), carriedChecks: { describe }, ...over })

  it('pins a list under the description the build declares, counts no test, and starts no host', async () => {
    const counts = { ended: 0, started: 0 }
    const checked = await checkWalletCode(list, carriedOf(() => metamask, counts))
    expect(checked).toEqual({ report: undefined, lists: { ETH_0_1: '["derivation","m/44\'/60\'/0\'/1/{i}",null]' } })
    expect(counts).toEqual({ started: 0, ended: 0 })
  })

  it('pins the same text the list would be pinned under when its page answers the same description', async () => {
    const answered = await checkWalletCode(list, depsOf(started(() => async (fn) => {
      if (fn === 'describe') return metamask
      throw Object.assign(new Error('no'), { code: 'invalid' })
    })))
    const carried = await checkWalletCode(list, carriedOf(() => metamask, { ended: 0, started: 0 }))
    expect('lists' in carried && carried.lists).toEqual('lists' in answered && answered.lists)
  })

  it('asks the description by the declaration\'s id and each of its codes', async () => {
    const asked: string[] = []
    await checkWalletCode({ type: 'address-list', id: 'two', name: 'Two', codes: ['ETH_0_1', 'NOSTR_0_1'] }, carriedOf((id, code) => { asked.push(`${id} ${code}`); return code === 'ETH_0_1' ? metamask : { kind: 'derivation', pathTemplate: 'm/44\'/1237\'/{i}\'/0/0' } }, { ended: 0, started: 0 }))
    expect(asked).toEqual(['two ETH_0_1', 'two NOSTR_0_1'])
  })

  it('refuses a list the build declares no description for, never pinning it blind', async () => {
    const counts = { ended: 0, started: 0 }
    expect(await checkWalletCode(list, carriedOf(() => undefined, counts))).toMatchObject({ refusal: { code: 'list-unusable', words: 'The build\'s listing of My accounts declares no description for ETH_0_1, so it is not added.' } })
    expect(counts.started).toBe(0)
  })

  it.each([
    ['a description that only shows addresses', { kind: 'fixed' } as ListAnswer, 'only shows addresses, which this version of Orivon cannot show yet'],
    ['a path outside the keys of the coin', { kind: 'derivation', pathTemplate: 'm/84\'/0\'/0\'/0/{i}' } as ListAnswer, 'is outside the keys of the coin'],
    ['a path with no {i}', { kind: 'derivation', pathTemplate: 'm/44\'/60\'/0\'/1/0' } as ListAnswer, 'is not a path with exactly one {i}'],
    ['a spelling of the key the coin does not have', { kind: 'derivation', pathTemplate: 'm/44\'/60\'/0\'/1/{i}', format: 'no-such-spelling' } as ListAnswer, 'names a spelling of the key the coin does not have'],
    ['a path that gives another site\'s address', { kind: 'derivation', pathTemplate: 'm/44\'/60\'/1\'/0/{i}' } as ListAnswer, 'would give an address that Ledger Live path gives to another site']
  ])('still refuses %s', async (_name, answer, why) => {
    const checked = await checkWalletCode(list, carriedOf(() => answer, { ended: 0, started: 0 }, { offeredLists: () => [{ label: 'Ledger Live path', pathTemplate: 'm/44\'/60\'/{i}\'/0/0' }] }))
    expect(checked).toMatchObject({ refusal: { code: 'list-unusable', words: `My accounts gave a path for ETH_0_1 that ${why}, so it is not added.` } })
  })

  it('refuses a description longer than the page of a list may give', async () => {
    const long: ListAnswer = { kind: 'derivation', pathTemplate: `m/44'/60'/${'0/'.repeat(200)}{i}` }
    expect(await checkWalletCode(list, carriedOf(() => long, { ended: 0, started: 0 }))).toMatchObject({ refusal: { code: 'list-unusable', words: 'My accounts gave a path for ETH_0_1 that is longer than a path may be, so it is not added.' } })
  })

  it('refuses a Crypto whose module this build does not hold, as the host path does, without a host', async () => {
    const counts = { ended: 0, started: 0 }
    const without = { ...carriedOf(() => undefined, counts), registry: createStandardRegistry([]) }
    expect(await checkWalletCode(nostr, without)).toMatchObject({ refusal: { code: 'conformance-failed' } })
    expect(counts.started).toBe(0)
  })

  it('adds a Crypto with no test and no host', async () => {
    const counts = { ended: 0, started: 0 }
    expect(await checkWalletCode(nostr, carriedOf(() => undefined, counts))).toEqual({ report: undefined })
    expect(counts.started).toBe(0)
  })
})
