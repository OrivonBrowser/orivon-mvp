import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The page side of carrying a tab's sessionStorage to another view (src/preload/session-storage-handoff.ts).
const ipc = vi.hoisted(() => ({ on: vi.fn(), send: vi.fn(), sendSync: vi.fn() }))
const topFrame = vi.hoisted(() => ({ value: true }))
vi.mock('electron', () => ({ ipcRenderer: ipc }))
vi.mock('../frame.js', () => ({ inMainFrame: () => topFrame.value }))

const { installSessionStorageHandoff, SESSION_STORAGE_CARRY_FLAG, SESSION_STORAGE_READ_CHANNEL, SESSION_STORAGE_REPORT_CHANNEL, SESSION_STORAGE_TAKE_CHANNEL } = await import('../session-storage-handoff.js')

/** The same storage a page's script reads and writes, as a map. */
function fakeStorage (initial: Record<string, string> = {}): Storage & { map: Map<string, string> } {
  const map = new Map(Object.entries(initial))
  return {
    map,
    get length () { return map.size },
    key: (index: number) => [...map.keys()][index] ?? null,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value) },
    removeItem: (key: string) => { map.delete(key) },
    clear: () => { map.clear() }
  } as Storage & { map: Map<string, string> }
}

const argv = [...process.argv]
beforeEach(() => {
  ipc.on.mockReset()
  ipc.send.mockReset()
  ipc.sendSync.mockReset().mockReturnValue(null)
  topFrame.value = true
})
afterEach(() => {
  process.argv = [...argv]
  vi.unstubAllGlobals()
})

describe('installSessionStorageHandoff', () => {
  it('answers main\'s read with every key and value the page\'s sessionStorage holds', () => {
    vi.stubGlobal('sessionStorage', fakeStorage({ challenge: 'one', theme: 'dark' }))
    installSessionStorageHandoff()
    expect(ipc.on).toHaveBeenCalledExactlyOnceWith(SESSION_STORAGE_READ_CHANNEL, expect.any(Function))
    const reply = ipc.on.mock.calls[0]?.[1] as (event: unknown, id: unknown) => void
    reply({}, 7)
    expect(ipc.send).toHaveBeenCalledExactlyOnceWith(SESSION_STORAGE_REPORT_CHANNEL, { id: 7, entries: [['challenge', 'one'], ['theme', 'dark']], atStart: [['challenge', 'one'], ['theme', 'dark']] })
  })

  it('also answers with what the storage held when the document began, before any script of the page ran: a key the page removed since is still there', () => {
    const storage = fakeStorage({ challenge: 'one', theme: 'dark' })
    vi.stubGlobal('sessionStorage', storage)
    installSessionStorageHandoff()
    storage.removeItem('challenge')
    storage.setItem('made', 'x')
    ;(ipc.on.mock.calls[0]?.[1] as (event: unknown, id: unknown) => void)({}, 3)
    expect(ipc.send).toHaveBeenCalledExactlyOnceWith(SESSION_STORAGE_REPORT_CHANNEL, { id: 3, entries: [['theme', 'dark'], ['made', 'x']], atStart: [['challenge', 'one'], ['theme', 'dark']] })
  })

  it('counts what a swap carried in as held when the document began', () => {
    const storage = fakeStorage()
    vi.stubGlobal('sessionStorage', storage)
    process.argv = [...argv, SESSION_STORAGE_CARRY_FLAG]
    ipc.sendSync.mockReturnValue([['challenge', 'one']])
    installSessionStorageHandoff()
    storage.removeItem('challenge')
    ;(ipc.on.mock.calls[0]?.[1] as (event: unknown, id: unknown) => void)({}, 4)
    expect(ipc.send).toHaveBeenCalledExactlyOnceWith(SESSION_STORAGE_REPORT_CHANNEL, { id: 4, entries: [], atStart: [['challenge', 'one']] })
  })

  it('keeps no copy of a storage past the limit main would refuse, so a page that large costs the document nothing more', () => {
    vi.stubGlobal('sessionStorage', fakeStorage({ big: 'v'.repeat(5 * 1024 * 1024 + 1) }))
    installSessionStorageHandoff()
    ;(ipc.on.mock.calls[0]?.[1] as (event: unknown, id: unknown) => void)({}, 5)
    expect(ipc.send.mock.calls[0]?.[1]).toMatchObject({ id: 5, atStart: [] })
  })

  it('answers with nothing when the page has no storage to read', () => {
    vi.stubGlobal('sessionStorage', { get length (): number { throw new Error('no storage here') } })
    installSessionStorageHandoff()
    ;(ipc.on.mock.calls[0]?.[1] as (event: unknown, id: unknown) => void)({}, 1)
    expect(ipc.send).toHaveBeenCalledExactlyOnceWith(SESSION_STORAGE_REPORT_CHANNEL, { id: 1, entries: [], atStart: [] })
  })

  it('asks main for nothing, and blocks on nothing, in a view that was not built to receive a snapshot', () => {
    vi.stubGlobal('sessionStorage', fakeStorage())
    installSessionStorageHandoff()
    expect(ipc.sendSync).not.toHaveBeenCalled()
  })

  it('in a view built to receive one, writes what main holds before the page runs', () => {
    const storage = fakeStorage()
    vi.stubGlobal('sessionStorage', storage)
    process.argv = [...argv, SESSION_STORAGE_CARRY_FLAG]
    ipc.sendSync.mockReturnValue([['challenge', 'one'], ['theme', 'dark']])
    installSessionStorageHandoff()
    expect(ipc.sendSync).toHaveBeenCalledExactlyOnceWith(SESSION_STORAGE_TAKE_CHANNEL)
    expect([...storage.map]).toEqual([['challenge', 'one'], ['theme', 'dark']])
  })

  it('writes nothing when main holds nothing, or sends something that is not a list of pairs of strings', () => {
    const storage = fakeStorage()
    vi.stubGlobal('sessionStorage', storage)
    process.argv = [...argv, SESSION_STORAGE_CARRY_FLAG]
    for (const held of [null, 'x', { a: 'b' }]) {
      ipc.sendSync.mockReturnValue(held)
      installSessionStorageHandoff()
    }
    ipc.sendSync.mockReturnValue([['only-key'], [1, 2], 'x', ['k', 'v']])
    installSessionStorageHandoff()
    expect([...storage.map]).toEqual([['k', 'v']])
  })

  it('leaves the page as it is when its storage refuses the write', () => {
    vi.stubGlobal('sessionStorage', { length: 0, setItem: () => { throw new Error('quota') } })
    process.argv = [...argv, SESSION_STORAGE_CARRY_FLAG]
    ipc.sendSync.mockReturnValue([['k', 'v']])
    expect(() => { installSessionStorageHandoff() }).not.toThrow()
    expect(ipc.on).toHaveBeenCalledTimes(1)
  })

  it('does nothing in a subframe: main answers for the top frame only', () => {
    topFrame.value = false
    process.argv = [...argv, SESSION_STORAGE_CARRY_FLAG]
    installSessionStorageHandoff()
    expect(ipc.on).not.toHaveBeenCalled()
    expect(ipc.sendSync).not.toHaveBeenCalled()
  })
})
