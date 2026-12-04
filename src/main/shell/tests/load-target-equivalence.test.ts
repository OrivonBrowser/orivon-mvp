import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import { gatewayRedirectFor } from '../../name-gateways/gateway-rule.js'
import { GATEWAY_TABLE } from '../../name-gateways/gateway-table.js'
// The gateways in force for this file: the two a name resolver of `.eth` lists.
GATEWAY_TABLE.set([{ host: 'eth.limo', namespace: '.eth' }, { host: 'eth.link', namespace: '.eth' }])

// A link or a redirect must load at the address `loadTarget` gives, in the tab's own handlers. The oracle is each rule as its handler wrote it before it was shared:
// the served-address handler's `servedUrl`, then the gateway; the pre-commit check's `servedUrl(url) ?? url`.
const repartitionView = vi.fn()
vi.mock('../tab-parking.js', () => ({ repartitionView }))
const partitionChanged = vi.fn()
vi.mock('../tab-partition.js', () => ({ partitionChanged, partitionAfterFileBlock: vi.fn(), appTabFlagGained: vi.fn(() => false) }))
vi.mock('../navigation-hold.js', () => ({ isNavigationHeld: () => false, refuseHeldNavigation: vi.fn() }))
vi.mock('../initiator-referrer.js', async (importOriginal) => ({ ...await importOriginal<typeof import('../initiator-referrer.js')>(), referrerOfInitiator: () => undefined, startedWithoutBody: () => false }))
vi.mock('../app-session.js', () => ({ runsAsWebsite: () => false }))

const { loadTarget } = await import('../../browsing/load-target.js')
const { loadServedAddresses } = await import('../served-address.js')
const { repartitionBeforeCommit } = await import('../pre-partition.js')

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const HASH = '1234567890abcdef'.repeat(4)
const INPUTS = [
  'vitalik.eth', 'https://vitalik.eth/x', 'name.alt', 'example.com', 'http://example.com', `ipfs://${CID}/a`, 'ipfs://vitalik.eth/', `bzz://${HASH}/`,
  'fixproto://hello/', 'vitalik.eth.limo', 'https://vitalik.eth.limo/page?q=1#f', 'https://vitalik.eth.link/', 'two words', 'localhost:3000', 'javascript:alert(1)'
]
const GATEWAYS: ReadonlyArray<[string, (url: string) => string | undefined]> = [
  ['the setting off', (url) => gatewayRedirectFor({ get: () => false }, url, () => true)],
  ['the setting on', (url) => gatewayRedirectFor({ get: () => true }, url, () => true)]
]

function claim (on: boolean): void {
  BUILTIN_ADDRESSES.claimSchemes(on ? [{ scheme: 'fixproto', followsNames: false, by: { row: 'rfixproto', name: 'Fixture' } }] : [])
}

beforeEach(() => { partitionChanged.mockReset(); repartitionView.mockReset() })
afterEach(() => { claim(false) })

describe.each([['no scheme claimed', false], ['fixproto claimed', true]])('what a link or redirect loads at, with %s', (_label, claimed) => {
  describe.each(GATEWAYS)('with %s', (_gateway, target) => {
    it.each(INPUTS)('is what loadTarget gives for %j, in the handler that serves a scheme address and the one that checks the session', (url) => {
      claim(claimed)
      const served = BUILTIN_ADDRESSES.servedUrl(url)
      const replacement = served === undefined ? target(url) : undefined

      const wc = Object.assign(new EventEmitter(), { loadURL: vi.fn(async (_url: string) => {}) })
      const open = vi.fn()
      loadServedAddresses(wc as never, () => false, { target, open })
      const event = { url, defaultPrevented: false, preventDefault () { this.defaultPrevented = true } }
      vi.spyOn(console, 'log').mockImplementation(() => {})
      wc.emit('will-navigate', event)
      expect(event.defaultPrevented).toBe(served !== undefined || replacement !== undefined)
      expect(wc.loadURL.mock.calls.map((call) => call[0])).toEqual(served === undefined ? [] : [served])
      expect(open.mock.calls.map((call) => call[0])).toEqual(replacement === undefined ? [] : [replacement])
      expect(loadTarget(url, target)).toEqual(served !== undefined ? { url: served, by: 'served' } : replacement !== undefined ? { url: replacement, by: 'gateway' } : { url, by: 'as-written' })

      const checked = Object.assign(new EventEmitter(), { isDestroyed: () => false }) as unknown as WebContents & EventEmitter
      const tab = { view: {}, partition: undefined, isDashboardTab: false, internalPage: null, host: { broker: undefined } }
      repartitionBeforeCommit(checked, 'tab-1', tab as never, () => true)
      partitionChanged.mockReturnValue(undefined)
      checked.emit('will-redirect', { url, isMainFrame: true, defaultPrevented: false, preventDefault: vi.fn() })
      expect(partitionChanged.mock.calls[0]?.[0]).toBe(served ?? url)
      expect(partitionChanged.mock.calls[0]?.[0]).toBe(loadTarget(url).url)
    })
  })
})
