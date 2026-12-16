import { hexToBytes } from '@noble/hashes/utils.js'
import { serializeTransaction } from 'viem'
import type { TransactionSerializable } from 'viem'
import { describe, expect, it } from 'vitest'
import { encodeUpload } from '../../../packages/ethfs/integration/library/encoding.js'
import { planFolder } from '../../../packages/ethfs/integration/library/folder.js'
import { planWrite } from '../../../packages/ethfs/integration/library/write.js'
import type { PlannedTransaction } from '../../../packages/ethfs/integration/library/write.js'
import { FakeChain } from '../../../packages/ethfs/integration/library/tests/chain.test-helpers.js'
import { ethPayload } from '../../sign-payloads/eth.js'
import { chunkPointerOf, parseChunkCreation, parseCreateFile, readEthfsCall, ETHFS_FACTORY, ETHFS_FILE_STORE } from '../decoders/ethfs.js'
import { readEthPayload } from '../eth-decoder.js'
import { readEthPlan } from '../plan-reading.js'

const FROM = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const MAX_FEE = 30_000_000_000n

function payload (tx: Pick<PlannedTransaction, 'to' | 'data' | 'gas'>, nonce: number, extra: Partial<TransactionSerializable> = {}): Uint8Array {
  const body = { type: 'eip1559', chainId: 1, nonce, to: tx.to as `0x${string}`, data: `0x${Buffer.from(tx.data).toString('hex')}`, gas: BigInt(tx.gas), maxFeePerGas: MAX_FEE, maxPriorityFeePerGas: 1_000_000_000n, value: 0n, ...extra } as TransactionSerializable
  return ethPayload('eth-transaction', hexToBytes(serializeTransaction(body).slice(2)))
}

async function planOf (filename: string, text: string): Promise<PlannedTransaction[]> {
  const upload = encodeUpload(new TextEncoder().encode(text), filename, { type: 'text/plain' })
  return [...(await planWrite(new FakeChain().reader(), { chainId: 1, filename, content: upload.content, metadata: upload.metadata })).transactions]
}

describe('the EthFS calls of the decoder', () => {
  it('reads the chunk and the file transactions the library plans, and names the file and the chunk count', async () => {
    const [chunk, file] = await planOf('site/a.txt', 'hello')
    const chunkReading = readEthPayload(payload(chunk!, 3))
    const fileReading = readEthPayload(payload(file!, 4))
    expect(chunkReading?.kind).toBe('contract-call')
    expect(chunkReading?.headline).toMatch(/^Store a chunk of \d+ bytes for an EthFS file/)
    expect(chunkReading?.contract).toBe(ETHFS_FACTORY)
    expect(fileReading?.headline).toBe('Create the EthFS file "site/a.txt" from 1 chunk')
    expect(fileReading?.contract).toBe(ETHFS_FILE_STORE)
    expect(fileReading?.rows).toContainEqual({ label: 'File', value: '"site/a.txt"' })
  })

  it('reads the file call with and without the metadata, and counts the chunks', async () => {
    const plain = await planWrite(new FakeChain().reader(), { chainId: 1, filename: 'x', content: new Uint8Array(30_000).fill(7) })
    const withMetadata = await planWrite(new FakeChain().reader(), { chainId: 1, filename: 'x', content: new Uint8Array(30_000).fill(7), metadata: new TextEncoder().encode('{"a":1}') })
    expect(parseCreateFile(plain.transactions.at(-1)!.data)).toEqual({ filename: 'x', chunks: 2, metadataBytes: null })
    expect(parseCreateFile(withMetadata.transactions.at(-1)!.data)).toEqual({ filename: 'x', chunks: 2, metadataBytes: 7 })
    expect(parseChunkCreation(plain.transactions[0]!.data)).toBe(24_575)
  })

  it('reads nothing that is not the exact call: another contract, chain, value, selector, offset or trailing byte', async () => {
    const [chunk, file] = await planOf('a', 'hello')
    const fileData = file!.data
    expect(readEthfsCall(ETHFS_FILE_STORE, 1n, fileData, 0n)).not.toBeNull()
    expect(readEthfsCall(ETHFS_FILE_STORE, 560048n, fileData, 0n)).toBeNull()
    expect(readEthfsCall(ETHFS_FILE_STORE, 1n, fileData, 1n)).toBeNull()
    expect(readEthfsCall('0x1111111111111111111111111111111111111111', 1n, fileData, 0n)).toBeNull()
    expect(readEthfsCall(ETHFS_FILE_STORE, 1n, chunk!.data, 0n)).toBeNull()
    expect(readEthfsCall(ETHFS_FACTORY, 1n, fileData, 0n)).toBeNull()
    expect(readEthfsCall(ETHFS_FILE_STORE, 1n, Uint8Array.from([...fileData, 0]), 0n)).toBeNull()
    const moved = Uint8Array.from(fileData)
    moved[4 + 31] = 0x80
    expect(readEthfsCall(ETHFS_FILE_STORE, 1n, moved, 0n)).toBeNull()
    const other = Uint8Array.from(fileData)
    other[0] = (other[0] ?? 0) ^ 1
    expect(readEthfsCall(ETHFS_FILE_STORE, 1n, other, 0n)).toBeNull()
    const salted = Uint8Array.from(chunk!.data)
    salted[0] = (salted[0] ?? 0) ^ 1
    expect(parseChunkCreation(salted)).toBeNull()
    expect(parseChunkCreation(chunk!.data.subarray(0, chunk!.data.length - 1))).toBeNull()
  })

  it('shows a filename that carries control characters as visible text', async () => {
    const [, file] = await planOf('a‮b', 'hello')
    const reading = readEthfsCall(ETHFS_FILE_STORE, 1n, file!.data, 0n)
    expect(reading?.headline).not.toMatch(/[‮]/)
  })
})

