import { describe, expect, it, vi } from 'vitest'
import { IDENTIFIER, RESERVED_NAMES } from '../../../standards/type-spec.js'
import { installExtensionOrivon } from '../extension-orivon.js'
import { installSurfaceCodeStream } from '../main-world-code-stream.js'
import { installSurfaceErrors } from '../main-world-errors.js'
import { installSurfaceUse } from '../main-world-use.js'
import { LIMITS, fakeBridge, fakeSocketBridgeResult, installOrivon } from './main-world-socket.test-helpers.js'
import vm from 'node:vm'

// What an extension's own page gets of `orivon`: `use` and nothing else, with the handles a website's page gets, and none of
// the caller attribution a website's page has (an extension's scripts are its own page's).

type HandleFn = (...args: unknown[]) => Promise<unknown>
type Handle = { code: string, balance: HandleFn, extra?: HandleFn }
type UseFn = (codes: unknown, options?: unknown) => Promise<unknown>

function install (
  useRequest: (codes: readonly string[], groups?: readonly string[]) => Promise<unknown> = async (codes) => codes.map(() => null),
  useCall: (code: string, fn: string, args: readonly unknown[]) => Promise<unknown> = async () => undefined,
  useStream: () => unknown = () => ({ next: async () => ({ done: true, value: undefined }), cancel: () => {} })
): { streamed: ReturnType<typeof vi.fn>, target: { orivon?: unknown }, use: UseFn, request: ReturnType<typeof vi.fn>, called: ReturnType<typeof vi.fn> } {
  const request = vi.fn(useRequest)
  const called = vi.fn(useCall)
  const target: { orivon?: unknown } = {}
  const streamed = vi.fn(useStream)
  for (const before of [installSurfaceErrors, installSurfaceCodeStream]) before(LIMITS, target)
  installExtensionOrivon({ useRequest: request as never, useCall: called as never, useStream: streamed as never }, target)
  return { target, use: (target.orivon as { use: UseFn }).use, request, called, streamed }
}

