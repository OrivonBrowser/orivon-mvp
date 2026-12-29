// A site opened by its IPNS key before opens again when nobody can be asked, by the signed record this device saw last and only while that record itself still holds.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { base36 } from 'multiformats/bases/base36'
import { CID as Cid } from 'multiformats/cid'
import { generateKeyPair } from '@libp2p/crypto/keys'
import { createIPNSRecord, marshalIPNSRecord } from 'ipns'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import { buildDag, fakeGateways } from '../../library/tests/dag.test-helpers.js'
import { NODE_ROW } from '../declaration.js'
import { storedRecords } from '../kept-records.js'
import { createIpfsRow } from '../row.js'
import { storedSequences } from '../sequences.js'

const NODE = 'http://localhost:24451'
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const first = await buildDag({ 'index.html': '<h1>first</h1>' })
const second = await buildDag({ 'index.html': '<h1>second</h1>' })
const blocks = new Map([...first.blocks, ...second.blocks])
const key = await generateKeyPair('Ed25519')
const NAME = Cid.createV1(0x72, key.publicKey.toMultihash()).toString(base36)
const signed = async (by: typeof key, dag: typeof first, sequence: bigint): Promise<Uint8Array> => marshalIPNSRecord(await createIPNSRecord(by, `/ipfs/${dag.root.toString()}`, sequence, HOUR))
const FIRST = await signed(key, first, 1n)
const SECOND = await signed(key, second, 2n)

const identityOf = (dag: typeof first): string => `cid:${dag.root.toV1().toString()}`

function memoryStorage (): Pick<Storage, 'getItem' | 'setItem'> & { readonly held: Map<string, string> } {
  const held = new Map<string, string>()
  return { held, getItem: (name) => held.get(name) ?? null, setItem: (name, value) => { held.set(name, value) } }
}

type RecordAnswer = Uint8Array | 'none' | 'silent' | 'down'

/** One run of the reader over `storage`: its node holds every block of both versions, and answers a lookup of the record as `answer` says. */
function run (storage: Pick<Storage, 'getItem' | 'setItem'>, answer: RecordAnswer, options: { readonly offline?: boolean, readonly now?: () => number, readonly recordTimeoutMs?: number, readonly retries?: number } = {}) {
  const gw = fakeGateways(blocks)
  let lookups = 0
  const fetch: typeof gw.fetch = async (url, init) => {
    if (!url.includes('format=ipns-record')) return await gw.fetch(url, init)
    lookups++
    if (answer === 'down') throw new TypeError('Failed to fetch')
    if (answer === 'silent') return await new Promise((_resolve, reject) => { init.signal?.addEventListener('abort', () => { reject(init.signal?.reason as Error) }, { once: true }) })
    return answer === 'none' ? new Response(null, { status: 404 }) : new Response(new Uint8Array(answer))
  }
  const row = createIpfsRow({
    fetch,
    node: NODE,
    gateways: ['https://gw.example'],
    sequences: storedSequences(storage),
    keptRecords: { keeper: storedRecords(storage), offline: () => options.offline === true },
    ...(options.now !== undefined && { now: options.now }),
    limits: { blockRetry: { waitMs: 60_000, maxRetries: options.retries ?? 2, startByMs: 90_000 }, blockTimeoutMs: 1_000, recordTimeoutMs: options.recordTimeoutMs ?? 1_000 }
  })
  const lines: string[] = []
  const context = { depth: 1, deadlineAt: Infinity, signal: new AbortController().signal, use: (async () => { throw new Error('no use') }) as never, progress: (line: string) => { lines.push(line) }, row: { id: 'r1', own: NODE_ROW } } as unknown as IntegrationCallContext
  return { row, lines, lookups: () => lookups, mount: async () => await row.mount(context, 'ipns', NAME, 'space-a') as { mountId: string | null, identity: string | null, problem: string | null, detail: string | null } }
}

/** A storage in which the first version was opened with the network on. */
async function openedOnce (answer: Uint8Array = FIRST): Promise<ReturnType<typeof memoryStorage>> {
  const storage = memoryStorage()
  expect(await run(storage, answer).mount()).toMatchObject({ problem: null })
  return storage
}

afterEach(() => { vi.restoreAllMocks() })

