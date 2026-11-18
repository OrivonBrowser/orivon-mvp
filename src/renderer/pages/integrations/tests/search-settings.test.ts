import { describe, expect, it, vi } from 'vitest'
import type { OrivonInternal } from '../../shared/bridge.js'
import { SearchSettings } from '../views/search-settings.js'

const VALUES = { 'search.mode': 'web2', 'search.web3Engine': 'explore', 'search.engine': 'brave', 'search.customUrl': '', 'appearance.theme': 'dark' }

function setup (answers: { get?: unknown, set?: unknown } = {}): {
  settings: SearchSettings
  changed: ReturnType<typeof vi.fn>
  request: ReturnType<typeof vi.fn>
  push: (topic: string, payload: unknown) => void
  stopped: () => boolean
} {
  let listener: (topic: string, payload: unknown) => void = () => {}
  let stopped = false
  const request = vi.fn(async (_domain: string, command: unknown) => await Promise.resolve((command as { type: string }).type === 'get' ? (answers.get ?? { values: VALUES }) : (answers.set ?? { ok: true })))
  const bridge = { request, onEvent: (each: typeof listener) => { listener = each; return () => { stopped = true } } } as unknown as OrivonInternal
  const changed = vi.fn()
  return { settings: new SearchSettings(bridge, changed), changed, request, push: (topic, payload) => { listener(topic, payload) }, stopped: () => stopped }
}

describe('the settings the Search page reads', () => {
  it('reads the four it shows once, leaves every other alone, and says it is ready', async () => {
    const { settings, changed, request } = setup()
    expect(settings.loaded).toBe(false)
    await settings.load()
    await settings.load()
    expect(request.mock.calls.filter(([, command]) => (command as { type: string }).type === 'get')).toHaveLength(1)
    expect(settings.loaded).toBe(true)
    expect(settings.values()).toEqual({ mode: 'web2', web3Engine: 'explore', engine: 'brave', customUrl: '' })
    expect(changed).toHaveBeenCalledOnce()
  })

  it('follows a change made elsewhere, in Settings or by the address bar\'s button, and ignores a setting it does not show', async () => {
    const { settings, changed, push } = setup()
    await settings.load()
    changed.mockClear()
    push('settings.changed', { key: 'search.mode', value: 'web3' })
    expect(settings.values().mode).toBe('web3')
    expect(changed).toHaveBeenCalledOnce()
    push('settings.changed', { key: 'appearance.theme', value: 'light' })
    push('settings.changed', { key: 'search.mode', value: 'web3' })
    push('integrations.changed', undefined)
    push('settings.changed', null)
    expect(changed).toHaveBeenCalledOnce()
  })

  it('fails the read of a reply with no values, and reads again when asked again', async () => {
    const { settings } = setup({ get: {} })
    await expect(settings.load()).rejects.toThrow('settings sent no values')
    expect(settings.loaded).toBe(false)
    await expect(settings.load()).rejects.toThrow('settings sent no values')
  })
})

describe('the settings the Search page writes', () => {
  it('sends the one value through the settings request Settings sends, and holds it once main took it', async () => {
    const { settings, changed, request, push } = setup()
    await settings.load()
    changed.mockClear()
    expect(await settings.set('search.web3Engine', 'other')).toBe(true)
    expect(request).toHaveBeenLastCalledWith('settings', { type: 'set', key: 'search.web3Engine', value: 'other' })
    expect(settings.values().web3Engine).toBe('other')
    expect(changed).toHaveBeenCalledOnce()
    // The announcement of the same change arrives after, and draws nothing more.
    push('settings.changed', { key: 'search.web3Engine', value: 'other' })
    expect(changed).toHaveBeenCalledOnce()
  })

  it('holds what main refused out of the values, so the page shows what main holds', async () => {
    const { settings, changed } = setup({ set: { ok: false, reason: 'invalid-value' } })
    await settings.load()
    changed.mockClear()
    expect(await settings.set('search.engine', 'gone')).toBe(false)
    expect(settings.values().engine).toBe('brave')
    expect(changed).not.toHaveBeenCalled()
  })

  it('stops following when the page is left', async () => {
    const { settings, stopped } = setup()
    await settings.load()
    settings.end()
    expect(stopped()).toBe(true)
    expect(settings.loaded).toBe(false)
  })
})
