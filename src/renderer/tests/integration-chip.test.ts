import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TabState } from '../../main/shell/tabs.js'
import type { ChromeContext } from '../chrome/context.js'
import { createIntegrationChip } from '../chrome/integration-chip.js'
import { CHROME_MODULES } from '../chrome/modules.js'

afterEach(() => { vi.unstubAllGlobals() })

const site = { id: 't1', url: 'https://shop.example/', isNewTab: false, isInternal: false } as TabState
const newTab = { id: 't2', url: '', isNewTab: true, isInternal: false } as TabState

function mount (active: TabState | undefined) {
  const listeners = new Map<string, (event: { button: number }) => void>()
  const words = { textContent: '' }
  const button = {
    hidden: true,
    disabled: false,
    title: '',
    querySelector: (selector: string) => selector === '.integration-chip-text' ? words : null,
    addEventListener: (type: string, listener: (event: { button: number }) => void) => { listeners.set(type, listener) }
  }
  const region = { querySelector: (selector: string) => selector === 'button' ? button : null }
  vi.stubGlobal('document', { querySelector: (selector: string) => selector === '#integration-chip' ? region : null })
  const shell = { press: vi.fn(), prewarm: vi.fn(), openSiteInfo: vi.fn() }
  const ctx = { shell, activeTab: () => active, anchorFor: () => ({ x: 1, y: 2, width: 3, height: 4 }) } as unknown as ChromeContext
  const module = createIntegrationChip()
  module.init(ctx)
  return { button, words, shell, listeners, render: (integrationWait?: { text: string } | null) => { module.render?.({ integrationWait } as never, ctx) } }
}

describe('the integration chip', () => {
  it('is one of the chrome modules, drawn after the site badges', () => {
    const names = CHROME_MODULES.map((module) => module.name)
    expect(names.indexOf('integration-chip')).toBe(names.indexOf('site-badges') + 1)
  })

  it('shows the words main sent, and is gone when there are none', () => {
    const { button, words, render } = mount(site)
    expect(button.hidden).toBe(true)
    render({ text: 'Asking your Ethereum node...' })
    expect(button.hidden).toBe(false)
    expect(words.textContent).toBe('Asking your Ethereum node...')
    expect(button.title).toBe('Asking your Ethereum node...')
    render(null)
    expect(button.hidden).toBe(true)
    expect(words.textContent).toBe('')
    render({ text: 'Asking your Web3 Score provider...' })
    render(undefined)
    expect(button.hidden, 'a state without the field reads as no wait').toBe(true)
  })

  it('opens the site info of the page in front under itself, and notes the press first', () => {
    const { shell, listeners } = mount(site)
    listeners.get('pointerdown')?.({ button: 0 })
    expect(shell.press).toHaveBeenCalledWith('uses')
    listeners.get('click')?.({ button: 0 })
    expect(shell.openSiteInfo).toHaveBeenCalledWith({ x: 1, y: 2, width: 3, height: 4 }, 'uses', 'https://shop.example/')
  })

  it('leaves the text node alone when the words have not changed', () => {
    const writes: string[] = []
    let text = ''
    const { words, render } = mount(site)
    Object.defineProperty(words, 'textContent', { get: () => text, set: (value: string) => { writes.push(value); text = value } })
    render({ text: 'Asking your Ethereum node...' })
    render({ text: 'Asking your Ethereum node...' })
    expect(writes).toEqual(['Asking your Ethereum node...'])
  })

  it('is a status, not a button, on a tab with no site yet', () => {
    const onNew = mount(newTab)
    onNew.render({ text: 'Asking your Ethereum node...' })
    expect(onNew.button.disabled).toBe(true)
    const onSite = mount(site)
    onSite.render({ text: 'Asking your Ethereum node...' })
    expect(onSite.button.disabled).toBe(false)
  })

  it('opens nothing on a page with no site, and ignores a right press', () => {
    const { shell, listeners } = mount(newTab)
    listeners.get('click')?.({ button: 0 })
    listeners.get('pointerdown')?.({ button: 2 })
    expect(shell.openSiteInfo).not.toHaveBeenCalled()
    expect(shell.press).not.toHaveBeenCalled()
  })
})
