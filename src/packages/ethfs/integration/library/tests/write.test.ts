import { decodeFunctionData, bytesToHex } from 'viem'
import { describe, expect, it } from 'vitest'
import { decodeStored, encodeUpload, uploaderEncoding } from '../encoding.js'
import { FILE_STORE_ABI, FILE_STORE_ADDRESS, SINGLETON_FACTORY } from '../file-store.js'
import { contentOfCode, decodeFile } from '../file.js'
import { pointerOf } from '../pointer.js'
import { readEthfsFile } from '../read.js'
import { EthfsRefused } from '../refused.js'
import { checkArgs } from '../../../../../standards/call-shape.js'
import type { StandardModule } from '../../../../../standards/module-format.js'
import ethModule from '../../../../../standards/official/eth-0-1.json'
import { planWrite, signable, type WritePlan, type WriteRequest } from '../write.js'
import { FakeChain } from './chain.test-helpers.js'
import { MAINNET_FILES } from './vectors.test-helpers.js'

const CHUNK = 0x6000 - 1

const text = (length: number, seed = 1): Uint8Array => new Uint8Array(length).map((_, i) => ((i * 31 + seed * 17 + (i >> 8)) % 250) + 1)

function request (content: Uint8Array, extra: Partial<WriteRequest> = {}): WriteRequest {
  return { chainId: 1, filename: 'folder/page.txt', content, ...extra }
}

async function refusal (promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise
  } catch (error) {
    return error instanceof EthfsRefused ? error.reason : `other: ${String(error)}`
  }
  return undefined
}

function run (chain: FakeChain, plan: WritePlan): void {
  for (const tx of plan.transactions) chain.execute(tx)
}

describe('a small file', () => {
  it('is one chunk through the factory, then a file call to the store', async () => {
    const chain = new FakeChain()
    const content = text(100)
    const plan = await planWrite(chain.reader(), request(content))
    expect(plan.transactions.map(tx => tx.step)).toEqual(['chunk', 'file'])
    const [chunk, file] = plan.transactions
    expect(chunk?.to).toBe(SINGLETON_FACTORY)
    expect(chunk?.data.length).toBe(32 + 11 + 100)
    expect(chunk?.pointer).toBe(pointerOf(content))
    expect(file?.to).toBe(FILE_STORE_ADDRESS)
    expect(file?.pointer).toBe(plan.filePointer)
    for (const tx of plan.transactions) {
      expect(tx.value).toBe('0x0')
      expect(tx.chainId).toBe(1)
      expect(tx.gas).toBeGreaterThan(tx.estimatedGas)
      expect(tx.estimatedGas).toBeGreaterThan(21_000)
    }
    expect(plan.estimatedGas).toBe(chunk!.estimatedGas + file!.estimatedGas)
  })

  it('calls createFileFromPointers with the filename and the chunk pointers, and the metadata only when there is some', async () => {
    const chain = new FakeChain()
    const content = text(100)
    const without = await planWrite(chain.reader(), request(content))
    const call = decodeFunctionData({ abi: FILE_STORE_ABI, data: bytesToHex(without.transactions[1]!.data) })
    expect(call.functionName).toBe('createFileFromPointers')
    expect(call.args).toEqual(['folder/page.txt', [expect.stringMatching(new RegExp(pointerOf(content).slice(2), 'i'))]])

    const metadata = new TextEncoder().encode('{"type":"text/plain"}')
    const withMetadata = await planWrite(chain.reader(), request(content, { metadata }))
    const longer = decodeFunctionData({ abi: FILE_STORE_ABI, data: bytesToHex(withMetadata.transactions[1]!.data) })
    expect(longer.args).toEqual(['folder/page.txt', [expect.stringMatching(new RegExp(pointerOf(content).slice(2), 'i'))], bytesToHex(metadata)])
    expect((await planWrite(chain.reader(), request(content, { metadata: new Uint8Array() }))).transactions[1]!.data).toEqual(without.transactions[1]!.data)
  })

  it('stores a file that reads back, at the pointer the plan named before anything was sent', async () => {
    const chain = new FakeChain()
    const upload = encodeUpload(new TextEncoder().encode('<h1>hi</h1>'), 'index.html', { type: 'text/html', gzip: true })
    const plan = await planWrite(chain.reader(), request(upload.content, { filename: upload.filename, metadata: upload.metadata }))
    run(chain, plan)
    const read = await readEthfsFile(chain.reader(), { filename: upload.filename })
    expect(read.filePointer).toBe(plan.filePointer)
    expect(new TextDecoder().decode(decodeStored(read.bytes, uploaderEncoding(upload.filename)))).toBe('<h1>hi</h1>')
    expect(read.verified).toBe(true)
  })
})

