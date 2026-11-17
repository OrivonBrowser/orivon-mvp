import { describe, expect, it, vi } from 'vitest'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import { runConformance } from '../../../standards/conformance.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import type { BuiltinEnvironment, BuiltinVerifier } from '../builtin-providers/environment.js'
import { createIpfsProvider } from '../builtin-providers/ipfs.js'
import { IMPORT_CHUNK_BYTES, ImportBook } from '../builtin-providers/ipfs-imports.js'
import type { ProviderContext } from '../standard-router.js'

const SITE = 'https://site.example'
const OTHER = 'https://other.example'
const NOW = 1_000_000
const signal = new AbortController().signal
const ctx: ProviderContext = { depth: 1, deadlineAt: NOW + 20_000, signal }
const otherCtx: ProviderContext = { depth: 1, deadlineAt: NOW + 20_000, signal }
const env: BuiltinEnvironment = { now: () => NOW, partiesOf: (context) => context === ctx ? { caller: SITE } : context === otherCtx ? { caller: OTHER } : undefined, routedApp: () => false }

/** `hello`, a raw block, and a CAR of it: the CAR the module's vectors import. */
const GOOD_CAR = '3aa265726f6f747381d82a582500015512202cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b98246776657273696f6e0129015512202cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b982468656c6c6f'
const GOOD_ROOT = 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq'
const car = Uint8Array.from(Buffer.from(GOOD_CAR, 'hex'))
const imported: HostReplies['ipfs-import'] = { ok: true, imported: { cid: GOOD_ROOT, blocks: 1, bytes: 5 } }

function verifierOf (overrides: Partial<BuiltinVerifier> = {}): { [K in keyof BuiltinVerifier]: ReturnType<typeof vi.fn> & BuiltinVerifier[K] } {
  const unused = (): never => { throw new Error('unexpected request') }
  return {
    verifierEthRpc: vi.fn(unused), verifierIpfsGet: vi.fn(unused), verifierIpfsAdd: vi.fn(unused), verifierIpfsImport: vi.fn(unused), verifierIpfsPin: vi.fn(unused),
    verifierIpfsPins: vi.fn(unused), verifierSwarmGet: vi.fn(unused), verifierNameRecords: vi.fn(unused), verifierRecordFetch: vi.fn(unused), ...overrides
  } as never
}

function providerOf (verifier: BuiltinVerifier): { call: (fn: string, args: unknown[], context?: ProviderContext, code?: string) => Promise<unknown>, lines: string[], book: ImportBook } {
  const lines: string[] = []
  const book = new ImportBook({ log: (line) => { lines.push(line) } })
  const provider = createIpfsProvider(verifier, env, book)
  return { call: async (fn, args, context = ctx, code = 'IPFS_0_2') => await provider.call(code, fn, args, context), lines, book }
}

async function failure (promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}

async function importWhole (call: ReturnType<typeof providerOf>['call'], id = 'folder', bytes = car, context = ctx): Promise<unknown> {
  await call('importBegin', [id, bytes.length], context)
  for (let at = 0; at < bytes.length; at += IMPORT_CHUNK_BYTES) await call('importChunk', [id, bytes.subarray(at, at + IMPORT_CHUNK_BYTES)], context)
  return await call('importEnd', [id], context)
}

