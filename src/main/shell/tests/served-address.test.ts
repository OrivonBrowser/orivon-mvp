import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IPFS_DECLARATION } from '../../../packages/ipfs/integration/declaration.js'
import { ADDRESSES } from '../../../protocols/address.js'
import { claimPackageSchemes } from '../../verifier/tests/package-claims.js'
import { holdNavigation, refuseHeldNavigation } from '../navigation-hold.js'
import { loadServedAddresses } from '../served-address.js'

function tab (internal = false, gateway?: Parameters<typeof loadServedAddresses>[2]): { wc: EventEmitter & { loadURL: ReturnType<typeof vi.fn> }, go: (url: string) => { prevented: boolean } } {
  vi.mock('../page-started-load.js', async (importOriginal) => ({ ...await importOriginal<typeof import('../page-started-load.js')>(), loadForPage: () => {} }))

const wc = Object.assign(new EventEmitter(), { loadURL: vi.fn(async () => {}), getURL: () => 'https://news.example/' })
  // The order tab-view wires them in: the hold first.
  refuseHeldNavigation(wc as never)
  loadServedAddresses(wc as never, () => internal, gateway)
  return {
    wc,
    go: (url) => {
      const event = {
        url,
        defaultPrevented: false,
        preventDefault () { this.defaultPrevented = true }
      }
      vi.spyOn(console, 'log').mockImplementation(() => {})
      wc.emit('will-navigate', event)
      return { prevented: event.defaultPrevented }
    }
  }
}

describe('loadServedAddresses', () => {
  // The package that serves ipfs: has its rows in the registry, as in a running browser.
  let release: (() => void) | undefined
  beforeEach(() => { release = claimPackageSchemes(IPFS_DECLARATION) })
  afterEach(() => { release?.() })

  it('loads an ipfs: link at the URL its protocol serves it at', () => {
    const { wc, go } = tab()
    expect(go('ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi/').prevented).toBe(true)
    expect(wc.loadURL).toHaveBeenCalledTimes(1)
  })

  it('does not load an ipfs: link while a question about the page is open', () => {
    const { wc, go } = tab()
    const release = holdNavigation(wc)
    // Still prevented, so the scheme never reaches the OS.
    expect(go('ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi/').prevented).toBe(true)
    expect(wc.loadURL).not.toHaveBeenCalled()
    release()
  })

  it('leaves an internal page and an ordinary address alone', () => {
    expect(tab(true).go('ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi/').prevented).toBe(false)
    const ordinary = tab()
    expect(ordinary.go('https://example.com/').prevented).toBe(false)
    expect(ordinary.wc.loadURL).not.toHaveBeenCalled()
  })
})

describe('loadServedAddresses with a gateway', () => {
  // The package that serves ipfs: has its rows in the registry, as in a running browser.
  let release: (() => void) | undefined
  beforeEach(() => { release = claimPackageSchemes(IPFS_DECLARATION) })
  afterEach(() => { release?.() })

  const target = (url: string): string | undefined => (url.startsWith('https://site.eth.limo/') ? url.replace('site.eth.limo', 'site.eth') : undefined)

  it('hands a gateway link to open as the .eth address, instead of loading the gateway', () => {
    const open = vi.fn()
    const { wc, go } = tab(false, { target, open })
    expect(go('https://site.eth.limo/page?q=1#f').prevented).toBe(true)
    expect(open).toHaveBeenCalledExactlyOnceWith('https://site.eth/page?q=1#f', 'https://news.example/')
    expect(wc.loadURL).not.toHaveBeenCalled()
  })

  it('keeps the link prevented but opens nothing while a question about the page is open', () => {
    const open = vi.fn()
    const { wc, go } = tab(false, { target, open })
    const release = holdNavigation(wc)
    expect(go('https://site.eth.limo/').prevented).toBe(true)
    expect(open).not.toHaveBeenCalled()
    release()
  })

  it('leaves an address with no target, and an internal page, alone', () => {
    const open = vi.fn()
    expect(tab(false, { target, open }).go('https://example.com/').prevented).toBe(false)
    expect(tab(true, { target, open }).go('https://site.eth.limo/').prevented).toBe(false)
    expect(open).not.toHaveBeenCalled()
  })

  it('still loads an ipfs: link at its served address', () => {
    const open = vi.fn()
    const { wc, go } = tab(false, { target, open })
    go('ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi/')
    expect(wc.loadURL).toHaveBeenCalledTimes(1)
    expect(open).not.toHaveBeenCalled()
  })
})

describe('loadServedAddresses for a scheme an integration claims', () => {
  afterEach(() => { ADDRESSES.claimSchemes([]) })

  it('loads a link of a claimed scheme at the URL it is served at, and leaves it alone once nothing claims it', () => {
    ADDRESSES.claimSchemes([{ scheme: 'mynet', followsNames: false, by: { row: 'pmynet', name: 'My network' } }])
    const { wc, go } = tab()
    expect(go('mynet://hello/page').prevented).toBe(true)
    expect(wc.loadURL).toHaveBeenCalledExactlyOnceWith('https://mynet.orivon/hello/page')
    ADDRESSES.claimSchemes([])
    expect(go('mynet://hello/page').prevented).toBe(false)
    expect(wc.loadURL).toHaveBeenCalledTimes(1)
  })

  it('does not load it while a question about the page is open, as for any address of a protocol', () => {
    ADDRESSES.claimSchemes([{ scheme: 'mynet', followsNames: false, by: { row: 'pmynet', name: 'My network' } }])
    const { wc, go } = tab()
    const release = holdNavigation(wc)
    expect(go('mynet://hello/').prevented).toBe(true)
    expect(wc.loadURL).not.toHaveBeenCalled()
    release()
  })
})