describe('a file of several chunks', () => {
  it('splits at 24,575 bytes, keeps every transaction under 64 KiB, and reads back', async () => {
    const chain = new FakeChain()
    const content = text(CHUNK * 2 + 700)
    const plan = await planWrite(chain.reader(), request(content))
    expect(plan.chunks).toBe(3)
    expect(plan.transactions.map(tx => tx.step)).toEqual(['chunk', 'chunk', 'chunk', 'file'])
    expect(plan.transactions[0]!.data.length).toBe(32 + 11 + CHUNK)
    expect(plan.transactions[2]!.data.length).toBe(32 + 11 + 700)
    for (const tx of plan.transactions) expect(tx.data.length).toBeLessThanOrEqual(64 * 1024)
    run(chain, plan)
    const read = await readEthfsFile(chain.reader(), { filename: 'folder/page.txt' })
    expect(read.bytes).toEqual(content)
    expect(read.filePointer).toBe(plan.filePointer)
  })

  it('plans the largest file a File can list, and refuses one chunk more', async () => {
    const chain = new FakeChain()
    const largest = text(CHUNK * 254)
    const plan = await planWrite(chain.reader(), request(largest))
    expect(plan.chunks).toBe(254)
    const file = plan.transactions.at(-1)!
    expect(file.data.length).toBeLessThan(64 * 1024)
    run(chain, plan)
    const read = await readEthfsFile(chain.reader(), { filename: 'folder/page.txt' })
    expect(read.bytes.length).toBe(largest.length)
    expect(await refusal(planWrite(chain.reader(), request(text(CHUNK * 254 + 1), { filename: 'other' })))).toBe('too-large')
  })

  it('is refused when it is over the size limit, or a transaction would be over the data limit', async () => {
    const chain = new FakeChain()
    expect(await refusal(planWrite(chain.reader(), request(text(2000), { limits: { maxFileBytes: 1999 } })))).toBe('too-large')
    expect(await refusal(planWrite(chain.reader(), request(text(2000), { limits: { maxTransactionDataBytes: 1000 } })))).toBe('too-large')
    expect(await refusal(planWrite(chain.reader(), request(text(10), { metadata: new Uint8Array(5000) })))).toBe('too-large')
  })
})