describe('an IPNS name nobody answers for', () => {
  it.each<[string, RecordAnswer, boolean]>([
    ['the node has no record', 'none', false],
    ['the node has no record and the computer is offline', 'none', true],
    ['the node never answers and the computer is offline', 'silent', true],
    ['the node never answers', 'silent', false]
  ])('opens the version last seen when %s, and says so', async (_name, answer, offline) => {
    const storage = await openedOnce()
    const again = run(storage, answer, { offline })
    expect(await again.mount()).toMatchObject({ problem: null, identity: identityOf(first) })
    expect(again.lines).toContain('Nobody answered with a newer record: opening the version last seen here')
    expect(again.lookups()).toBe(1)
  })

  it('opens the newer version when it can be asked for, even while the computer says it is offline: the node on it may hold the record', async () => {
    const storage = await openedOnce()
    for (const offline of [true, false]) expect(await run(storage, SECOND, { offline }).mount()).toMatchObject({ identity: identityOf(second) })
    // And that is the version kept from then on.
    expect(await run(storage, 'none').mount()).toMatchObject({ identity: identityOf(second) })
  })

  it('opens the version last seen when all that is offered is older than it', async () => {
    const storage = await openedOnce(SECOND)
    expect(await run(storage, FIRST).mount()).toMatchObject({ problem: null, identity: identityOf(second) })
  })

  it.each([true, false])('opens nothing by a record that has ended, and says when it ended (offline: %s)', async (offline) => {
    const storage = await openedOnce()
    const again = run(storage, 'none', { offline, now: () => Date.now() + DAY })
    const answer = await again.mount()
    expect(answer).toMatchObject({ mountId: null, problem: 'unavailable' })
    expect(answer.detail).toMatch(/the last record of this address ended on \d{4}-\d\d-\d\d/i)
    expect(answer.detail?.includes('This computer is offline')).toBe(offline)
    expect(again.lookups()).toBe(1)
  })

  it('says at once that the computer is offline for a name nothing is kept of, and does not wait to ask again', async () => {
    const never = run(memoryStorage(), 'none', { offline: true })
    const answer = await never.mount()
    expect(answer).toMatchObject({ mountId: null, problem: 'unavailable' })
    expect(answer.detail).toContain('This computer is offline, and no record of this address is kept on it.')
    expect(never.lookups()).toBe(1)
  })

  it('takes no kept record that does not check: another key\'s, bytes that are no record, or one older than a sequence seen', async () => {
    const other = await generateKeyPair('Ed25519')
    const forged = await signed(other, second, 9n)
    for (const bytes of [forged, new Uint8Array([1, 2, 3])]) {
      const storage = await openedOnce()
      storedRecords(storage).keep({ key: NAME, bytes })
      expect(await run(storage, 'none', { offline: true }).mount()).toMatchObject({ mountId: null, problem: 'unavailable' })
    }
    const storage = await openedOnce(SECOND)
    storedRecords(storage).keep({ key: NAME, bytes: FIRST })
    expect(await run(storage, 'none', { offline: true }).mount()).toMatchObject({ mountId: null, problem: 'unavailable' })
  })

  it('does not open the kept version when a source forged a record: the person is told', async () => {
    const storage = await openedOnce()
    const forged = Uint8Array.from(SECOND)
    const text = Buffer.from(forged).indexOf('/ipfs/')
    forged[text + 10] = (forged[text + 10] as number) ^ 1
    expect(await run(storage, forged).mount()).toMatchObject({ mountId: null, problem: 'unverifiable' })
  })

  it('forgets the records with the names a Clear drops', async () => {
    const storage = await openedOnce()
    const cleared = run(storage, 'none', { offline: true })
    await cleared.row.forget([], true)
    expect(await cleared.mount()).toMatchObject({ mountId: null, problem: 'unavailable' })
    expect([...storage.held.values()].join()).not.toContain(NAME)
  })
})

describe('the records a page keeps', () => {
  it('keeps the last 256 looked up, and reads nothing from storage that is not a list of them', () => {
    const storage = memoryStorage()
    const records = storedRecords(storage)
    for (let at = 0; at < 257; at++) records.keep({ key: `k${String(at)}`, bytes: FIRST })
    const again = storedRecords(storage)
    expect(again.kept('k0')).toBeUndefined()
    expect(again.kept('k1')).toEqual(FIRST)
    expect(again.kept('k256')).toEqual(FIRST)
    for (const text of ['not json', '[]', '{"k":7}', '{"k":"%"}', 'null']) expect(storedRecords({ getItem: () => text, setItem: () => {} }).kept('k'), text).toBeUndefined()
  })

  it('keeps a record for the run when storage refuses it, and fails a Clear storage refuses', () => {
    const records = storedRecords({ getItem: () => null, setItem: () => { throw new Error('full') } })
    records.keep({ key: 'k', bytes: FIRST })
    expect(records.kept('k')).toEqual(FIRST)
    expect(() => { records.clear() }).toThrow('could not be dropped')
    expect(records.kept('k')).toBeUndefined()
  })
})
