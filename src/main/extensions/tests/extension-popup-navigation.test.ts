import { describe, expect, it, vi } from 'vitest'
import { keepOnOwnExtension, mayOpenExtensionPage } from '../extension-popup-navigation.js'

const OWN = 'a'.repeat(32)
const OTHER = 'b'.repeat(32)
const popup = `chrome-extension://${OWN}/popup.html`
const page = (id: string, path: string): string => `chrome-extension://${id}/${path}`
const none = (): undefined => undefined

describe('mayOpenExtensionPage', () => {
  it('lets an extension page open its own extension\'s pages', () => {
    expect(mayOpenExtensionPage(popup, '', page(OWN, 'settings.html?tab=1'), none)).toBe(true)
    expect(mayOpenExtensionPage(popup, popup, page(OWN, 'settings.html'), none)).toBe(true)
  })

  it('refuses what a website framed inside it asks for', () => {
    expect(mayOpenExtensionPage(popup, 'https://frame.test/', page(OWN, 'settings.html'), none)).toBe(false)
  })

  it('opens another extension\'s page only when that extension lists it as web accessible', () => {
    expect(mayOpenExtensionPage(popup, '', page(OTHER, 'internal.html'), none)).toBe(false)
    const mv2 = (): unknown => ['pages/*.html']
    expect(mayOpenExtensionPage(popup, '', page(OTHER, 'pages/ask.html'), mv2)).toBe(true)
    expect(mayOpenExtensionPage(popup, '', page(OTHER, 'internal.html'), mv2)).toBe(false)
    const mv3 = (ids: string[]) => (): unknown => [{ resources: ['/ask.html'], extension_ids: ids }]
    expect(mayOpenExtensionPage(popup, '', page(OTHER, 'ask.html'), mv3([OWN]))).toBe(true)
    expect(mayOpenExtensionPage(popup, '', page(OTHER, 'ask.html'), mv3(['*']))).toBe(true)
    expect(mayOpenExtensionPage(popup, '', page(OTHER, 'ask.html'), mv3([]))).toBe(false)
  })
})

describe('keepOnOwnExtension', () => {
  const run = (target: string, isMainFrame = true) => {
    const open = vi.fn()
    const preventDefault = vi.fn()
    keepOnOwnExtension(() => popup, open)({ preventDefault, isMainFrame }, target)
    return { open, preventDefault }
  }

  it('lets the page move within its extension, and a frame go anywhere', () => {
    expect(run(page(OWN, 'next.html')).preventDefault).not.toHaveBeenCalled()
    expect(run('https://a.test/', false).preventDefault).not.toHaveBeenCalled()
  })

  it('stops a move away from it and hands the address over', () => {
    for (const target of ['https://a.test/', page(OTHER, 'x.html')]) {
      const { open, preventDefault } = run(target)
      expect(preventDefault).toHaveBeenCalled()
      expect(open).toHaveBeenCalledWith(target)
    }
  })
})