describe('content addressing', () => {
  it('skips a chunk whose pointer already has its code, and says so', async () => {
    const chain = new FakeChain()
    const content = text(CHUNK + 300)
    chain.addContent(content.subarray(0, CHUNK))
    const plan = await planWrite(chain.reader(), request(content))
    expect(plan.transactions.map(tx => tx.step)).toEqual(['chunk', 'file'])
    expect(plan.transactions[0]!.pointer).toBe(pointerOf(content.subarray(CHUNK)))
    expect(plan.existingChunks).toEqual([pointerOf(content.subarray(0, CHUNK))])
    run(chain, plan)
    expect((await readEthfsFile(chain.reader(), { filename: 'folder/page.txt' })).bytes).toEqual(content)
  })

  it('writes a chunk repeated inside the file once, and lists it each time in the File', async () => {
    const chain = new FakeChain()
    const block = text(CHUNK, 5)
    const content = new Uint8Array([...block, ...block, ...block])
    const plan = await planWrite(chain.reader(), request(content))
    expect(plan.chunks).toBe(3)
    expect(plan.transactions.map(tx => tx.step)).toEqual(['chunk', 'file'])
    const call = decodeFunctionData({ abi: FILE_STORE_ABI, data: bytesToHex(plan.transactions[1]!.data) })
    expect((call.args as [string, string[]])[1]).toHaveLength(3)
    run(chain, plan)
    expect((await readEthfsFile(chain.reader(), { filename: 'folder/page.txt' })).bytes).toEqual(content)
  })

  it('has nothing to send when the filename already holds this very file', async () => {
    const chain = new FakeChain()
    const content = text(CHUNK + 5)
    run(chain, await planWrite(chain.reader(), request(content)))
    const again = await planWrite(chain.reader(), request(content))
    expect(again.alreadyPublished).toBe(true)
    expect(again.transactions).toEqual([])
    expect(again.estimatedGas).toBe(0)
  })

  it('refuses a filename that holds another file', async () => {
    const chain = new FakeChain()
    run(chain, await planWrite(chain.reader(), request(text(50))))
    expect(await refusal(planWrite(chain.reader(), request(text(51))))).toBe('taken')
  })

  it('refuses an address that has other code than the chunk it is the pointer of', async () => {
    const chain = new FakeChain()
    const content = text(80)
    chain.codes.set(pointerOf(content), new Uint8Array([0, 1, 2, 3]))
    expect(await refusal(planWrite(chain.reader(), request(content)))).toBe('mismatch')
  })

  it('needs the chunks before the file: the store reverts a file whose pointers have no code', async () => {
    const chain = new FakeChain()
    const plan = await planWrite(chain.reader(), request(text(80)))
    expect(() => chain.execute(plan.transactions[1]!)).toThrow('InvalidPointer')
  })
})

describe('what is refused before anything is read', () => {
  it('a chain with no FileStore, unless a store is named', async () => {
    const chain = new FakeChain()
    expect(await refusal(planWrite(chain.reader(), request(text(5), { chainId: 56 })))).toBe('unsupported-chain')
    expect(await refusal(planWrite(chain.reader(), request(text(5), { chainId: 56, fileStore: FILE_STORE_ADDRESS })))).toBeUndefined()
  })

  it('an empty file, a bad filename, an aborted request', async () => {
    const chain = new FakeChain()
    expect(await refusal(planWrite(chain.reader(), request(new Uint8Array())))).toBe('empty')
    expect(await refusal(planWrite(chain.reader(), request(text(5), { filename: '' })))).toBe('bad-name')
    const controller = new AbortController()
    controller.abort()
    expect(await refusal(planWrite(chain.reader(), request(text(5), { signal: controller.signal })))).toMatch(/Abort/)
    expect(chain.requests).toEqual([])
  })
})

describe('the plan for content that is already on Ethereum', () => {
  for (const file of MAINNET_FILES) {
    it(`names the pointers ${file.filename} has on mainnet, chunk by chunk and for the File`, async () => {
      const slices = decodeFile(contentOfCode(file.fileCode, 'the File')).slices
      const content = new Uint8Array(slices.flatMap(slice => [...(file.sliceCodes.get(slice.pointer) as Uint8Array).subarray(1)]))
      const plan = await planWrite(new FakeChain().reader(), request(content, { filename: `probe/${file.filename}` }))
      expect(plan.filePointer).toBe(file.pointer)
      expect(plan.transactions.filter(tx => tx.step === 'chunk').map(tx => tx.pointer)).toEqual([...new Set(slices.map(slice => slice.pointer))])
    })
  }
})

describe('what is handed to the signer', () => {
  const signTransaction = (ethModule as unknown as StandardModule).functions.signTransaction as NonNullable<StandardModule['functions']['signTransaction']>

  it('is accepted by ETH_0_1.signTransaction for a chunk step and a file step', async () => {
    const plan = await planWrite(new FakeChain().reader(), request(text(100)))
    expect(plan.transactions.map(tx => tx.step)).toEqual(['chunk', 'file'])
    for (const tx of plan.transactions) expect(checkArgs(signTransaction, [signable(tx)])).toMatchObject({ ok: true })
  })

  it('is refused for the whole plan entry, which carries fields the standard does not know', async () => {
    const plan = await planWrite(new FakeChain().reader(), request(text(100)))
    expect(checkArgs(signTransaction, [plan.transactions[0]])).toMatchObject({ ok: false })
  })
})
