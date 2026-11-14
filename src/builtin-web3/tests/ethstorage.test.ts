import { afterEach, describe, expect, it, vi } from 'vitest'
import { pieceHash } from '../../protocols/web3/ethstorage/commit.js'
import { ETHSTORAGE_HOST } from '../../protocols/web3/ethstorage/pieces.js'
import { STORE, bytesOf, quickCommit, readChunkAnswer, rpcResult, stored } from '../../protocols/web3/ethstorage/tests/ethstorage-fixtures.js'
import { flatDirectory } from '../../protocols/web3/ethstorage/tests/flat-directory.js'
import { netServerRow } from '../../standards/risk-table.js'
import { WEB3_DECLARATION, WEB3_ETHSTORAGE_WORKER_PATH } from '../declaration.js'
import { ethstorageOf } from '../ethstorage.js'
import { createWeb3Row } from '../row.js'
import { contextOver, fakeEthereum } from './fake-ethereum.js'

/** A page's `Worker`, answering the hash of each piece under the quick committer; it records the scripts it was started from. */
class FakeWorker {
  static started: string[] = []
  onmessage: ((event: { data: unknown }) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  onmessageerror: ((event: unknown) => void) | null = null
  constructor (script: string) { FakeWorker.started.push(script) }
  postMessage (message: { id: number, piece: Uint8Array }): void {
    queueMicrotask(() => { this.onmessage?.({ data: { id: message.id, hash: pieceHash(message.piece, quickCommit) } }) })
  }

  terminate (): void {}
}

/** The surface of a host whose network holds exactly `servers`. */
const heldServers = (...servers: string[]): Parameters<typeof ethstorageOf>[0] => ({ net: { servers } as unknown as NonNullable<Parameters<typeof ethstorageOf>[0]['net']> })

const piece = bytesOf(900, 4)
const directory = stored([piece])

afterEach(() => {
  vi.unstubAllGlobals()
  FakeWorker.started = []
})

function stubPage (asked: string[]): void {
  FakeWorker.started = []
  vi.stubGlobal('Worker', FakeWorker)
  vi.stubGlobal('fetch', (url: string) => { asked.push(url); return Promise.resolve(new Response(rpcResult(readChunkAnswer(piece)))) })
}

describe('EthStorage in the hidden page', () => {
  it('follows the servers its host holds: on when EthStorage\'s server is among them, off for a network that holds only another server or none', () => {
    expect((WEB3_DECLARATION.net ?? []).map((need) => need.server)).toContain(ETHSTORAGE_HOST)
    expect(ethstorageOf(heldServers(ETHSTORAGE_HOST)).enabled()).toBe(true)
    expect(ethstorageOf(heldServers('index.example:443', ETHSTORAGE_HOST)).enabled()).toBe(true)
    expect(ethstorageOf(heldServers('index.example:443')).enabled()).toBe(false)
    expect(ethstorageOf({ net: {} as never }).enabled()).toBe(false)
    expect(ethstorageOf({}).enabled()).toBe(false)
  })

  it('is off when the integration holds no network, and asks nothing of any server', async () => {
    const asked: string[] = []
    stubPage(asked)
    const one = ethstorageOf({})
    expect(one.enabled()).toBe(false)
    one.close()
    expect(asked).toEqual([])
    expect(FakeWorker.started).toEqual([])
  })

  it('is on when the integration holds EthStorage\'s server, asks it the pieces, and starts its worker from the bundle\'s own file', async () => {
    const asked: string[] = []
    stubPage(asked)
    const one = ethstorageOf(heldServers(ETHSTORAGE_HOST))
    expect(one.enabled()).toBe(true)
    const held = pieceHash(piece, quickCommit).subarray(0, 24)
    expect(await one.piece({ address: STORE, name: new TextEncoder().encode('index.html'), chunk: 0, held }, new AbortController().signal)).toEqual(piece)
    expect(asked).toEqual(['https://rpc.mainnet.ethstorage.io:9545/'])
    expect(FakeWorker.started).toEqual([WEB3_ETHSTORAGE_WORKER_PATH])
    one.close()
  })
})

describe('a web3:// page whose file is kept in EthStorage', () => {
  async function opened (ethstorage?: ReturnType<typeof ethstorageOf>) {
    const ethereum = fakeEthereum({ contracts: { [STORE]: flatDirectory({ files: { 'index.html': directory.file } }) } })
    const row = createWeb3Row({ newMountId: () => 'm1', ...(ethstorage === undefined ? {} : { ethstorage }) })
    const context = contextOver(ethereum)
    const mounted = await row.mount(context, 'web3', STORE, 'p') as { mountId: string }
    const read = async (): Promise<{ status: number, headers: { name: string, value: string }[], bytes: Uint8Array }> =>
      await row.read(context, mounted.mountId, '/index.html', '', 0, 4096) as { status: number, headers: { name: string, value: string }[], bytes: Uint8Array }
    return { read }
  }

  it('answers a page that says EthStorage files are off, with no request to any server, when the integration holds no network', async () => {
    const asked: string[] = []
    stubPage(asked)
    const one = ethstorageOf({})
    const answer = await (await opened(one)).read()
    expect(answer.status).toBe(501)
    expect(answer.headers).toEqual([{ name: 'content-type', value: 'text/plain; charset=utf-8' }])
    const words = new TextDecoder().decode(answer.bytes)
    expect(words).toContain('EthStorage files are turned off')
    expect(words).toContain(`"${netServerRow(ETHSTORAGE_HOST).words}"`)
    expect(words).toContain('Settings')
    expect(asked).toEqual([])
    one.close()
  })

  it('answers the same page when the row was given no EthStorage at all', async () => {
    expect((await (await opened()).read()).status).toBe(501)
  })

  it('is served, each piece checked, when the integration holds EthStorage\'s server', async () => {
    const asked: string[] = []
    stubPage(asked)
    const one = ethstorageOf(heldServers(ETHSTORAGE_HOST))
    const answer = await (await opened(one)).read()
    expect(answer.status).toBe(200)
    expect(answer.bytes).toEqual(piece)
    expect(asked).toHaveLength(1)
    one.close()
  })
})