describe('IPFS_0_2 over the built-in node', () => {
  it('imports a CAR the site sent in parts, and answers the root and the bytes the node kept', async () => {
    const verifier = verifierOf({ verifierIpfsImport: vi.fn(async () => imported) })
    const { call, lines } = providerOf(verifier)
    expect(await call('importBegin', ['folder', car.length])).toEqual({ chunkBytes: IMPORT_CHUNK_BYTES })
    expect(await call('importChunk', ['folder', car.subarray(0, 40)])).toEqual({ received: 40 })
    expect(await call('importChunk', ['folder', car.subarray(40)])).toEqual({ received: car.length })
    expect(await call('importEnd', ['folder'])).toEqual({ cid: GOOD_ROOT, bytes: 5 })
    expect(verifier.verifierIpfsImport).toHaveBeenCalledWith(SITE, car, 20_000, SITE, signal, undefined)
    expect(lines).toEqual([
      `[ipfs-import] begun: ${String(car.length)} bytes declared, 1 open`,
      `[ipfs-import] finished: ${String(car.length)} bytes in 2 chunks, kept 5 bytes in 1 blocks`
    ])
  })

  it('answers the functions of IPFS_0_1 as that code does', async () => {
    const verifier = verifierOf({ verifierIpfsPins: vi.fn(async () => ({ ok: true as const, pins: [{ cid: GOOD_ROOT }] })) })
    const { call } = providerOf(verifier)
    expect(await call('pins', [])).toEqual([GOOD_ROOT])
    expect(await call('pins', [], ctx, 'IPFS_0_1')).toEqual([GOOD_ROOT])
  })

  it('leaves an import to the code that names it: IPFS_0_1 has none, and answers unavailable', async () => {
    const { call } = providerOf(verifierOf())
    for (const fn of ['importBegin', 'importChunk', 'importEnd']) expect(await failure(call(fn, ['folder', 1], ctx, 'IPFS_0_1')), fn).toBe('unavailable')
  })

  it('does not let another site finish, feed or see an import it did not begin', async () => {
    const verifier = verifierOf({ verifierIpfsImport: vi.fn(async () => imported) })
    const { call } = providerOf(verifier)
    await call('importBegin', ['folder', car.length])
    await call('importChunk', ['folder', car])
    expect(await failure(call('importEnd', ['folder'], otherCtx))).toBe('invalid')
    expect(await failure(call('importChunk', ['folder', car], otherCtx))).toBe('invalid')
    expect(verifier.verifierIpfsImport).not.toHaveBeenCalled()
    expect(await call('importEnd', ['folder'])).toEqual({ cid: GOOD_ROOT, bytes: 5 })
  })

  it('refuses a CAR whose header names no single root without asking the node, and frees the place', async () => {
    const verifier = verifierOf()
    const { call, book, lines } = providerOf(verifier)
    expect(await failure(importWhole(call, 'garbage', Uint8Array.from([1, 2, 3, 4, 5])))).toBe('invalid')
    expect(verifier.verifierIpfsImport).not.toHaveBeenCalled()
    expect(book.counts).toMatchObject({ begun: 1, refused: 1, open: 0 })
    expect(lines.at(-1)).toBe('[ipfs-import] refused: the CAR does not decode (5 of 5 bytes received)')
  })

  it.each([
    ['refused', 'invalid'],
    ['limit', 'limit'],
    ['unavailable', 'unavailable'],
    ['unverifiable', 'unavailable'],
    ['not-found', 'unavailable']
  ] as const)('maps a host answer of %s to %s, and records the import as refused', async (hostFailure, code) => {
    const verifier = verifierOf({ verifierIpfsImport: vi.fn(async () => ({ ok: false as const, failure: hostFailure, reason: 'a reason the page never sees' })) })
    const { call, book, lines } = providerOf(verifier)
    expect(await failure(importWhole(call))).toBe(code)
    expect(book.counts).toMatchObject({ refused: 1, finished: 0, open: 0 })
    expect(lines.at(-1)).toBe(`[ipfs-import] refused: the node side answered ${hostFailure} (${String(car.length)} of ${String(car.length)} bytes received)`)
    // The same id is free to begin again.
    expect(await call('importBegin', ['folder', car.length])).toEqual({ chunkBytes: IMPORT_CHUNK_BYTES })
  })

  it('frees the place of an import whose host did not answer, and passes the error on', async () => {
    const verifier = verifierOf({ verifierIpfsImport: vi.fn(async () => { throw Object.assign(new Error('timed out'), { code: 'timeout' }) }) })
    const { call, book, lines } = providerOf(verifier)
    expect(await failure(importWhole(call))).toBe('timeout')
    expect(book.counts).toMatchObject({ refused: 1, open: 0 })
    expect(lines.at(-1)).toContain('the host did not answer')
  })

  it('writes nothing of a content id, a path or an id the page chose into the report', async () => {
    const verifier = verifierOf({ verifierIpfsImport: vi.fn(async () => imported) })
    const { call, lines } = providerOf(verifier)
    await importWhole(call, 'a-name-only-the-page-knows')
    await failure(importWhole(call, 'another-private-name', Uint8Array.from([1, 2, 3])))
    const report = lines.join('\n')
    expect(report).not.toContain('a-name-only-the-page-knows')
    expect(report).not.toContain('another-private-name')
    expect(report).not.toContain(GOOD_ROOT)
    expect(report).not.toContain('bafk')
  })

  it('answers unavailable to an import made for an app routed through a tunnel', async () => {
    const verifier = verifierOf()
    const book = new ImportBook({ log: () => undefined })
    const routed: BuiltinEnvironment = { ...env, routedApp: () => true }
    const provider = createIpfsProvider(verifier, routed, book)
    for (const fn of ['importBegin', 'importChunk', 'importEnd']) expect(await failure(provider.call('IPFS_0_2', fn, ['folder', 1], ctx)), fn).toBe('unavailable')
    expect(book.counts.begun).toBe(0)
  })

  it('passes the module\'s behaviour vectors, an import of a CAR included', async () => {
    const module = OFFICIAL_MODULES.find((found) => found.code === 'IPFS_0_2')
    if (module === undefined) throw new Error('IPFS_0_2 is not an official module')
    const verifier = verifierOf({
      verifierIpfsGet: vi.fn(async () => ({ ok: false as const, failure: 'refused' as const, reason: 'the CID is not a base32 CIDv1' })),
      verifierIpfsPins: vi.fn(async () => ({ ok: true as const, pins: [] })),
      // The node takes the CAR whose root block it carries and refuses the one that lacks it.
      verifierIpfsImport: vi.fn(async (_principal: string, bytes: Uint8Array) => Buffer.from(bytes).toString('hex') === GOOD_CAR ? imported : { ok: false as const, failure: 'refused' as const, reason: 'the node would not take that CAR' })
    })
    const { call } = providerOf(verifier)
    const report = await runConformance(module, async (fn, args) => await call(fn, [...args]))
    expect(report.failed).toEqual([])
    expect(report).toMatchObject({ ran: 16, passed: 16, skipped: 10 })
    expect(verifier.verifierIpfsImport).toHaveBeenCalledTimes(2)
  })
})
