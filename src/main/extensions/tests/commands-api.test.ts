import { beforeEach, describe, expect, it, vi } from 'vitest'

const { commandsApi, createCommandsApi, provideCommandKeys, resetCommandKeys } = await import('../api/commands-api.js')

// A router's registry: a later registration of a name takes the place of the earlier one.
function router (extensionId: string, api = commandsApi) {
  const handlers = new Map<string, (call: unknown) => unknown>()
  const handle = (name: string, run: (call: unknown) => unknown): void => { handlers.set(name, run) }
  const old = vi.fn(() => 'platform')
  handle('commands.getAll', old)
  api.install({ handle } as never)
  return { call: async () => await handlers.get('commands.getAll')?.({ extension: { id: extensionId } }), old }
}

describe('commands.getAll', () => {
  beforeEach(() => { resetCommandKeys() })

  it('answers from the command keys, not from an earlier handler', async () => {
    const { call, old } = router('ext-1')
    provideCommandKeys({ whenReady: async () => {}, getAll: (id) => [{ name: 'go', description: id, shortcut: 'Ctrl+Shift+Y' }] })
    expect(await call()).toEqual([{ name: 'go', description: 'ext-1', shortcut: 'Ctrl+Shift+Y' }])
    expect(old).not.toHaveBeenCalled()
  })

  it('waits for the keys and for the saved shortcuts when a worker asks early', async () => {
    const { call } = router('ext-1')
    let release: () => void = () => {}
    const pending = call()
    let settled = false
    void pending.then(() => { settled = true })
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(settled).toBe(false)
    provideCommandKeys({ whenReady: async () => { await new Promise<void>((resolve) => { release = resolve }) }, getAll: () => [] })
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(settled).toBe(false)
    release()
    expect(await pending).toEqual([])
  })

  it('answers with what is known when the saved shortcuts never become ready', async () => {
    const { call } = router('ext-1', createCommandsApi(20))
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    provideCommandKeys({ whenReady: async () => await new Promise<void>(() => {}), getAll: () => [] })
    expect(await call()).toEqual([])
    expect(error).toHaveBeenCalledTimes(1)
    error.mockRestore()
  })
})
