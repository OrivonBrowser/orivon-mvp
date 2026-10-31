import vm from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { IDENTIFIER, RESERVED_NAMES } from '../../../standards/type-spec.js'
import { installOrivon } from '../main-world-socket.js'
import { LIMITS, fakeBridge, fakeSocketBridgeResult, installWithStreams } from './main-world-socket.test-helpers.js'

// orivon.use and the code handles it builds (main-world-socket.ts): the shape a page gets, the names the main process may
// not smuggle in, and the refusal of a caller that is not the page's own script.

type HandleFn = (...args: unknown[]) => Promise<unknown>
type Handle = { code: string, balance: HandleFn, send: HandleFn, extra?: HandleFn }
type UseFn = (codes: unknown, options?: unknown) => Promise<unknown>

const frameNamed = (filename: string): <T>(fn: () => T) => T => new vm.Script('(fn) => fn()', { filename }).runInThisContext() as <T>(fn: () => T) => T
const asPageFrame = frameNamed('https://orivon-test.example/app.js')
const asExtensionFrame = frameNamed('chrome-extension://abcdefghijklmnopabcdefghijklmnop/content.js')

function install (
  useRequest: (codes: readonly string[], groups?: readonly string[]) => Promise<unknown> = async (codes) => codes.map(() => null),
  useCall: (code: string, fn: string, args: readonly unknown[]) => Promise<unknown> = async () => undefined,
  attributeCallers = true
): { use: UseFn, request: ReturnType<typeof vi.fn>, called: ReturnType<typeof vi.fn> } {
  const request = vi.fn(useRequest)
  const called = vi.fn(useCall)
  const target: Record<string, unknown> = {}
  installWithStreams({ ...fakeBridge(fakeSocketBridgeResult()), useRequest: request as never, useCall: called as never }, LIMITS, target, attributeCallers)
  return { use: (target.orivon as { use: UseFn }).use, request, called }
}

const asked = async (use: UseFn, codes: unknown, options?: unknown): Promise<unknown> => await asPageFrame(async () => await use(codes, options))

describe('orivon.use -- the handles a page gets', () => {
  it('builds one handle per code, in the order asked, with null for a code nothing granted', async () => {
    const { use } = install(async () => [{ code: 'BTC_0_1', functions: ['balance', 'send'] }, null])

    const handles = await asked(use, ['BTC_0_1', 'ETH_0_1']) as [Handle, null]

    expect(handles).toHaveLength(2)
    expect(handles[0].code).toBe('BTC_0_1')
    expect(Object.keys(handles[0])).toEqual(['code', 'balance', 'send'])
    expect(handles[1]).toBeNull()
  })

  it('answers a single code with a single handle, and null for a single code nothing granted', async () => {
    const granted = install(async () => [{ code: 'BTC_0_1', functions: ['balance'] }])
    const declined = install(async () => [null])

    expect(((await asked(granted.use, 'BTC_0_1')) as Handle).code).toBe('BTC_0_1')
    expect(await asked(declined.use, 'ETH_0_1')).toBeNull()
    expect(granted.request).toHaveBeenCalledWith(['BTC_0_1'], undefined)
  })

  it('freezes the list and every handle, and gives a handle no prototype', async () => {
    const { use } = install(async () => [{ code: 'BTC_0_1', functions: ['balance'] }])

    const list = await asked(use, ['BTC_0_1']) as [Handle]
    const handle = list[0]

    expect(Object.isFrozen(list)).toBe(true)
    expect(Object.isFrozen(handle)).toBe(true)
    expect(Object.getPrototypeOf(handle)).toBeNull()
    expect(() => { handle.balance = async () => 1 }).toThrow(TypeError)
    expect(() => { handle.extra = async () => 1 }).toThrow(TypeError)
    expect('then' in handle).toBe(false)
    expect('toString' in handle).toBe(false)
  })

  it('does not make a handle thenable, so awaiting it hands back the handle itself', async () => {
    const { use } = install(async () => [{ code: 'BTC_0_1', functions: ['balance'] }])

    const handle = await asked(use, 'BTC_0_1') as Handle

    await expect(Promise.resolve(handle)).resolves.toBe(handle)
  })

  it('passes the groups the page narrowed to, and copies them', async () => {
    const { use, request } = install()
    const groups = ['read']

    await asked(use, ['BTC_0_1'], { groups })
    groups.push('write')

    expect(request).toHaveBeenCalledWith(['BTC_0_1'], ['read'])
  })

  it('sends each function call with the handle\'s own code, the function\'s name and the arguments', async () => {
    const { use, called } = install(async () => [{ code: 'BTC_0_1', functions: ['balance'] }], async () => 42)

    const handle = await asked(use, 'BTC_0_1') as Handle

    await expect(asPageFrame(async () => await handle.balance('addr', 3))).resolves.toBe(42)
    expect(called).toHaveBeenCalledWith('BTC_0_1', 'balance', ['addr', 3])
  })

  it('throws a call\'s failure as a real OrivonError carrying the broker\'s code', async () => {
    const { use } = install(
      async () => [{ code: 'BTC_0_1', functions: ['balance'] }],
      async () => { throw Object.assign(new Error('revoked'), { name: 'OrivonError', code: 'denied' }) }
    )
    const handle = await asked(use, 'BTC_0_1') as Handle

    const failure = await asPageFrame(async () => await handle.balance()).catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(Error)
    expect(failure).toMatchObject({ name: 'OrivonError', code: 'denied' })
  })
})