describe('orivon on an extension page', () => {
  it('holds `use` and a version, frozen and locked, and no other capability', () => {
    const { target } = install()
    const orivon = target.orivon as Record<string, unknown>

    expect(Object.keys(orivon).sort()).toEqual(['use', 'version'])
    expect(Object.isFrozen(orivon)).toBe(true)
    expect(Object.getOwnPropertyDescriptor(target, 'orivon')).toMatchObject({ writable: false, configurable: false })
    for (const absent of ['fs', 'net', 'id', 'secrets', 'web', 'trust', 'app', 'site']) expect(absent in orivon).toBe(false)
  })

  it('builds the handles of the codes the extension holds, in the order asked, and null for the rest', async () => {
    const { use, request } = install(async () => [{ code: 'ETH_NET_0_1_READONLY', functions: ['balance'] }, null])

    const handles = await use(['ETH_NET_0_1_READONLY', 'WEB3_SCORE_0_1']) as [Handle, null]

    expect(handles[0].code).toBe('ETH_NET_0_1_READONLY')
    expect(Object.keys(handles[0])).toEqual(['code', 'balance'])
    expect(handles[1]).toBeNull()
    expect(Object.isFrozen(handles)).toBe(true)
    expect(Object.isFrozen(handles[0])).toBe(true)
    expect(Object.getPrototypeOf(handles[0])).toBeNull()
    expect(request).toHaveBeenCalledWith(['ETH_NET_0_1_READONLY', 'WEB3_SCORE_0_1'], undefined)
  })

  it('calls a function with the handle\'s own code and the arguments, and throws a failure as a real OrivonError', async () => {
    const answers = install(async () => [{ code: 'ETH_NET_0_1_READONLY', functions: ['balance'] }], async () => 42)
    const handle = await answers.use('ETH_NET_0_1_READONLY') as Handle
    await expect(handle.balance('0xabc', 3)).resolves.toBe(42)
    expect(answers.called).toHaveBeenCalledWith('ETH_NET_0_1_READONLY', 'balance', ['0xabc', 3])

    const failing = install(
      async () => [{ code: 'ETH_NET_0_1_READONLY', functions: ['balance'] }],
      async () => { throw Object.assign(new Error('revoked'), { name: 'OrivonError', code: 'denied' }) }
    )
    const refused = await ((await failing.use('ETH_NET_0_1_READONLY')) as Handle).balance().catch((error: unknown) => error)
    expect(refused).toBeInstanceOf(Error)
    expect(refused).toMatchObject({ name: 'OrivonError', code: 'denied' })
  })

  it('gives a function that streams as a stream, not as a call', async () => {
    const steps = [{ done: false, value: 'a' }, { done: false, value: 'b' }, { done: true, value: 'all' }]
    const { use, called, streamed } = install(async () => [{ code: 'LLM_0_1', functions: ['models', 'respond'], streams: ['respond'] }], async () => [], () => ({ next: async () => steps.shift(), cancel: () => {} }))
    const handle = await use('LLM_0_1') as { respond: (ask: unknown) => AsyncIterable<unknown> & { result: Promise<unknown> } }

    const stream = handle.respond('hi')
    const got: unknown[] = []
    for await (const piece of stream) got.push(piece)

    expect(got).toEqual(['a', 'b'])
    await expect(stream.result).resolves.toBe('all')
    expect(streamed).toHaveBeenCalledWith('LLM_0_1', 'respond', ['hi'])
    expect(called).not.toHaveBeenCalled()
  })

  it('fails a stream with a real OrivonError, and takes the builders it used off the page', async () => {
    const { use, target } = install(async () => [{ code: 'LLM_0_1', functions: ['respond'], streams: ['respond'] }], async () => undefined, () => ({ next: async () => { throw Object.assign(new Error('gone'), { name: 'OrivonError', code: 'denied' }) }, cancel: () => {} }))
    const handle = await use('LLM_0_1') as { respond: () => AsyncIterable<unknown> }

    const failure = await (async () => { for await (const piece of handle.respond()) void piece })().catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(Error)
    expect(failure).toMatchObject({ code: 'denied' })
    expect(Object.getOwnPropertySymbols(target)).toEqual([])
  })

  it('drops every reserved or malformed function name the main process might hand it, and an entry that is not exactly what was asked', async () => {
    const bad = [...RESERVED_NAMES, '', 'Balance', '1balance', 'bal-ance', 'a'.repeat(65), 7, null, {}, ['balance']]
    const { use } = install(async () => [{ code: 'ETH_NET_0_1_READONLY', functions: [...bad, 'balance', 'balance'] }])
    expect(Object.keys(await use('ETH_NET_0_1_READONLY') as Handle)).toEqual(['code', 'balance'])

    for (const entry of [{ code: 'WEB3_SCORE_0_1', functions: ['balance'] }, { functions: ['balance'] }, { code: 'ETH_NET_0_1_READONLY', functions: 'balance' }, { code: 'ETH_NET_0_1_READONLY', get functions () { return ['balance'] } }, 'x', undefined]) {
      expect(await install(async () => [entry]).use('ETH_NET_0_1_READONLY')).toBeNull()
    }
  })

  it.each([
    ['a number', 7],
    ['no argument', undefined],
    ['a list with a non-string', ['ETH_NET_0_1_READONLY', 7]],
    ['more codes than the page-side bound', Array.from({ length: 65 }, () => 'ETH_NET_0_1_READONLY')],
    ['an object posing as a list', { length: 1, 0: 'ETH_NET_0_1_READONLY' }]
  ])('rejects invalid for %s, before anything is sent', async (_name, codes) => {
    const { use, request } = install()
    await expect(use(codes)).rejects.toMatchObject({ name: 'OrivonError', code: 'invalid' })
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
    await expect(use(['ETH_NET_0_1_READONLY'], options)).rejects.toMatchObject({ code: 'invalid' })
    expect(request).not.toHaveBeenCalled()
  })

  it('passes the groups the extension narrowed to, copied', async () => {
    const { use, request } = install()
    const groups = ['read']
    await use(['ETH_NET_0_1_READONLY'], { groups })
    groups.push('write')
    expect(request).toHaveBeenCalledWith(['ETH_NET_0_1_READONLY'], ['read'])
  })

  it('does not refuse a caller whose script is an extension\'s: the page is the extension\'s', async () => {
    const { use } = install(async () => [{ code: 'ETH_NET_0_1_READONLY', functions: ['balance'] }])
    const asExtensionScript = new vm.Script('(fn) => fn()', { filename: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/popup.js' }).runInThisContext() as <T>(fn: () => T) => T
    const handle = await asExtensionScript(async () => await use('ETH_NET_0_1_READONLY'))
    expect((handle as Handle).code).toBe('ETH_NET_0_1_READONLY')
  })

  it('keeps the name rule, the reserved list and the bounds of the website page\'s handles', () => {
    const own = installExtensionOrivon.toString()
    const site = installSurfaceUse.toString()
    const listOf = (source: string): Set<string> => new Set(((/RESERVED_NAMES = \[([^\]]*)\]/.exec(source)?.[1] ?? '').match(/["']([^"']+)["']/g) ?? []).map((item) => item.slice(1, -1)))
    expect(listOf(own)).toEqual(RESERVED_NAMES)
    expect(listOf(own)).toEqual(listOf(site))
    expect(IDENTIFIER.source).toBe('^[a-z][A-Za-z0-9]{0,63}$')
    for (const rule of [/c >= 97 && c <= 122/, /c >= 65 && c <= 90/, /c >= 48 && c <= 57/, /name\.length > 64/, /MAX_ASKED = 64/, /MAX_HANDLE_FUNCTIONS = 128/]) {
      expect(own).toMatch(rule)
      expect(site).toMatch(rule)
    }
  })

  it('is unaffected by the website page\'s own install on another target', () => {
    const target: { orivon?: unknown } = {}
    installOrivon(fakeBridge(fakeSocketBridgeResult()), LIMITS, target)
    expect(Object.keys(target.orivon as object)).toContain('fs')
    expect(Object.keys(install().target.orivon as object)).not.toContain('fs')
  })
})
