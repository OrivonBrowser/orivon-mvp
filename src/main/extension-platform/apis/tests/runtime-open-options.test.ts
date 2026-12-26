import { describe, expect, it, vi } from 'vitest'
import { EXT, fakeCore } from './small-fakes.js'

vi.mock('electron', () => ({ app: { name: 'Orivon' }, nativeImage: {} }))

const { installRuntime } = await import('../runtime.js')

function setup (manifest: Record<string, unknown>, shown = false) {
  const createTab = vi.fn(async () => ({}))
  const activateTabShowing = vi.fn(() => shown)
  const fake = fakeCore({ host: { activateTabShowing }, record: { createTab } })
  installRuntime(fake.core, { documentOf: () => undefined }, { openPopup: () => undefined })
  const open = async (): Promise<unknown> => await fake.call('runtime.openOptionsPage', { id: EXT, manifest })
  return { ...fake, open, createTab, activateTabShowing }
}

describe('chrome.runtime.openOptionsPage', () => {
  it('opens no second tab when the options page is already open', async () => {
    const s = setup({ options_page: 'options.html' }, true)
    await s.open()
    expect(s.activateTabShowing).toHaveBeenCalledWith(`chrome-extension://${EXT}/options.html`)
    expect(s.createTab).not.toHaveBeenCalled()
  })

  it('opens the page of options_ui when no tab shows it', async () => {
    const s = setup({ options_ui: { page: 'ui.html' }, options_page: 'old.html' })
    await s.open()
    expect(s.createTab).toHaveBeenCalledWith({ url: `chrome-extension://${EXT}/ui.html`, active: true })
  })

  it('resolves a leading slash against the extension\'s origin', async () => {
    const s = setup({ options_page: '/dir/o.html' })
    await s.open()
    expect(s.createTab).toHaveBeenCalledWith({ url: `chrome-extension://${EXT}/dir/o.html`, active: true })
  })

  it.each([{}, { options_ui: {} }, { options_page: 'https://example.com/' }, { options_page: '//other/o.html' }, { options_page: 5 }])('does nothing for %o', async (manifest) => {
    const s = setup(manifest)
    await s.open()
    expect(s.createTab).not.toHaveBeenCalled()
    expect(s.activateTabShowing).not.toHaveBeenCalled()
  })

  it('logs a tab that does not open', async () => {
    const s = setup({ options_page: 'o.html' })
    s.createTab.mockRejectedValueOnce(new Error('no window'))
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(s.open()).resolves.toBeUndefined()
    expect(error).toHaveBeenCalledTimes(1)
    error.mockRestore()
  })
})

describe('native messaging', () => {
  it('leaves every other call of chrome.runtime to the browser', () => {
    expect([...setup({}).handlers.keys()].sort()).toEqual(['connectNative', 'disconnectNative', 'getContexts', 'openOptionsPage', 'sendNativeMessage'].map((name) => `runtime.${name}`))
  })

  it.each(['connectNative', 'disconnectNative', 'sendNativeMessage'])('%s needs the permission and then fails', async (name) => {
    const s = setup({})
    expect(s.handlers.get(`runtime.${name}`)?.permission).toBe('nativeMessaging')
    await expect(s.call(`runtime.${name}`, { id: EXT }, 'x')).rejects.toThrow('Native messaging is not supported in Orivon')
  })
})