describe('orivon.use -- what the main process may not hand a page', () => {
  it('drops every reserved or malformed function name, and keeps the rest', async () => {
    const bad = [...RESERVED_NAMES, '', 'Balance', '1balance', 'bal-ance', 'bal ance', 'a'.repeat(65), 'balance\n', 7, null, {}, ['balance']]
    const { use } = install(async () => [{ code: 'BTC_0_1', functions: [...bad, 'balance'] }])

    const handle = await asked(use, 'BTC_0_1') as Handle

    expect(Object.keys(handle)).toEqual(['code', 'balance'])
  })

  it('answers null for a handle left with no function', async () => {
    const { use } = install(async () => [{ code: 'BTC_0_1', functions: ['then', 'constructor'] }, { code: 'ETH_0_1', functions: [] }])

    expect(await asked(use, ['BTC_0_1', 'ETH_0_1'])).toEqual([null, null])
  })

  it.each([
    ['an entry that names another code', { code: 'ETH_0_1', functions: ['balance'] }],
    ['an entry with no code', { functions: ['balance'] }],
    ['an entry whose functions are not a list', { code: 'BTC_0_1', functions: 'balance' }],
    ['an entry that is not an object', 'BTC_0_1'],
    ['an entry with a getter for its functions', { code: 'BTC_0_1', get functions () { return ['balance'] } }],
    ['no entry at all', undefined]
  ])('answers null for %s', async (_name, entry) => {
    const { use } = install(async () => [entry])

    expect(await asked(use, 'BTC_0_1')).toBeNull()
  })

  it('keeps a function name repeated in the answer once', async () => {
    const { use } = install(async () => [{ code: 'BTC_0_1', functions: ['balance', 'balance'] }])

    expect(Object.keys(await asked(use, 'BTC_0_1') as Handle)).toEqual(['code', 'balance'])
  })

  it('keeps the name rule and the reserved list of the standards it mirrors', () => {
    const source = installOrivon.toString()
    const list = /RESERVED_NAMES = \[([^\]]*)\]/.exec(source)?.[1] ?? ''
    expect(new Set((list.match(/["']([^"']+)["']/g) ?? []).map((item) => item.slice(1, -1)))).toEqual(RESERVED_NAMES)
    expect(IDENTIFIER.source).toBe('^[a-z][A-Za-z0-9]{0,63}$')
    expect(source).toMatch(/c >= 97 && c <= 122/)
    expect(source).toMatch(/c >= 65 && c <= 90/)
    expect(source).toMatch(/c >= 48 && c <= 57/)
    expect(source).toMatch(/name\.length > 64/)
  })
})

describe('orivon.use -- arguments the page gives it', () => {
  it.each([
    ['a number', 7],
    ['no argument', undefined],
    ['a list with a non-string', ['BTC_0_1', 7]],
    ['a list of more than the page-side bound', Array.from({ length: 65 }, () => 'BTC_0_1')],
    ['an object posing as a list', { length: 1, 0: 'BTC_0_1' }]
  ])('rejects invalid for %s, before anything is sent', async (_name, codes) => {
    const { use, request } = install()

    await expect(asked(use, codes)).rejects.toMatchObject({ name: 'OrivonError', code: 'invalid' })
    expect(request).not.toHaveBeenCalled()
  })

  it.each([
    ['groups that are not a list', { groups: 'read' }],
    ['groups holding a non-string', { groups: ['read', 1] }],
    ['groups behind a getter', { get groups () { return ['read'] } }],
    ['groups inherited from a prototype', Object.create({ groups: ['read'] })],
    ['options that are not an object', 'read']
  ])('rejects invalid for %s', async (_name, options) => {
    const { use, request } = install()

    await expect(asked(use, ['BTC_0_1'], options)).rejects.toMatchObject({ code: 'invalid' })
    expect(request).not.toHaveBeenCalled()
  })

  it('leaves an empty list, and one longer than the broker allows but within the page-side bound, to the broker to judge', async () => {
    const { use, request } = install()

    await asked(use, [])
    await asked(use, Array.from({ length: 9 }, () => 'BTC_0_1'))

    expect(request).toHaveBeenCalledTimes(2)
  })

  it('passes the broker\'s refusal on as a real OrivonError', async () => {
    const { use } = install(async () => { throw Object.assign(new Error('declined'), { name: 'OrivonError', code: 'denied' }) })

    await expect(asked(use, 'BTC_0_1')).rejects.toMatchObject({ name: 'OrivonError', code: 'denied' })
  })

  it('does not run a getter the page put on the codes list', async () => {
    const { use } = install()
    const codes = ['BTC_0_1']
    Object.defineProperty(codes, '0', { get () { throw new Error('page code ran') } })

    await expect(asked(use, codes)).rejects.toMatchObject({ code: 'invalid' })
  })
})

describe('orivon.use -- extension code', () => {
  it('refuses an extension frame at use() and sends nothing', async () => {
    const { use, request } = install()

    await expect(asExtensionFrame(async () => await use(['BTC_0_1']))).rejects.toMatchObject({ name: 'OrivonError', code: 'denied' })
    expect(request).not.toHaveBeenCalled()
  })

  it('refuses a caller with no page frame at use()', async () => {
    const { use, request } = install()

    await expect(use('BTC_0_1')).rejects.toMatchObject({ code: 'denied' })
    expect(request).not.toHaveBeenCalled()
  })

  it('refuses an extension that is handed a handle the page got, at every function', async () => {
    const { use, called } = install(async () => [{ code: 'BTC_0_1', functions: ['balance'] }])
    const handle = await asked(use, 'BTC_0_1') as Handle

    await expect(asExtensionFrame(async () => await handle.balance())).rejects.toMatchObject({ code: 'denied' })
    expect(called).not.toHaveBeenCalled()
  })

  it('leaves the child host\'s own install unattributed, as for every member', async () => {
    const { use, request } = install(undefined, undefined, false)

    await use('BTC_0_1')

    expect(request).toHaveBeenCalledOnce()
  })
})
