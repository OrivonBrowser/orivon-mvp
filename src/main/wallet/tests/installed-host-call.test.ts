// What time a call into an installed Address list or Crypto is given. The function's deadline (`deadlineMs` of the standard) is the time the integration has to answer once its host is ready:
// the host's start, which is bounded by its own checks, is not part of it, and a call made inside a site's call still ends with that call.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { ORIGIN, installed, seeded } from '../../integrations/tests/support.js'
import type { SubsystemContext } from '../../registry.js'
import type { CallContext } from '../../../standards/call-context.js'
import { hostedChannelsOf } from '../../standards/hosted-providers.js'
import type { ProviderContext } from '../../standards/standard-router.js'
import { cryptoSource } from '../builtins.js'
import { installedCryptosOf } from '../installed-cryptos.js'

vi.mock('../../standards/hosted-providers.js', () => ({ hostedChannelsOf: vi.fn() }))

const SITE = 'https://shop.example'
const BEGAN = 1_000_000
const COLD_START_MS = 4_000
const DESCRIBE_MS = 5_000
const READ_MS = 10_000
const LIST: Integration = { type: 'address-list', id: 'my-list', name: 'My accounts', codes: ['ETH_0_1'] }
const CRYPTO: Integration = { type: 'crypto', id: 'my-ethereum', name: 'My Ethereum', codes: ['ETH_0_1'] }
const request = { scheme: 'secp256k1-ecdsa', path: 'm/44\'/60\'/0\'/0/0', payloadType: 'eth-personal-message', payload: new Uint8Array(), context: {} } as never

interface Sent { readonly fn: string, readonly deadlineAt: number }

/** The wallet's installed rows over a host that takes `startMs` to be ready, and records the deadline each call into it carries. */
function walletOver (row: ReturnType<typeof installed>, startMs: number) {
  const sent: Sent[] = []
  const channel = { call: async (call: Sent) => { sent.push(call); return undefined } }
  vi.mocked(hostedChannelsOf).mockReturnValue({ channelFor: async () => { vi.setSystemTime(Date.now() + startMs); return channel } } as never)
  const ctx = {
    standards: {
      router: { partiesOf: () => ({ caller: SITE }) },
      view: { lookup: () => ({ functions: { describe: { deadlineMs: DESCRIBE_MS }, read: { deadlineMs: READ_MS } } }), checkResult: () => ({ ok: true }) }
    },
    integrations: { entries: () => seeded(...cryptoSource(), row), revocationOf: () => undefined, grants: { get: () => undefined } },
    integrationHost: { lifetime: { skipped: () => false, strike: () => {} } }
  } as unknown as SubsystemContext
  return { cryptos: installedCryptosOf(ctx), sent }
}

describe('the time a call into an installed host is given', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(BEGAN)
  })
  afterEach(() => { vi.useRealTimers() })

  it('counts an Address list\'s describe from the host being ready, so a cold start does not take its time', async () => {
    const cold = walletOver(installed(LIST, 'ETH_0_1', ORIGIN), COLD_START_MS)
    await cold.cryptos.offers({ code: 'ETH_0_1', settled: true })
    expect(cold.sent.map(({ fn }) => fn)).toEqual(['describe'])
    expect(cold.sent[0]?.deadlineAt).toBe(BEGAN + COLD_START_MS + DESCRIBE_MS)
  })

  it('gives a host that was ready the same time from the call', async () => {
    const warm = walletOver(installed(LIST, 'ETH_0_1', ORIGIN), 0)
    await warm.cryptos.offers({ code: 'ETH_0_1', settled: true })
    expect(warm.sent[0]?.deadlineAt).toBe(BEGAN + DESCRIBE_MS)
  })

  it('ends a call made inside a site\'s call with that call, however long its host took to start', async () => {
    const { cryptos, sent } = walletOver(installed(CRYPTO, 'ETH_0_1', ORIGIN), COLD_START_MS)
    const serving = { depth: 1, deadlineAt: BEGAN + COLD_START_MS + 2_000, signal: new AbortController().signal } as unknown as ProviderContext
    await cryptos.cryptoFor('ETH_0_1', { addressFromKey: async () => null }, serving)?.read(request)
    // The function's own time is ten seconds from the host being ready, the site's call has two: the call ends where the site's does, less the margin a nested call keeps.
    expect(sent).toHaveLength(1)
    expect(sent[0]?.deadlineAt).toBeLessThan(BEGAN + COLD_START_MS + 2_000)
    expect(sent[0]?.deadlineAt).toBeGreaterThan(BEGAN + COLD_START_MS)
  })

  it('refuses a call made inside a site\'s call whose time the host\'s start used up, and asks the host nothing', async () => {
    const { cryptos, sent } = walletOver(installed(CRYPTO, 'ETH_0_1', ORIGIN), COLD_START_MS)
    const serving = { depth: 1, deadlineAt: BEGAN + COLD_START_MS, signal: new AbortController().signal } as unknown as ProviderContext
    expect(await cryptos.cryptoFor('ETH_0_1', { addressFromKey: async () => null }, serving)?.read(request)).toEqual({ ok: false, reason: 'unavailable' })
    expect(sent).toEqual([])
  })
})

describe('whether a send left the browser', () => {
  /** The wallet's money over a host that makes the calls `makes` while it answers `send`, and says `sent` whatever they came to. */
  const sending = async (makes: ReadonlyArray<{ readonly code: string, readonly group: string }>): Promise<string | undefined> => {
    const channel = { call: async ({ serves }: { readonly serves: CallContext }) => { for (const call of makes) serves.handed?.(call); return 'sent' } }
    vi.mocked(hostedChannelsOf).mockReturnValue({ channelFor: async () => channel } as never)
    const nodeKinds: Readonly<Record<string, string>> = { ETH_NET_0_1: 'chain', ETH_PRICE_0_1: 'price' }
    const ctx = {
      standards: { router: { partiesOf: () => ({ caller: SITE }) }, view: { lookup: (code: string) => ({ nodeKind: nodeKinds[code], functions: { send: { deadlineMs: READ_MS } } }), checkResult: () => ({ ok: true }) } },
      integrations: { entries: () => seeded(...cryptoSource(), installed(CRYPTO, 'ETH_0_1', ORIGIN)), revocationOf: () => undefined, grants: { get: () => undefined } },
      integrationHost: { lifetime: { skipped: () => false, strike: () => {} } }
    } as unknown as SubsystemContext
    return await installedCryptosOf(ctx).moneyFor('ETH_0_1')?.send('00')
  }

  it('is no while its Crypto only read the chain, whatever the Crypto says, and may be yes once anything else was asked', async () => {
    expect(await sending([])).toBe('unsent')
    expect(await sending([{ code: 'ETH_NET_0_1', group: 'read' }])).toBe('unsent')
    expect(await sending([{ code: 'ETH_NET_0_1', group: 'read' }, { code: 'ETH_NET_0_1', group: 'broadcast' }])).toBe('sent')
    expect(await sending([{ code: 'ETH_PRICE_0_1', group: 'read' }])).toBe('sent')
    expect(await sending([{ code: 'UNKNOWN_0_1', group: 'read' }])).toBe('sent')
  })
})
