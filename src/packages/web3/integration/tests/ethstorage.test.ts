import { afterEach, describe, expect, it, vi } from 'vitest'
import { pieceHash } from '../../client/ethstorage/commit.js'
import { STORE, bytesOf, quickCommit, readChunkAnswer, rpcResult, stored } from '../../client/ethstorage/tests/ethstorage-fixtures.js'
import { flatDirectory } from '../../client/ethstorage/tests/flat-directory.js'
import { WEB3_DECLARATION, WEB3_ETHSTORAGE_WORKER_PATH } from '../declaration.js'
import { ETHSTORAGE_ON, ETHSTORAGE_SETTING, ethstorageOf } from '../ethstorage.js'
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

/** The storage of the integration's origin, holding `value` under the package's setting (nothing when it is undefined). */
const settingHeld = (value: string | undefined): void => {
  vi.stubGlobal('localStorage', { getItem: (key: string) => key === ETHSTORAGE_SETTING ? (value ?? null) : null })
}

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
  it('follows the package\'s own setting: on only when the origin\'s storage says so, off when it holds another value, nothing, or cannot be read', () => {
    expect(WEB3_DECLARATION.capabilities).toBeUndefined()
    settingHeld(ETHSTORAGE_ON)
    expect(ethstorageOf().enabled()).toBe(true)
    settingHeld('off')
    expect(ethstorageOf().enabled()).toBe(false)
    settingHeld(undefined)
    expect(ethstorageOf().enabled()).toBe(false)
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('storage is blocked') } })
    expect(ethstorageOf().enabled()).toBe(false)
  })

  it('is off while the setting is, and asks nothing of any server', async () => {
    const asked: string[] = []
    stubPage(asked)
    settingHeld(undefined)
    const one = ethstorageOf()
    expect(one.enabled()).toBe(false)
    one.close()
    expect(asked).toEqual([])
    expect(FakeWorker.started).toEqual([])
  })

  it('is on while the setting is, asks the server the pieces, and starts its worker from the bundle\'s own file', async () => {
    const asked: string[] = []
    stubPage(asked)
    const one = ethstorageOf(() => true)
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

  it('answers a page that says EthStorage files are off, with no request to any server, while the setting is off', async () => {
    const asked: string[] = []
    stubPage(asked)
    const one = ethstorageOf(() => false)
    const answer = await (await opened(one)).read()
    expect(answer.status).toBe(501)
    expect(answer.headers).toEqual([{ name: 'content-type', value: 'text/plain; charset=utf-8' }])
    const words = new TextDecoder().decode(answer.bytes)
    expect(words).toContain('EthStorage files are turned off')
    expect(asked).toEqual([])
    one.close()
  })

  it('answers the same page when the row was given no EthStorage at all', async () => {
    expect((await (await opened()).read()).status).toBe(501)
  })

  it('is served, each piece checked, while the setting is on', async () => {
    const asked: string[] = []
    stubPage(asked)
    const one = ethstorageOf(() => true)
    const answer = await (await opened(one)).read()
    expect(answer.status).toBe(200)
    expect(answer.bytes).toEqual(piece)
    expect(asked).toHaveLength(1)
    one.close()
  })
})