describe('the facts of a series', () => {
  async function series (): Promise<{ payloads: Uint8Array[], planned: PlannedTransaction[] }> {
    const files = [
      { path: 'index.html', ...encodeUpload(new TextEncoder().encode('<h1>hi</h1>'), 'index.html', { type: 'text/html' }) },
      { path: 'a.txt', ...encodeUpload(new TextEncoder().encode('a'), 'a.txt') }
    ].map((each) => ({ path: each.path, content: each.content, metadata: each.metadata }))
    const plan = await planFolder(new FakeChain().reader(), { chainId: 1, prefix: 'site', files })
    return { planned: [...plan.transactions], payloads: plan.transactions.map((tx, at) => payload(tx, 10 + at)) }
  }

  it('reads one headline, the files, the transactions, the total gas and fee, and the nonces they use', async () => {
    const { payloads, planned } = await series()
    const reading = readEthPlan(payloads, FROM)
    expect(reading?.headline).toBe(`Store 3 files on EthFS with ${String(planned.length)} transactions`)
    expect(reading?.verb).toBe('store 3 files on Ethereum (EthFS)')
    const rows = Object.fromEntries((reading?.rows ?? []).map((row) => [row.label, row.value]))
    expect(rows['Network']).toContain('Ethereum')
    expect(rows['From']).toBe(FROM)
    expect(rows['Files']).toContain('"site/a.txt"')
    expect(rows['Files']).toContain('"site/index.html"')
    expect(rows['Transactions']).toBe(`${String(planned.length)} (${String(planned.length - 3)} data, 3 files)`)
    const gas = planned.reduce((sum, tx) => sum + tx.gas, 0)
    expect(rows['Gas']).toBe(`up to ${gas.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')} in all`)
    expect(rows['Nonces']).toBe(`10 to ${String(10 + planned.length - 1)}`)
    expect(rows['Fee']).toContain('in all')
    expect(rows['Kept']).toContain('cannot be removed')
    expect(reading?.transactions).toBe(planned.length)
    expect(reading?.files).toBe(3)
    expect(reading?.warnings).toEqual([])
  })

  it('says on a rollup that the fee is of the gas alone and that the data fee comes on top, and says no such thing on Ethereum', async () => {
    const { planned } = await series()
    const rowsOn = (chainId: number): Record<string, string> => {
      const reading = readEthPlan(planned.map((tx, at) => payload(tx, 10 + at, { chainId })), FROM)
      return Object.fromEntries((reading?.rows ?? []).map((row) => [row.label, row.value]))
    }
    const ethereum = rowsOn(1)
    expect(ethereum['Fee']).toMatch(/^up to .* ETH in all$/)
    expect(ethereum['Data fee']).toBeUndefined()
    for (const chainId of [10, 8453, 11155420, 84532, 7777777, 999999999, 360, 11011]) {
      const rows = rowsOn(chainId)
      expect(rows['Fee'], String(chainId)).toMatch(/ in all for gas$/)
      expect(rows['Data fee'], String(chainId)).toContain('Extra')
      expect(rows['Data fee'], String(chainId)).toContain('on top of the fee above')
    }
    for (const chainId of [11155111, 17000]) expect(rowsOn(chainId)['Data fee']).toBeUndefined()
  })

  it('shows only the first names of many files', async () => {
    const files = Array.from({ length: 6 }, (_, i) => {
      const upload = encodeUpload(new TextEncoder().encode(`file ${String(i)}`), `f${String(i)}.txt`)
      return { path: `f${String(i)}.txt`, content: upload.content, metadata: upload.metadata }
    })
    const plan = await planFolder(new FakeChain().reader(), { chainId: 1, prefix: 'p', files })
    const reading = readEthPlan(plan.transactions.map((tx, at) => payload(tx, at)), FROM)
    expect(reading?.rows.find((row) => row.label === 'Files')?.value).toMatch(/and \d+ more$/)
  })

  it('refuses a series whose nonces skip, repeat or fall, whose chains differ, or that is empty', async () => {
    const { planned } = await series()
    const at = (nonces: number[]): Uint8Array[] => planned.map((tx, i) => payload(tx, nonces[i] ?? 0))
    const run = Array.from({ length: planned.length }, (_, i) => i + 5)
    expect(readEthPlan(at(run), FROM)).not.toBeNull()
    expect(readEthPlan(at(run.map((nonce, i) => i === 2 ? nonce + 1 : nonce)), FROM)).toBeNull()
    expect(readEthPlan(at(run.map((nonce, i) => i === 2 ? nonce - 1 : nonce)), FROM)).toBeNull()
    expect(readEthPlan(at([...run].reverse()), FROM)).toBeNull()
    expect(readEthPlan(planned.map((tx, i) => payload(tx, run[i]!, i === 1 ? { chainId: 11155111 } : {})), FROM)).toBeNull()
    expect(readEthPlan([], FROM)).toBeNull()
  })

  it('refuses what is not a transaction to a contract', async () => {
    const [chunk] = await planOf('a', 'hello')
    expect(readEthPlan([ethPayload('eth-personal-message', new TextEncoder().encode('hi'))], FROM)).toBeNull()
    expect(readEthPlan([payload(chunk!, 0, { to: null })], FROM)).toBeNull()
    expect(readEthPlan([Uint8Array.from([0xff, 1, 2])], FROM)).toBeNull()
  })

  it('calls a mixed series by what it is: a number of transactions, not EthFS files', async () => {
    const [chunk] = await planOf('a', 'hello')
    const other = { to: '0x1111111111111111111111111111111111111111', data: new Uint8Array([1, 2, 3, 4]), gas: 50_000 }
    const reading = readEthPlan([payload(chunk!, 0), payload(other, 1)], FROM)
    expect(reading?.headline).toBe('Sign 2 transactions in one series')
    expect(reading?.rows.find((row) => row.label === 'Transactions')?.value).toBe('2')
    expect(reading?.rows.find((row) => row.label === 'To')?.value).toContain(', ')
    expect(reading?.rows.some((row) => row.label === 'Kept')).toBe(false)
  })

  it('calls out a fee of a tenth of the coin or more, and a value sent along', async () => {
    const [chunk, file] = await planOf('a', 'hello')
    const dear = readEthPlan([payload(chunk!, 0, { maxFeePerGas: 10n ** 12n }), payload(file!, 1, { maxFeePerGas: 10n ** 12n })], FROM)
    expect(dear?.warnings).toContain('The network fee is very high')
    const paying = readEthPlan([payload(chunk!, 0, { value: 5n * 10n ** 17n })], FROM)
    expect(paying?.rows.find((row) => row.label === 'Amount')?.value).toContain('0.5')
    expect(paying?.headline).toBe('Sign 1 transaction in one series')
  })
})

