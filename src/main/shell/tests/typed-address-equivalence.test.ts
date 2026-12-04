import { afterEach, describe, expect, it, vi } from 'vitest'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import { parseOmniboxInput } from '../../browsing/omnibox.js'
import { gatewayRedirectFor } from '../../name-gateways/gateway-rule.js'
import { GATEWAY_TABLE } from '../../name-gateways/gateway-table.js'
// The gateways in force for this file: the two a name resolver of `.eth` lists.
GATEWAY_TABLE.set([{ host: 'eth.limo', namespace: '.eth' }, { host: 'eth.link', namespace: '.eth' }])

// The address bar and `typedAddress` must read every typed text alike. The oracle is the rule as `resolveTarget` wrote it before it was shared:
// parseOmniboxInput with the browser's two records, then the gateway.
vi.mock('../../dev/eth-resolver.js', () => ({ isDevEthName: (host: string) => host === 'dev.eth' }))
vi.mock('../../route/outside-dns.js', () => ({ isNameOutsideDns: (host: string) => host.endsWith('.alt') }))
vi.mock('../tab-factory.js', () => ({ BLANK_URL: 'about:blank' }))
vi.mock('../load-in-tab.js', () => ({ repartitionForTarget: vi.fn(() => false) }))
vi.mock('../tab-view.js', () => ({ EXIT_FULLSCREEN_WORLD_ID: 1001 }))

const { isDevEthName } = await import('../../dev/eth-resolver.js')
const { isNameOutsideDns } = await import('../../route/outside-dns.js')
const { typedAddress } = await import('../../browsing/typed-address.js')
const { openWebContent } = await import('../../startup/web-ready.js')
const { navigateTab } = await import('../tab-navigation.js')
// Web pages may load: tab-navigation-web-ready.test.ts is the one that holds the gate shut.
openWebContent()
type Env = Parameters<typeof navigateTab>[0]

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const HASH = '1234567890abcdef'.repeat(4)
const search = (query: string): string => `https://search.example/?q=${encodeURIComponent(query)}`
const INPUTS = [
  'vitalik.eth', 'https://vitalik.eth/x', 'name.alt', 'dev.eth', 'example.com', 'http://example.com', `ipfs://${CID}/a`, 'ipfs://vitalik.eth/', `bzz://${HASH}/`,
  'fixproto://hello/', 'vitalik.eth.limo', 'https://vitalik.eth.limo/page?q=1#f', 'two words', '? example.com', 'localhost:3000', 'javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', '   '
]
const GATEWAYS: ReadonlyArray<[string, ((url: string) => string | undefined) | undefined]> = [
  ['no gateway', undefined],
  ['the setting off', (url) => gatewayRedirectFor({ get: () => false }, url, () => true)],
  ['the setting on', (url) => gatewayRedirectFor({ get: () => true }, url, () => true)]
]

function before (raw: string, gatewayTarget: ((url: string) => string | undefined) | undefined): string {
  const result = parseOmniboxInput(raw, isDevEthName, search, isNameOutsideDns)
  if (result.kind === 'reject') return 'about:blank'
  return gatewayTarget?.(result.url) ?? result.url
}

function opened (raw: string, gatewayTarget: ((url: string) => string | undefined) | undefined): string | undefined {
  const loadURL = vi.fn(async (_url: string) => {})
  const env = { record: () => ({ view: { webContents: { isDestroyed: () => false, loadURL } }, partition: undefined }), liveWebContents: () => undefined, openInternal: vi.fn(), viewSource: vi.fn(() => true), searchUrl: search, ...(gatewayTarget === undefined ? {} : { gatewayTarget }) } as unknown as Env
  navigateTab(env, 'tab-1', raw)
  return loadURL.mock.calls[0]?.[0] as string | undefined
}

afterEach(() => { BUILTIN_ADDRESSES.claimSchemes([]) })

describe.each([['no scheme claimed', false], ['fixproto claimed', true]])('what a tab opens for typed text, with %s', (_label, claimed) => {
  describe.each(GATEWAYS)('with %s', (_gateway, gatewayTarget) => {
    it.each(INPUTS)('is what typedAddress gives for %j', (raw) => {
      if (claimed) BUILTIN_ADDRESSES.claimSchemes([{ scheme: 'fixproto', followsNames: false, by: { row: 'rfixproto', name: 'Fixture' } }])
      const expected = before(raw, gatewayTarget)
      const result = typedAddress(raw, search, gatewayTarget)
      expect(result.kind === 'reject' ? 'about:blank' : result.url).toBe(expected)
      expect(opened(raw, gatewayTarget)).toBe(expected)
    })
  })
})
