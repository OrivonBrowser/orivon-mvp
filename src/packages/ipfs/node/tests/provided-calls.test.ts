// What the node page answers for the code of a site, call by call: in the space the browser stamped for it (`IntegrationCallContext.partition`), with the words a page may be told, and
// with an import's three steps held to the site that began them. These are the claims the browser's own IPFS provider kept before the page answered `IPFS_0_1` and `IPFS_0_2`.
import { describe, expect, it, vi } from 'vitest'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import { runConformance } from '../../../../standards/conformance.js'
import { OFFICIAL_MODULES } from '../../../../standards/official/index.js'
import { CANNOT_KEEP_WORDS, NODE_BUSY_WORDS, NODE_DOWN_WORDS, NODE_FAULT_WORDS, NOT_ON_NETWORK_WORDS, NO_NODE_WORDS, SPACE_FULL_WORDS } from '../../../../protocols/verifier-host/keep-words.js'
import { MAX_CODE_READ_BYTES } from '../../../../protocols/verifier-host/protocol.js'
import type { CodeReply } from '../../../../protocols/verifier-host/protocol.js'
import type { PublishGroup, PublishOutcome } from '../../publish-report.js'
import { createAnnounced } from '../announce.js'
import { IMPORT_CHUNK_BYTES, ImportBook } from '../imports.js'
import type { Keeps } from '../keep.js'
import { notKeptOf } from '../kept-copies.js'
import type { KeptCopies } from '../kept-copies.js'
import type { NamedReads } from '../named-reads.js'
import { createProvided } from '../provided.js'
import type { PublishOps } from '../publish.js'
import type { SiteNames } from '../site-names.js'
import type { Reads } from '../read.js'

const SPACE = 'a'.repeat(43)
const OTHER = 'b'.repeat(43)
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const signal = new AbortController().signal

/** `hello`, a raw block, and a CAR of it: the CAR the module's vectors import. */
const GOOD_CAR = '3aa265726f6f747381d82a582500015512202cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b98246776657273696f6e0129015512202cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b982468656c6c6f'
const GOOD_ROOT = 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq'
const car = Uint8Array.from(Buffer.from(GOOD_CAR, 'hex'))
const imported: CodeReply<{ imported: { cid: string, blocks: number, bytes: number } }> = { ok: true, imported: { cid: GOOD_ROOT, blocks: 1, bytes: 5 } }

/** The error each member of `orivonIntegration` makes, as the browser's contract names its code. */
const coded = (code: string) => (words: string): Error => Object.assign(new Error(words), { code })
const context = (partition: string | null = SPACE): IntegrationCallContext => ({ depth: 1, deadlineAt: Infinity, signal, ...(partition === null ? {} : { partition }) } as unknown as IntegrationCallContext)

const failed = (failure: 'refused' | 'limit' | 'unavailable' | 'not-found' | 'unverifiable', reason: string): CodeReply<never> => ({ ok: false, failure, reason })

const noted: Array<[PublishGroup, PublishOutcome]> = []

function pageOf (parts: { reads?: Partial<Reads>, keeps?: Partial<Keeps>, announces?: readonly string[], copies?: Pick<KeptCopies, 'make' | 'unpinned'> } = {}): { page: ReturnType<typeof createProvided>, imports: ImportBook, lines: string[] } {
  const lines: string[] = []
  const imports = new ImportBook({ log: (line) => { lines.push(line) }, error: (code, reason) => coded(code === 'invalid' ? 'invalid' : 'limit')(reason) })
  const reads = parts.reads as Reads | undefined
  const keeps = parts.keeps as Keeps | undefined
  // The publish and address groups, over a node that is asked only what it announces: what these specs call is a call that carries no site's names, and the checks that end a call before the node is.
  const announced = createAnnounced({
    node: {
      run: async (request: { readonly op: { readonly op: string } }) => {
        if (request.op.op !== 'provided') throw new Error('the node is not asked')
        return { ok: true, published: { op: 'provided', provided: (parts.announces ?? []).map((cid) => ({ cid, announced: 1 })), reachable: true } }
      },
      addresses: async () => { throw new Error('the node is not asked') }
    } as unknown as PublishOps,
    names: {} as SiteNames,
    keeps: keeps ?? {} as Keeps,
    announcing: () => true,
    relaySet: () => false,
    portOpens: () => false,
    denied: () => false,
    recheck: async () => {},
    mapping: () => ({ state: 'off' }),
    settled: () => true,
    yes: async () => {},
    changed: () => {},
    refusal: coded('invalid'),
    limit: coded('limit'),
    unavailable: coded('unavailable'),
    unsent: coded('unavailable')
  })
  return { page: createProvided({ reads: reads ?? {} as Reads, keeps: keeps ?? {} as Keeps, imports, named: {} as NamedReads, announced, ...(parts.copies === undefined ? {} : { copies: parts.copies, notes: { noteRead: () => {}, note: (group: PublishGroup, outcome: PublishOutcome) => { noted.push([group, outcome]) } } }), refusal: coded('invalid'), limit: coded('limit'), unavailable: coded('unavailable'), unsent: coded('unavailable') }), imports, lines }
}