describe('the data contract a chunk creates', () => {
  it('is the address the library plans for the chunk, and none for a call that is not a chunk', async () => {
    const plan = await planWrite(new FakeChain().reader(), { chainId: 1, filename: 'x', content: Uint8Array.from({ length: 30_000 }, (_unused, at) => (at * 7 + 3) % 251) })
    const chunks = plan.transactions.filter((tx) => tx.step === 'chunk')
    expect(chunks).toHaveLength(2)
    for (const chunk of chunks) expect(chunkPointerOf(chunk.data)).toBe(chunk.pointer.toLowerCase())
    expect(chunkPointerOf(plan.transactions.at(-1)!.data)).toBeNull()
    expect(chunkPointerOf(Uint8Array.from([...chunks[0]!.data, 0]))).toBeNull()
    expect(chunkPointerOf(new Uint8Array(0))).toBeNull()
  })
})

describe('the series that is storage alone', () => {
  const OTHER = { to: '0x1111111111111111111111111111111111111111', data: new Uint8Array([1, 2, 3, 4]), gas: 50_000 }

  it('is one whose every transaction creates a data contract or registers a file, with the address of each data contract in order', async () => {
    const planned = await planOf('site/a.txt', 'hello')
    const reading = readEthPlan(planned.map((tx, at) => payload(tx, at)), FROM)
    expect(reading?.storage).toBe(true)
    expect(reading?.pointers).toEqual([planned[0]!.pointer.toLowerCase(), null])
  })

  it.each([
    ['one other call among them', async () => { const [chunk, file] = await planOf('a', 'hello'); return [payload(chunk!, 0), payload(OTHER, 1), payload(file!, 2)] }],
    ['a value sent along', async () => { const [chunk, file] = await planOf('a', 'hello'); return [payload(chunk!, 0), payload(file!, 1, { value: 1n })] }],
    ['data contracts and no file', async () => { const [chunk] = await planOf('a', 'hello'); return [payload(chunk!, 0)] }],
    ['a chain the contracts are not on', async () => { const [chunk, file] = await planOf('a', 'hello'); return [payload(chunk!, 0, { chainId: 5 }), payload(file!, 1, { chainId: 5 })] }]
  ])('is not one with %s', async (_what, build) => {
    const reading = readEthPlan(await build(), FROM)
    expect(reading?.storage).toBe(false)
  })
})
