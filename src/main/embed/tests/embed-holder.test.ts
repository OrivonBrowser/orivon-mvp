import { describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { askingTab, embedderKey, showsSitesAs } from '../embed-holder.js'

vi.mock('electron', () => ({ ipcMain: { on: vi.fn() } }))
const { shownWay } = await import('../embed-subsystem.js')

const SITE = 'https://site.example'
const PRINCIPAL = integrationPrincipal(SITE, 'tunnel') as string

type Embedder = Parameters<typeof askingTab>[0]
const TAB = { id: 9 } as unknown as Embedder
const pageAt = (url: string, origin = new URL(url).origin): Embedder => ({ id: 1, mainFrame: { url, origin } }) as unknown as Embedder

describe('whose grant the pages a page shows are judged by', () => {
  it('is the origin of a page nothing was recorded for', () => {
    const page = pageAt(`${SITE}/index.html`)
    expect([embedderKey(page), askingTab(page)]).toEqual([SITE, page])
  })

  it('is the integration recorded for a package\'s page, never the site its address names', () => {
    const page = pageAt(`${SITE}/gui.html`)
    showsSitesAs(page, PRINCIPAL, TAB)
    expect(embedderKey(page)).toBe(PRINCIPAL)
    expect(askingTab(page), 'its questions are asked in the tab it is drawn over').toBe(TAB)
  })

  it('is nobody once that page is at another site, or its document has no origin of its own', () => {
    for (const page of [pageAt('https://other.example/gui.html'), pageAt(`${SITE}/gui.html`, 'null')]) {
      showsSitesAs(page, PRINCIPAL, TAB)
      expect(embedderKey(page)).toBeNull()
    }
  })
})

describe('the way the shown pages leave by', () => {
  it('is the way of its own host for an integration, and the browser\'s where the host leaves directly', () => {
    const ofPage = vi.fn(() => 'unknown' as const)
    expect(shownWay(PRINCIPAL, () => true, () => 't-0123456789abcdef', ofPage)).toBe('t-0123456789abcdef')
    expect(shownWay(PRINCIPAL, () => true, () => undefined, ofPage)).toBe('own')
    expect(ofPage).not.toHaveBeenCalled()
  })

  it('is none for an integration that is switched off', () => {
    expect(shownWay(PRINCIPAL, () => false, () => undefined, () => 'own')).toBe('unknown')
  })

  it('is the way of the page that shows them for a site', () => {
    const hostKindOf = vi.fn(() => 't-0123456789abcdef')
    expect(shownWay(SITE, () => false, hostKindOf, () => 'socks5')).toBe('socks5')
    expect(hostKindOf).not.toHaveBeenCalled()
  })
})