/** The code and the words of the error a call ended with, or `answered`. */
async function told (run: () => unknown): Promise<{ code: string, message: string } | 'answered'> {
  try {
    await run()
    return 'answered'
  } catch (error) {
    const { code, message } = error as { code: string, message: string }
    return { code, message }
  }
}

describe('the reads of the node page for the code of a site', () => {
  it('reads a file in the space of the caller, up to the limit the module declares', async () => {
    const get = vi.fn(async () => ({ ok: true as const, bytes: new Uint8Array([1, 2, 3]) }))
    const { page } = pageOf({ reads: { get } })
    expect(await page.IPFS_0_1.get!(context(), CID, '/a.txt')).toEqual(new Uint8Array([1, 2, 3]))
    expect(get).toHaveBeenCalledWith(SPACE, CID, '/a.txt', 4 * 1024 * 1024, signal)
    expect(MAX_CODE_READ_BYTES).toBe(4 * 1024 * 1024)
  })

  it('reads for a caller that was stamped no space, keeps nothing for it and lists nothing it kept', async () => {
    const get = vi.fn(async () => ({ ok: true as const, bytes: new Uint8Array([1]) }))
    const add = vi.fn(async () => ({ ok: true as const, cid: CID }))
    const pins = vi.fn(async () => ({ ok: true as const, pins: [{ cid: CID }] }))
    const { page } = pageOf({ reads: { get }, keeps: { add, pins } })
    expect(await page.IPFS_0_1.get!(context(null), CID)).toEqual(new Uint8Array([1]))
    expect(get).toHaveBeenCalledWith(undefined, CID, undefined, MAX_CODE_READ_BYTES, signal)
    for (const [fn, args] of [['add', [new Uint8Array([1])]], ['pin', [CID]], ['unpin', [CID]]] as const) {
      expect(await told(async () => await page.IPFS_0_1[fn]!(context(null), ...args)), fn).toEqual({ code: 'invalid', message: 'a node keeps content only in the space of a site that asks' })
    }
    // Nothing is kept for a call with no space, so there is nothing to list, and the node is not asked: a space is the only thing that names what it holds.
    expect(await page.IPFS_0_1.pins!(context(null))).toEqual([])
    expect(await page.IPFS_0_2.pins!(context(null))).toEqual([])
    expect(add).not.toHaveBeenCalled()
    expect(pins).not.toHaveBeenCalled()
  })

  it('answers what a path is, a file or a folder with its size, in the space of the caller and for both codes', async () => {
    const stat = vi.fn(async (_space: string | undefined, _cid: string, path: string | undefined) => path === undefined ? { ok: true as const, kind: 'directory' as const, size: 4096 } : { ok: true as const, kind: 'file' as const, size: 84 })
    const get = vi.fn()
    const { page } = pageOf({ reads: { stat, get } })
    expect(await page.IPFS_0_2.stat!(context(), CID)).toEqual({ size: 4096, kind: 'directory' })
    expect(await page.IPFS_0_1.stat!(context(), CID, '/index.html')).toEqual({ size: 84, kind: 'file' })
    expect(stat).toHaveBeenLastCalledWith(SPACE, CID, '/index.html', signal)
    expect(get).not.toHaveBeenCalled()
  })

  it('leaves to the next provider a stat of a folder or an oversized file the mount cannot say, a missing path and a block that did not match, and refuses a bad content id', async () => {
    const stat = async (reply: CodeReply<never>, cid = CID): Promise<unknown> => await told(async () => await pageOf({ reads: { stat: async () => reply } }).page.IPFS_0_1.stat!(context(), cid))
    expect(await stat(failed('refused', 'that names a folder, not a file'))).toEqual({ code: 'unavailable', message: '' })
    expect(await stat(failed('limit', 'over the read limit'))).toEqual({ code: 'unavailable', message: '' })
    expect(await stat(failed('not-found', '/nowhere is not in this content'))).toEqual({ code: 'unavailable', message: '' })
    expect(await stat(failed('unverifiable', 'a block did not match'))).toEqual({ code: 'unavailable', message: '' })
    const never = vi.fn()
    expect(await told(async () => await pageOf({ reads: { stat: never } }).page.IPFS_0_1.stat!(context(), 'not a content id'))).toMatchObject({ code: 'invalid' })
    expect(never).not.toHaveBeenCalled()
  })

  it('maps a read past the limit to limit, a refused request to invalid and a block that did not match to unavailable', async () => {
    const get = async (failure: 'limit' | 'refused' | 'unverifiable'): Promise<unknown> => await told(async () => await pageOf({ reads: { get: async () => failed(failure, 'x') } }).page.IPFS_0_1.get!(context(), CID))
    expect(await get('limit')).toMatchObject({ code: 'limit' })
    expect(await get('refused')).toMatchObject({ code: 'invalid' })
    expect(await get('unverifiable')).toEqual({ code: 'unavailable', message: '' })
  })
})

