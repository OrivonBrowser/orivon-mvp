// What bounds the reads an installed Bitcoin Crypto makes while it prepares a request. The wallet counts only the reads it makes itself; a Crypto's own reads of `BTC_NET_0_1_READONLY` are calls
// of its host, which the router meters like any integration's call that serves a request: by the Crypto's principal and by the site at the root of the chain. Two things make that so, and
// each is shown here for the wallet package's Crypto and for one a person installed from anywhere else: the call into the Crypto's host serves the site that asked, and the router keeps one
// bucket for each Crypto and site. (The host's own nested call takes the chain's root from what it serves: `integration-host/tests/channel.test.ts`.)
import { describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Integration } from '../../../contracts/index.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { BTC_CRYPTO_DECLARATION, BTC_CRYPTO_DECLARATION_ID, WALLET_ADDRESS } from '../../../packages/wallet/integration/declaration.js'
import { installed, seeded } from '../../integrations/tests/support.js'
import type { SubsystemContext } from '../../registry.js'
import { hostedChannelsOf } from '../../standards/hosted-providers.js'
import { BUCKET_CAPACITY, createStandardRouter } from '../../standards/standard-router.js'
import type { CodeProvider, ProviderContext, ServedParties } from '../../standards/standard-router.js'
import { cryptoSource } from '../builtins.js'
import { installedCryptosOf } from '../installed-cryptos.js'

vi.mock('../../standards/hosted-providers.js', () => ({ hostedChannelsOf: vi.fn() }))

const SITE = 'https://shop.example'
const OTHER_SITE = 'https://other.example'
const WALLET_ORIGIN = `https://${WALLET_ADDRESS}`
const THIRD_PARTY_ORIGIN = 'https://crypto.example'
const THIRD_PARTY: Integration = { type: 'crypto', id: 'my-bitcoin', name: 'My Bitcoin', codes: ['BTC_0_1'], uses: [{ code: 'BTC_NET_0_1_READONLY', why: 'Reads the funding transactions.' }] }
const PACKAGE_PRINCIPAL = integrationPrincipal(WALLET_ORIGIN, BTC_CRYPTO_DECLARATION_ID) ?? ''
const THIRD_PARTY_PRINCIPAL = integrationPrincipal(THIRD_PARTY_ORIGIN, THIRD_PARTY.id) ?? ''
/** What a call that serves a request holds on `BTC_NET_0_1`, against `BUCKET_CAPACITY` for a call that serves none. */
const BTC_SERVING = 384
const READ_CODE = 'BTC_NET_0_1_READONLY'
/** The module the read code is a profile of: the code a provider lists. */
const NET_MODULE = 'BTC_NET_0_1'
const never = new AbortController().signal
/** A clock that stands still, so that no bucket refills while a test spends it. */
const STILL = Date.now()

const CRYPTOS = [
  { name: 'the wallet package\'s', principal: PACKAGE_PRINCIPAL, rows: () => installed(BTC_CRYPTO_DECLARATION, 'BTC_0_1', WALLET_ORIGIN) },
  { name: 'one a person installed', principal: THIRD_PARTY_PRINCIPAL, rows: () => installed(THIRD_PARTY, 'BTC_0_1', THIRD_PARTY_ORIGIN) }
] as const

/** The wallet's installed Cryptos over a registry that holds the build's rows and `row`, with a host that records what each call into it serves. */
function walletOver (row: ReturnType<typeof installed>, parties: ServedParties) {
  const entries = seeded(...cryptoSource(), row)
  const sent: Array<{ readonly code: string, readonly fn: string, readonly serves: { readonly caller: string, readonly onBehalfOf?: string } }> = []
  const channel = { call: async (call: { readonly code: string, readonly fn: string, readonly serves: { readonly caller: string, readonly onBehalfOf?: string } }) => { sent.push(call); return undefined } }
  vi.mocked(hostedChannelsOf).mockReturnValue({ channelFor: async () => channel } as never)
  const ctx = {
    standards: {
      router: { partiesOf: () => parties },
      view: { lookup: () => ({ functions: { read: { deadlineMs: 10_000 } } }), checkResult: () => ({ ok: true }) }
    },
    integrations: { entries: () => entries, revocationOf: () => undefined, grants: { get: () => undefined } },
    integrationHost: { lifetime: { skipped: () => false, strike: () => {} } }
  } as unknown as SubsystemContext
  return { cryptos: installedCryptosOf(ctx), sent }
}

