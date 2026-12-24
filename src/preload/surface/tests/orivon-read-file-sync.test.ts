import { beforeEach, describe, expect, it, vi } from 'vitest'
import { asPage } from './main-world-socket.test-helpers.js'

// The page's one synchronous call and the ticket it shows (../../../broker/transport/sync-turns.ts), split out of
// orivon.test.ts (Rule 2's line budget), whose header says why 'electron' is mocked before the module is imported.
const invoke = vi.fn()
const sendSync = vi.fn()
let executeInMainWorld: ReturnType<typeof vi.fn> | undefined

vi.mock('electron', () => ({
  ipcRenderer: {
    invoke: (...args: unknown[]) => invoke(...args),
    on: () => {},
    sendSync: (...args: unknown[]) => sendSync(...args)
  },
  contextBridge: {
    exposeInMainWorld: () => {},
    get executeInMainWorld () { return executeInMainWorld }
  }
}))

const { exposeOrivon } = await import('../orivon.js')

/** `orivon.test.ts`'s own. */
function installViaFakeMainWorld (): Record<string, unknown> {
  const target: Record<string, unknown> = {}
  executeInMainWorld = vi.fn((opts: { func: (...args: unknown[]) => void, args: unknown[] }) => {
    opts.func(...opts.args, target)
  })
  return target
}

beforeEach(() => {
  invoke.mockReset()
  sendSync.mockReset()
  executeInMainWorld = undefined
})

describe('exposeOrivon -- fs.readFileSync (ADR-0016)', () => {
  it('calls ipcRenderer.sendSync, not .invoke, and returns the bytes synchronously on success', () => {
    const target = installViaFakeMainWorld()
    const bytes = new Uint8Array([7, 7, 7])
    sendSync.mockReturnValue({ ticket: 't1', answer: { id: '', ok: true, result: bytes } })

    exposeOrivon()
    const orivon = asPage(target.orivon) as { fs: { readFileSync: (path: string) => Uint8Array } }
    const result = orivon.fs.readFileSync('/a/b.txt')

    expect(result).toBe(bytes)
    expect(invoke).not.toHaveBeenCalled()
    expect(sendSync).toHaveBeenCalledWith('orivon:control-sync', { op: 'readFile', args: ['/a/b.txt'] }, undefined)
  })

  it('makes a call again with the ticket it is told, shows the last ticket from then on, and gives up on a browser that takes none', () => {
    const target = installViaFakeMainWorld()
    const answer = { id: '', ok: true, result: new Uint8Array([1]) }
    sendSync.mockReturnValueOnce({ ticket: 't1' }).mockReturnValueOnce({ ticket: 't2', answer }).mockReturnValueOnce({ ticket: 't3', answer })

    exposeOrivon()
    const orivon = asPage(target.orivon) as { fs: { readFileSync: (path: string) => Uint8Array } }
    orivon.fs.readFileSync('/a')
    orivon.fs.readFileSync('/b')
    expect(sendSync.mock.calls.map((args) => [(args[1] as { args: string[] }).args[0], args[2] as unknown]).slice(1)).toEqual([['/a', 't1'], ['/b', 't2']])

    sendSync.mockReturnValue({ ticket: 'never' })
    expect(() => orivon.fs.readFileSync('/c')).toThrow(expect.objectContaining({ code: 'internal' }))
  })

  it('throws an OrivonError-shaped object (not a rejection) on a denial, with no platformCode', () => {
    const target = installViaFakeMainWorld()
    sendSync.mockReturnValue({ ticket: 't1', answer: { id: '', ok: false, code: 'denied', message: 'fs is not granted to this origin' } })

    exposeOrivon()
    const orivon = asPage(target.orivon) as { fs: { readFileSync: (path: string) => Uint8Array } }

    let caught: unknown
    try {
      orivon.fs.readFileSync('/a/b.txt')
    } catch (e) {
      caught = e
    }
    expect(caught).toMatchObject({ name: 'OrivonError', code: 'denied' })
    expect((caught as { platformCode?: unknown }).platformCode).toBeUndefined()
  })

  it('a traversal attempt is refused the same way a legal path succeeds is proven -- as a denial, not a crash or a silent bypass', () => {
    const target = installViaFakeMainWorld()
    sendSync.mockReturnValue({ ticket: 't1', answer: { id: '', ok: false, code: 'denied', message: "the path is outside this app's files directory" } })

    exposeOrivon()
    const orivon = asPage(target.orivon) as { fs: { readFileSync: (path: string) => Uint8Array } }

    let caught: unknown
    try {
      orivon.fs.readFileSync('../../../etc/passwd')
    } catch (e) {
      caught = e
    }
    expect(sendSync).toHaveBeenCalledWith('orivon:control-sync', { op: 'readFile', args: ['../../../etc/passwd'] }, expect.anything())
    expect(caught).toMatchObject({ name: 'OrivonError', code: 'denied' })
  })

  it('a notFound failure carries the errno as platformCode, matching the async fs.readFile shape', () => {
    const target = installViaFakeMainWorld()
    sendSync.mockReturnValue({ ticket: 't1', answer: { id: '', ok: false, code: 'notFound', message: 'the filesystem operation failed', platformCode: 'ENOENT' } })

    exposeOrivon()
    const orivon = asPage(target.orivon) as { fs: { readFileSync: (path: string) => Uint8Array } }

    let caught: unknown
    try {
      orivon.fs.readFileSync('/missing.txt')
    } catch (e) {
      caught = e
    }
    expect(caught).toMatchObject({ name: 'OrivonError', code: 'notFound', platformCode: 'ENOENT' })
  })
})