describe('the keeps of the node page for the code of a site', () => {
  it('adds, pins, unpins and lists in the space of the caller', async () => {
    const keeps = {
      add: vi.fn(async () => ({ ok: true as const, cid: CID })),
      pin: vi.fn(async () => ({ ok: true as const, pin: { cid: CID, bytes: 12 } })),
      pins: vi.fn(async () => ({ ok: true as const, pins: [{ cid: CID }, { cid: 'bafy2' }] }))
    }
    const { page } = pageOf({ keeps })
    expect(await page.IPFS_0_1.add!(context(), new Uint8Array([9]), 'a.txt')).toEqual({ cid: CID })
    expect(keeps.add).toHaveBeenCalledWith(SPACE, new Uint8Array([9]), signal)
    expect(await page.IPFS_0_1.pin!(context(), CID)).toEqual({ cid: CID, bytes: 12 })
    expect(keeps.pin).toHaveBeenLastCalledWith(SPACE, CID, false, signal, undefined)
    expect(await page.IPFS_0_1.unpin!(context(), CID)).toBe(true)
    expect(keeps.pin).toHaveBeenLastCalledWith(SPACE, CID, true, signal, undefined)
    expect(await page.IPFS_0_1.pins!(context())).toEqual([CID, 'bafy2'])
    expect(keeps.pins).toHaveBeenCalledWith(SPACE, signal)
  })

  it('refuses to unpin a folder the node still announces for the caller, and lets go of one it does not, so a pin never goes while its root is put to the network', async () => {
    const pin = vi.fn(async () => ({ ok: true as const, pin: { cid: CID } }))
    const announcing = pageOf({ keeps: { pin }, announces: [CID] })
    expect(await told(async () => await announcing.page.IPFS_0_2.unpin!(context(), CID))).toEqual({ code: 'invalid', message: 'the folder is still announced: withdraw it first' })
    expect(pin).not.toHaveBeenCalled()
    const other = pageOf({ keeps: { pin }, announces: [GOOD_ROOT] })
    expect(await other.page.IPFS_0_2.unpin!(context(), CID)).toBe(true)
    expect(pin).toHaveBeenCalledTimes(1)
  })

  it('answers false for unpinning a content id the node does not hold', async () => {
    const { page } = pageOf({ keeps: { pin: async () => failed('not-found', 'not pinned') } })
    expect(await page.IPFS_0_1.unpin!(context(), CID)).toBe(false)
  })

  it('ends a pin at the deadline of the call, and at none when the call has none', async () => {
    const pin = vi.fn(async () => ({ ok: true as const, pin: { cid: CID } }))
    const { page } = pageOf({ keeps: { pin } })
    await page.IPFS_0_1.pin!({ ...context(), deadlineAt: Date.now() + 20_000 } as IntegrationCallContext, CID)
    const left = (pin.mock.calls[0] as unknown as unknown[])[4] as number
    expect(left).toBeGreaterThan(0)
    expect(left).toBeLessThanOrEqual(20_000)
  })

  const CALLS: ReadonlyArray<readonly ['add' | 'pin' | 'unpin' | 'pins', unknown[]]> = [['add', [new Uint8Array([1])]], ['pin', [CID]], ['unpin', [CID]], ['pins', []]]
  const answering = (reply: CodeReply<never>): ReturnType<typeof pageOf>['page'] => {
    const answer = async (): Promise<CodeReply<never>> => reply
    return pageOf({ keeps: { add: answer, pin: answer, pins: answer } as unknown as Keeps }).page
  }

  it.each(CALLS)('%s passes on the words of why the node cannot keep: no node, a full space, a node that is down, a node that failed, a node busy, content it cannot check', async (fn, args) => {
    for (const words of [NO_NODE_WORDS, SPACE_FULL_WORDS, NODE_DOWN_WORDS, NODE_FAULT_WORDS, NODE_BUSY_WORDS, CANNOT_KEEP_WORDS]) {
      expect(await told(async () => await answering(failed('unavailable', words)).IPFS_0_1[fn]!(context(), ...args))).toEqual({ code: 'unavailable', message: words })
    }
  })

  it.each(CALLS)('%s tells the tail of a node that is down no further than the words that begin it', async (fn, args) => {
    const reply = failed('unavailable', `${NODE_DOWN_WORDS}: connect ECONNREFUSED 127.0.0.1:4001`)
    expect(await told(async () => await answering(reply).IPFS_0_1[fn]!(context(), ...args))).toEqual({ code: 'unavailable', message: NODE_DOWN_WORDS })
  })

  it.each(CALLS)('%s gives any other reason no words, so the browser says the one wording of every unavailable', async (fn, args) => {
    expect(await told(async () => await answering(failed('unavailable', 'the node answered 503 to the content')).IPFS_0_1[fn]!(context(), ...args))).toEqual({ code: 'unavailable', message: '' })
  })

  it('tells a pin of content the node could not fetch what it could not do, though the node answered not found', async () => {
    expect(await told(async () => await answering(failed('not-found', NOT_ON_NETWORK_WORDS)).IPFS_0_1.pin!(context(), CID))).toEqual({ code: 'unavailable', message: NOT_ON_NETWORK_WORDS })
  })

  it('does not let the words pass under another code: a limit is told with its reason for the log only, and the browser words it for the asker', async () => {
    expect(await told(async () => await answering(failed('limit', SPACE_FULL_WORDS)).IPFS_0_1.pin!(context(), CID))).toMatchObject({ code: 'limit' })
  })
})

