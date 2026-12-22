// exposeOrdinaryTabSurface's install order: the children bridge, window.ethereum, window.nostr, the Bitcoin provider and window.webln read the
// internal-net slot exposeOrivon() creates, and exposeFetchRoute() releases that slot, the page doors likewise, so all of them go between.
import { expect, it, vi } from 'vitest'

const order = vi.hoisted(() => [] as string[])
vi.mock('../surface/orivon.js', () => ({ exposeOrivon: () => { order.push('orivon') } }))
vi.mock('../expose-child-host-connect.js', () => ({ exposeChildHostConnect: () => { order.push('children') } }))
vi.mock('../expose-ethereum.js', () => ({ exposeEthereum: () => { order.push('ethereum') } }))
vi.mock('../expose-nostr.js', () => ({ exposeNostr: () => { order.push('nostr') } }))
vi.mock('../expose-bitcoin.js', () => ({ exposeBitcoinProvider: () => { order.push('bitcoin') } }))
vi.mock('../expose-webln.js', () => ({ exposeWebln: () => { order.push('webln') } }))
vi.mock('../expose-page-doors.js', () => ({ exposePageDoors: () => { order.push('page-doors') } }))
vi.mock('../expose-language-model.js', () => ({ exposeLanguageModel: () => { order.push('language-model') } }))
vi.mock('../expose-fetch-route.js', () => ({ exposeFetchRoute: () => { order.push('fetch-route') } }))
vi.mock('../expose-shim-globals.js', () => ({ exposeShimGlobals: () => { order.push('shim-globals') } }))
vi.mock('../embed-event-relay.js', () => ({ installEmbedEventRelay: () => { order.push('embed-event-relay') } }))
vi.mock('../display-capture.js', () => ({ installDisplayCapture: () => { order.push('display-capture') } }))
vi.mock('../permission-query.js', () => ({ installPermissionQuery: () => { order.push('permission-query') } }))
vi.mock('../worker-control.js', () => ({ installWorkerControlReport: () => { order.push('worker-control') } }))
vi.mock('../webgpu-ask.js', () => ({ installWebGpuAsk: () => { order.push('webgpu-ask') } }))
vi.mock('../hid-announce.js', () => ({ installHidAnnounce: () => { order.push('hid-announce') } }))
vi.mock('../page-visibility.js', () => ({ installPageVisibility: () => { order.push('page-visibility') } }))
vi.mock('../no-drag-regions.js', () => ({ installNoDragRegions: () => { order.push('no-drag-regions') } }))
vi.mock('../mark-watch.js', () => ({ installMarkWatch: () => { order.push('mark-watch') } }))
vi.mock('../manifest-hint.js', () => ({ installManifestHintWatcher: () => { order.push('manifest-hint') } }))
vi.mock('../session-storage-handoff.js', () => ({ installSessionStorageHandoff: () => { order.push('session-storage-handoff') } }))

it('installs the children bridge after window.orivon and before the routed installers release the slot', async () => {
  vi.stubGlobal('location', { protocol: 'https:' })
  try {
    const { exposeOrdinaryTabSurface } = await import('../ordinary-tab.js')
    exposeOrdinaryTabSurface()
  } finally {
    vi.unstubAllGlobals()
  }
  expect(order.indexOf('no-drag-regions')).toBe(0)
  expect(order.indexOf('page-visibility')).toBe(1)
  expect(order.indexOf('worker-control')).toBe(2)
  expect(order.indexOf('orivon')).toBe(3)
  expect(order.indexOf('children')).toBeGreaterThan(order.indexOf('orivon'))
  expect(order.indexOf('children')).toBeLessThan(order.indexOf('fetch-route'))
})

it('installs window.ethereum between window.orivon and the release of the slot it reads its page-caller check from', () => {
  expect(order.indexOf('ethereum')).toBeGreaterThan(order.indexOf('orivon'))
  expect(order.indexOf('ethereum')).toBeLessThan(order.indexOf('fetch-route'))
})

it('installs window.nostr between window.orivon and the release of the slot it reads its page-caller check from', () => {
  expect(order.indexOf('nostr')).toBeGreaterThan(order.indexOf('orivon'))
  expect(order.indexOf('nostr')).toBeLessThan(order.indexOf('fetch-route'))
})

it('installs the Bitcoin provider between window.orivon and the release of the slot it reads its page-caller check from', () => {
  expect(order.indexOf('bitcoin')).toBeGreaterThan(order.indexOf('orivon'))
  expect(order.indexOf('bitcoin')).toBeLessThan(order.indexOf('fetch-route'))
})

it('installs window.webln between window.orivon and the release of the slot it reads its page-caller check from', () => {
  expect(order.indexOf('webln')).toBeGreaterThan(order.indexOf('orivon'))
  expect(order.indexOf('webln')).toBeLessThan(order.indexOf('fetch-route'))
})

it('installs the page doors after core\'s own names, which a door never takes, and before the slot is released', () => {
  for (const name of ['orivon', 'ethereum', 'nostr', 'bitcoin', 'webln']) expect(order.indexOf('page-doors'), name).toBeGreaterThan(order.indexOf(name))
  expect(order.indexOf('page-doors')).toBeLessThan(order.indexOf('fetch-route'))
})

it('installs LanguageModel between window.orivon and the release of the slot it reads its page-caller check from', () => {
  expect(order.indexOf('language-model')).toBeGreaterThan(order.indexOf('orivon'))
  expect(order.indexOf('language-model')).toBeLessThan(order.indexOf('fetch-route'))
})

it('wraps the page\'s screen sharing for every ordinary tab', async () => {
  expect(order).toContain('display-capture')
})

it('listens for a device the person allowed in every ordinary tab', async () => {
  expect(order).toContain('hid-announce')
})

it('wraps the page\'s permission query for every ordinary tab', async () => {
  expect(order).toContain('permission-query')
})

it('asks the person before a page keeps a WebGPU adapter, in every ordinary tab', async () => {
  expect(order).toContain('webgpu-ask')
})

it('draws the page\'s Web3 marks in every ordinary tab', async () => {
  expect(order).toContain('mark-watch')
})

it('keeps a page from declaring window drag regions in every ordinary tab', async () => {
  expect(order).toContain('no-drag-regions')
})

it('tells main which document a service worker controls, in every ordinary tab, before the page has anything to run', async () => {
  expect(order).toContain('worker-control')
  expect(order.indexOf('worker-control')).toBeLessThan(order.indexOf('orivon'))
})

it('answers the browser\'s read of the page\'s sessionStorage in every ordinary tab', async () => {
  expect(order).toContain('session-storage-handoff')
})

it('gives an extension\'s own page no provider: nothing is installed there at all', async () => {
  order.length = 0
  vi.stubGlobal('location', { protocol: 'chrome-extension:' })
  try {
    const { exposeOrdinaryTabSurface } = await import('../ordinary-tab.js')
    exposeOrdinaryTabSurface()
  } finally {
    vi.unstubAllGlobals()
  }
  expect(order).toEqual([])
})