const request = { scheme: 'secp256k1-ecdsa', path: 'm/84\'/0\'/0\'/0/0', payloadType: 'btc-psbt', payload: new Uint8Array(), context: {} } as never

describe('the call into an installed Crypto serves the site that asked', () => {
  for (const crypto of CRYPTOS) {
    it(`is made on behalf of the site the page is, for ${crypto.name} Crypto`, async () => {
      const { cryptos, sent } = walletOver(crypto.rows(), { caller: SITE })
      const answering = cryptos.cryptoFor('BTC_0_1', { addressFromKey: async () => null }, {} as ProviderContext)
      expect(answering?.by.browser).toBe(false)
      await answering?.read(request)
      expect(sent).toHaveLength(1)
      expect(sent[0]?.serves.onBehalfOf).toBe(SITE)
    })

    it(`is made on behalf of the site at the root of the chain when an integration asked for it, for ${crypto.name} Crypto`, async () => {
      const { cryptos, sent } = walletOver(crypto.rows(), { caller: THIRD_PARTY_PRINCIPAL, onBehalfOf: OTHER_SITE })
      await cryptos.cryptoFor('BTC_0_1', { addressFromKey: async () => null }, {} as ProviderContext)?.read(request)
      expect(sent[0]?.serves.onBehalfOf).toBe(OTHER_SITE)
    })
  }
})

describe('the reads a Crypto makes of the Bitcoin network are metered by the Crypto and the site', () => {
  const provider: CodeProvider = { id: 'p', name: 'p', where: 'here', codes: [NET_MODULE], call: async () => ({ raw: new Uint8Array([1, 2, 3]), height: null, confirmations: 0 }) }
  const build = () => createStandardRouter({ registry: createStandardRegistry(OFFICIAL_MODULES).asView(), providers: { providersFor: () => [provider], coreFor: () => [] }, now: () => STILL })
  const read = (caller: string, root: string | undefined) => ({ caller, ...(root === undefined ? {} : { onBehalfOf: root }), depth: 2, deadlineAt: Date.now() + 10_000, code: READ_CODE, fn: 'getTransaction', args: ['00'.repeat(32)] })
  async function code (promise: Promise<unknown>): Promise<string> {
    try {
      await promise
      return 'resolved'
    } catch (error) {
      return (error as { code?: string }).code ?? String(error)
    }
  }

  for (const crypto of CRYPTOS) {
    it(`holds the reads of ${crypto.name} Crypto for one site to the same figure, and leaves another site its own`, async () => {
      const router = build()
      for (let index = 0; index < BTC_SERVING; index++) await router.forBroker.call(read(crypto.principal, SITE), never)
      expect(await code(router.forBroker.call(read(crypto.principal, SITE), never))).toBe('limit')
      expect(await code(router.forBroker.call(read(crypto.principal, OTHER_SITE), never))).toBe('resolved')
    })
  }

  it('gives each Crypto a bucket of its own for the same site', async () => {
    const router = build()
    for (let index = 0; index < BTC_SERVING; index++) await router.forBroker.call(read(PACKAGE_PRINCIPAL, SITE), never)
    expect(await code(router.forBroker.call(read(PACKAGE_PRINCIPAL, SITE), never))).toBe('limit')
    expect(await code(router.forBroker.call(read(THIRD_PARTY_PRINCIPAL, SITE), never))).toBe('resolved')
  })

  it('would hold every site to one smaller bucket if a read served no chain, which is what naming the site prevents', async () => {
    const router = build()
    for (let index = 0; index < BUCKET_CAPACITY; index++) await router.forBroker.call(read(PACKAGE_PRINCIPAL, undefined), never)
    expect(await code(router.forBroker.call(read(PACKAGE_PRINCIPAL, undefined), never))).toBe('limit')
    expect(await code(router.forBroker.call(read(PACKAGE_PRINCIPAL, SITE), never))).toBe('resolved')
  })
})