describe('the functions of the node page', () => {
  it('answers every function of the module on IPFS_0_1, and an import, the publish group and the address group on IPFS_0_2 beside them', () => {
    const { page } = pageOf()
    expect(Object.keys(page.IPFS_0_1).sort()).toEqual(['add', 'get', 'pin', 'pins', 'stat', 'unpin'])
    expect(Object.keys(page.IPFS_0_2).sort()).toEqual(['add', 'get', 'importBegin', 'importChunk', 'importEnd', 'keyCreate', 'namePublish', 'pin', 'pins', 'provide', 'published', 'stat', 'unpin', 'unprovide'])
  })

  it('answers the functions of IPFS_0_1 as that code does', async () => {
    const { page } = pageOf({ keeps: { pins: async () => ({ ok: true as const, pins: [{ cid: GOOD_ROOT }] }) } })
    expect(await page.IPFS_0_2.pins!(context())).toEqual([GOOD_ROOT])
    expect(await page.IPFS_0_1.pins!(context())).toEqual([GOOD_ROOT])
  })
})

describe('the preview of a folder a site keeps, answered by the node page', () => {
  const ADDRESS = 'ipfskept://aaaaaaaaaaaaaaaaaaaaaaaaaa'
  const copiesOf = (reply: CodeReply<{ address: string }> | Error = { ok: true, address: ADDRESS }) => ({
    make: vi.fn(async () => { if (reply instanceof Error) throw reply; return reply }),
    unpinned: vi.fn(async () => {})
  })

  it('answers previewOpen of IPFS_0_2 and IPFS_0_3 with the address of a copy made in the caller\'s space, for a call that stays on the time the call has left', async () => {
    const copies = copiesOf()
    const { page } = pageOf({ copies })
    expect(await page.IPFS_0_2.previewOpen!(context(), CID)).toBe(ADDRESS)
    expect(await page.IPFS_0_3.previewOpen!(context(), CID)).toBe(ADDRESS)
    expect(copies.make).toHaveBeenLastCalledWith(SPACE, CID, signal, undefined)
    expect(Object.keys(page.IPFS_0_1)).not.toContain('previewOpen')
    expect(Object.keys(page.IPFS_0_2)).toContain('previewOpen')
    expect(Object.keys(page.IPFS_0_3)).toContain('previewOpen')
  })

  it('answers no previewOpen where the page was given no copies', () => {
    const { page } = pageOf()
    expect(Object.keys(page.IPFS_0_2)).not.toContain('previewOpen')
    expect(Object.keys(page.IPFS_0_3)).not.toContain('previewOpen')
  })

  it('refuses text that is no content id and a call that carries no space as invalid, asking the copies nothing', async () => {
    const copies = copiesOf()
    const { page } = pageOf({ copies })
    for (const bad of ['not a content id', '', 42, null, undefined, 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG']) {
      expect(await told(async () => await page.IPFS_0_2.previewOpen!(context(), bad)), String(bad)).toMatchObject({ code: 'invalid' })
    }
    expect(await told(async () => await page.IPFS_0_2.previewOpen!(context(null), CID))).toMatchObject({ code: 'invalid', message: 'a node keeps content only in the space of a site that asks' })
    expect(copies.make).not.toHaveBeenCalled()
  })

  it('tells a folder the caller does not keep as invalid, a limit as limit and a node that did not answer as unavailable', async () => {
    const notKept = Object.assign(failed('refused', 'the site keeps no such folder'), { notKept: true as const })
    expect(notKeptOf(notKept)).toBe(true)
    expect(await told(async () => await pageOf({ copies: copiesOf(notKept) }).page.IPFS_0_2.previewOpen!(context(), CID))).toMatchObject({ code: 'invalid' })
    expect(await told(async () => await pageOf({ copies: copiesOf(failed('limit', 'the folder holds more than 8192 blocks')) }).page.IPFS_0_2.previewOpen!(context(), CID))).toMatchObject({ code: 'limit' })
    expect(await told(async () => await pageOf({ copies: copiesOf(failed('unavailable', NODE_DOWN_WORDS)) }).page.IPFS_0_2.previewOpen!(context(), CID))).toEqual({ code: 'unavailable', message: NODE_DOWN_WORDS })
    expect(await told(async () => await pageOf({ copies: copiesOf(new Error('boom')) }).page.IPFS_0_2.previewOpen!(context(), CID))).toMatchObject({ message: 'boom' })
  })

  it('counts each opening by how it ended, under the previews group and by closed word only', async () => {
    noted.length = 0
    const notKept = Object.assign(failed('refused', 'the site keeps no such folder'), { notKept: true as const })
    await told(async () => await pageOf({ copies: copiesOf() }).page.IPFS_0_2.previewOpen!(context(), CID))
    await told(async () => await pageOf({ copies: copiesOf(notKept) }).page.IPFS_0_2.previewOpen!(context(), CID))
    await told(async () => await pageOf({ copies: copiesOf() }).page.IPFS_0_2.previewOpen!(context(), 'nonsense'))
    await told(async () => await pageOf({ copies: copiesOf(failed('limit', 'x')) }).page.IPFS_0_2.previewOpen!(context(), CID))
    await told(async () => await pageOf({ copies: copiesOf(failed('unavailable', 'x')) }).page.IPFS_0_2.previewOpen!(context(), CID))
    await told(async () => await pageOf({ copies: copiesOf(failed('unverifiable', 'x')) }).page.IPFS_0_2.previewOpen!(context(), CID))
    await told(async () => await pageOf({ copies: copiesOf(new Error('boom')) }).page.IPFS_0_2.previewOpen!(context(), CID))
    expect(noted).toEqual([['previews', 'ok'], ['previews', 'not-kept'], ['previews', 'invalid'], ['previews', 'limit'], ['previews', 'unavailable'], ['previews', 'failed'], ['previews', 'failed']])
  })

  it('tells the copies a pin was let go of once the node did it, and tells them nothing of one it did not let go of', async () => {
    const copies = copiesOf()
    const pin = vi.fn(async (): Promise<CodeReply<{ pin: { cid: string } }>> => ({ ok: true, pin: { cid: CID } }))
    const { page } = pageOf({ copies, keeps: { pin } })
    expect(await page.IPFS_0_2.unpin!(context(), CID)).toBe(true)
    expect(copies.unpinned).toHaveBeenCalledWith(SPACE, CID)
    copies.unpinned.mockClear()
    pin.mockImplementation(async () => failed('not-found', 'no such pin') as never)
    expect(await page.IPFS_0_2.unpin!(context(), CID)).toBe(false)
    pin.mockImplementation(async () => failed('unavailable', 'down') as never)
    expect(await told(async () => await page.IPFS_0_2.unpin!(context(), CID))).toMatchObject({ code: 'unavailable' })
    expect(copies.unpinned).not.toHaveBeenCalled()
  })
})

/** An import made whole: its three steps, the CAR in chunks. */
async function importWhole (page: ReturnType<typeof createProvided>, id = 'folder', bytes = car, as = context()): Promise<unknown> {
  await page.IPFS_0_2.importBegin!(as, id, bytes.length)
  for (let at = 0; at < bytes.length; at += IMPORT_CHUNK_BYTES) await page.IPFS_0_2.importChunk!(as, id, bytes.subarray(at, at + IMPORT_CHUNK_BYTES))
  return await page.IPFS_0_2.importEnd!(as, id)
}

describe('the import of a folder by the node page', () => {
  it('takes a CAR the site sent in parts, and answers the root and the bytes the node kept', async () => {
    const importCar = vi.fn(async () => imported)
    const { page, lines } = pageOf({ keeps: { importCar } })
    expect(await page.IPFS_0_2.importBegin!(context(), 'folder', car.length)).toEqual({ chunkBytes: IMPORT_CHUNK_BYTES })
    expect(await page.IPFS_0_2.importChunk!(context(), 'folder', car.subarray(0, 40))).toEqual({ received: 40 })
    expect(await page.IPFS_0_2.importChunk!(context(), 'folder', car.subarray(40))).toEqual({ received: car.length })
    expect(await page.IPFS_0_2.importEnd!(context(), 'folder')).toEqual({ cid: GOOD_ROOT, bytes: 5 })
    expect(importCar).toHaveBeenCalledWith(SPACE, car, signal)
    expect(lines).toEqual([
      `[ipfs-import] begun: ${String(car.length)} bytes declared, 1 open`,
      `[ipfs-import] finished: ${String(car.length)} bytes in 2 chunks, kept 5 bytes in 1 blocks`
    ])
  })

  it('does not let another site finish, feed or see an import it did not begin', async () => {
    const importCar = vi.fn(async () => imported)
    const { page } = pageOf({ keeps: { importCar } })
    await page.IPFS_0_2.importBegin!(context(), 'folder', car.length)
    await page.IPFS_0_2.importChunk!(context(), 'folder', car)
    expect(await told(async () => await page.IPFS_0_2.importEnd!(context(OTHER), 'folder'))).toMatchObject({ code: 'invalid' })
    expect(await told(async () => await page.IPFS_0_2.importChunk!(context(OTHER), 'folder', car))).toMatchObject({ code: 'invalid' })
    expect(importCar).not.toHaveBeenCalled()
    expect(await page.IPFS_0_2.importEnd!(context(), 'folder')).toEqual({ cid: GOOD_ROOT, bytes: 5 })
  })

  it('refuses a CAR whose header names no single root without asking the node, and frees the place', async () => {
    const importCar = vi.fn(async () => imported)
    const { page, imports, lines } = pageOf({ keeps: { importCar } })
    expect(await told(async () => await importWhole(page, 'garbage', Uint8Array.from([1, 2, 3, 4, 5])))).toMatchObject({ code: 'invalid' })
    expect(importCar).not.toHaveBeenCalled()
    expect(imports.counts).toMatchObject({ begun: 1, refused: 1, open: 0 })
    expect(lines.at(-1)).toBe('[ipfs-import] refused: the CAR does not decode (5 of 5 bytes received)')
  })

  it.each([
    ['refused', 'invalid'],
    ['limit', 'limit'],
    ['unavailable', 'unavailable'],
    ['unverifiable', 'unavailable'],
    ['not-found', 'unavailable']
  ] as const)('maps a node answer of %s to %s, and records the import as refused', async (nodeFailure, code) => {
    const { page, imports, lines } = pageOf({ keeps: { importCar: async () => failed(nodeFailure, 'a reason the page never sees') } })
    expect(await told(async () => await importWhole(page))).toMatchObject({ code })
    expect(imports.counts).toMatchObject({ refused: 1, finished: 0, open: 0 })
    expect(lines.at(-1)).toBe(`[ipfs-import] refused: the node side answered ${nodeFailure} (${String(car.length)} of ${String(car.length)} bytes received)`)
    // The same id is free to begin again.
    expect(await page.IPFS_0_2.importBegin!(context(), 'folder', car.length)).toEqual({ chunkBytes: IMPORT_CHUNK_BYTES })
  })

  it('frees the place of an import whose node did not answer, and passes the error on', async () => {
    const { page, imports, lines } = pageOf({ keeps: { importCar: async () => { throw Object.assign(new Error('timed out'), { code: 'timeout' }) } } })
    expect(await told(async () => await importWhole(page))).toMatchObject({ code: 'timeout' })
    expect(imports.counts).toMatchObject({ refused: 1, open: 0 })
    expect(lines.at(-1)).toContain('the node did not answer')
  })

  it('writes nothing of a content id, a path or an id the page chose into the report', async () => {
    const { page, lines } = pageOf({ keeps: { importCar: async () => imported } })
    await importWhole(page, 'a-name-only-the-page-knows')
    await told(async () => await importWhole(page, 'another-private-name', Uint8Array.from([1, 2, 3])))
    const report = lines.join('\n')
    expect(report).not.toContain('a-name-only-the-page-knows')
    expect(report).not.toContain('another-private-name')
    expect(report).not.toContain(GOOD_ROOT)
    expect(report).not.toContain('bafk')
  })

  it('keeps an import of the space it was begun in: a call with no space begins none', async () => {
    const { page, imports } = pageOf()
    expect(await told(async () => await page.IPFS_0_2.importBegin!(context(null), 'folder', 1))).toMatchObject({ code: 'invalid' })
    expect(imports.counts.begun).toBe(0)
  })

  it('passes the vectors of IPFS_0_2 when the call carries no space, as the install tests the node: the browser makes those calls, and they carry none, so the vectors of an import, which need a site\'s space, are live ones and are left out', async () => {
    const module = OFFICIAL_MODULES.find((found) => found.code === 'IPFS_0_2')
    if (module === undefined) throw new Error('IPFS_0_2 is not an official module')
    const importCar = vi.fn(async () => imported)
    const pins = vi.fn(async () => ({ ok: true as const, pins: [{ cid: GOOD_ROOT }] }))
    const make = vi.fn(async () => ({ ok: true as const, address: 'ipfskept://aaaaaaaaaaaaaaaaaaaaaaaaaa' }))
    const { page } = pageOf({ reads: { get: async () => failed('refused', 'the CID is not a base32 CIDv1') }, keeps: { pins, importCar }, copies: { make, unpinned: async () => {} } })
    const report = await runConformance(module, async (fn, args) => {
      const answer = page.IPFS_0_2[fn]
      if (answer === undefined) throw coded('unavailable')('no provider can answer this call now')
      return await answer(context(null), ...args)
    })
    expect(report.failed).toEqual([])
    // The vector of previewOpen runs now that the node page answers it: a text that is no content id is refused before any copy is made.
    expect(report).toMatchObject({ ran: 9, passed: 9, skipped: 17 })
    expect(make).not.toHaveBeenCalled()
    expect(importCar).not.toHaveBeenCalled()
    expect(pins).not.toHaveBeenCalled()
  })

  it('tells a call that serves no site that it has no folder, no name and no key, and never asks the node for it', async () => {
    const { page } = pageOf()
    expect(await page.IPFS_0_2.published!(context(null))).toEqual({ relay: 'none', reachable: false, reach: 'unreachable', reason: 'no-port-mapping', sites: [] })
    expect(await page.IPFS_0_3.keys!(context(null))).toEqual([])
    expect(await page.IPFS_0_3.nameKept!(context(null))).toEqual([])
    // A call with a space but no id has no names of its own either; what it is told of a folder is its space's.
    expect(await page.IPFS_0_3.keys!(context())).toEqual([])
    expect(await page.IPFS_0_3.nameKept!(context())).toEqual([])
    expect(await told(async () => await page.IPFS_0_3.keyCreate!(context(null), 'site'))).toMatchObject({ code: 'invalid' })
    expect(await told(async () => await page.IPFS_0_3.namePut!(context(), 'k51', new Uint8Array([1])))).toMatchObject({ code: 'invalid' })
  })

  it('marks live every vector of an import and no other, so that none of them is left to pass by a refusal that only happens to match', () => {
    const module = OFFICIAL_MODULES.find((found) => found.code === 'IPFS_0_2')
    if (module === undefined) throw new Error('IPFS_0_2 is not an official module')
    const imports = module.behaviour.vectors.filter((vector) => ['importBegin', 'importChunk', 'importEnd'].includes(vector.fn))
    expect(imports).toHaveLength(14)
    expect(imports.filter((vector) => vector.live !== true)).toEqual([])
    expect(module.behaviour.vectors.filter((vector) => vector.live === true && !imports.includes(vector)).map((vector) => vector.fn)).toEqual(['stat'])
  })

  it('passes the vectors of IPFS_0_2 that need a space, an import of a CAR included, when they are run in one', async () => {
    const module = OFFICIAL_MODULES.find((found) => found.code === 'IPFS_0_2')
    if (module === undefined) throw new Error('IPFS_0_2 is not an official module')
    const importCar = vi.fn(async (_space: string, bytes: Uint8Array): Promise<CodeReply<{ imported: { cid: string, blocks: number, bytes: number } }>> =>
      // The node takes the CAR whose root block it carries and refuses the one that lacks it.
      Buffer.from(bytes).toString('hex') === GOOD_CAR ? imported : failed('refused', 'the node would not take that CAR'))
    const { page } = pageOf({
      reads: { get: async () => failed('refused', 'the CID is not a base32 CIDv1'), stat: async () => ({ ok: true as const, kind: 'file' as const, size: 1 }) },
      keeps: { pins: async () => ({ ok: true as const, pins: [] }), importCar },
      copies: { make: async () => { throw new Error('a refused text asks no copy') }, unpinned: async () => {} }
    })
    const report = await runConformance(module, async (fn, args) => {
      const answer = page.IPFS_0_2[fn]
      if (answer === undefined) throw coded('unavailable')('no provider can answer this call now')
      return await answer(context(), ...args)
    }, { includeLive: true })
    expect(report.failed).toEqual([])
    expect(report).toMatchObject({ ran: 24, passed: 24, skipped: 2 })
    expect(importCar).toHaveBeenCalledTimes(2)
  })

  it('passes the behaviour vectors of IPFS_0_1 when the call carries no space, as the install tests the node: the browser makes those calls, and they carry none', async () => {
    const module = OFFICIAL_MODULES.find((found) => found.code === 'IPFS_0_1')
    if (module === undefined) throw new Error('IPFS_0_1 is not an official module')
    const pins = vi.fn(async () => ({ ok: true as const, pins: [{ cid: GOOD_ROOT }] }))
    const { page } = pageOf({ reads: { get: async () => failed('refused', 'the CID is not a base32 CIDv1') }, keeps: { pins } })
    const report = await runConformance(module, async (fn, args) => {
      const answer = page.IPFS_0_1[fn]
      if (answer === undefined) throw coded('unavailable')('no provider can answer this call now')
      return await answer(context(null), ...args)
    })
    expect(report.failed).toEqual([])
    expect(report).toMatchObject({ ran: 2, passed: 2, skipped: 1 })
    expect(pins).not.toHaveBeenCalled()
  })
})
