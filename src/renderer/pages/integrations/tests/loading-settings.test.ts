import { describe, expect, it, vi } from 'vitest'
import type { OrivonInternal } from '../../shared/bridge.js'
import { LoadingSettings } from '../views/loading.js'

function setup (reply: unknown = { values: { 'web3.loadOrder': 'owner:on', 'appearance.theme': 'dark' } }, outcome: unknown = { ok: true }): {
  settings: LoadingSettings
  changed: ReturnType<typeof vi.fn>
  request: ReturnType<typeof vi.fn>
  push: (topic: string, payload: unknown) => void
} {
  let listener: (topic: string, payload: unknown) => void = () => {}
  const request = vi.fn(async (_domain: string, command: unknown) => await Promise.resolve((command as { type: string }).type === 'get' ? reply : outcome))
  const bridge = { request, onEvent: (each: typeof listener) => { listener = each; return () => {} } } as unknown as OrivonInternal
  const changed = vi.fn()
  return { settings: new LoadingSettings(bridge, changed), changed, request, push: (topic, payload) => { listener(topic, payload) } }
}

describe('the settings the load order table reads and writes in the Integrations page', () => {
  it('reads the three settings it shows once, leaves every other alone, and says it is ready', async () => {
    const { settings, changed, request } = setup()
    expect(settings.loaded).toBe(false)
    await settings.load()
    await settings.load()
    expect(request.mock.calls.filter(([, command]) => (command as { type: string }).type === 'get')).toHaveLength(1)
    expect(settings.loaded).toBe(true)
    expect(settings.value('web3.loadOrder')).toBe('owner:on')
    expect(settings.value('appearance.theme')).toBeUndefined()
    expect(changed).toHaveBeenCalledOnce()
  })

  it('saves a change through the settings of main and holds it once main took it', async () => {
    const { settings, changed, request } = setup()
    await settings.load()
    changed.mockClear()
    await expect(settings.set('web3.loadOrder', 'owner:off')).resolves.toBeNull()
    expect(request).toHaveBeenLastCalledWith('settings', { type: 'set', key: 'web3.loadOrder', value: 'owner:off' })
    expect(settings.value('web3.loadOrder')).toBe('owner:off')
    expect(changed).toHaveBeenCalledOnce()
  })

  it('keeps the old value when main refuses, and asks main for none of the other settings', async () => {
    const { settings, request } = setup(undefined, { ok: false, reason: 'invalid-value' })
    await settings.load()
    await expect(settings.set('web3.loadOrder', 'nonsense')).resolves.toBe('That value is not allowed.')
    expect(settings.value('web3.loadOrder')).toBe('owner:on')
    request.mockClear()
    await expect(settings.set('appearance.theme', 'light')).resolves.toBe('That value is not allowed.')
    expect(request).not.toHaveBeenCalled()
  })

  it('follows a change made elsewhere to a setting it shows, and ignores one it does not', async () => {
    const { settings, changed, push } = setup()
    await settings.load()
    changed.mockClear()
    push('settings.changed', { key: 'web3.swarmNode', value: false })
    expect(settings.value('web3.swarmNode')).toBe(false)
    expect(changed).toHaveBeenCalledOnce()
    push('settings.changed', { key: 'appearance.theme', value: 'light' })
    push('integrations.changed', undefined)
    push('settings.changed', null)
    expect(changed).toHaveBeenCalledOnce()
  })

  it('stays not loaded, and tries again, when main sends nothing', async () => {
    const { settings } = setup(null)
    await expect(settings.load()).rejects.toThrow()
    expect(settings.value('web3.loadOrder')).toBeUndefined()
    expect(settings.loaded).toBe(false)
  })
})
