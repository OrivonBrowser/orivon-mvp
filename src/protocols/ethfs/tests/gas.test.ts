import { encodeFunctionData, hexToBytes } from 'viem'
import { describe, expect, it } from 'vitest'
import { FILE_STORE_ABI } from '../file-store.js'
import { calldataGas, estimateChunkGas, estimateFileGas } from '../gas.js'
import { initcodeOf } from '../pointer.js'
import { POINTER_SALT } from '../file-store.js'
import { mainnetFile } from './vectors.test-helpers.js'

// eth_estimateGas on Ethereum mainnet, which searches to within about 2 percent of the least gas that works (vectors/README.md).
const CHUNK_ESTIMATES: readonly [number, number][] = [[1, 54_670], [100, 76_199], [1000, 273_581], [10_000, 2_257_443], [24_575, 5_466_170]]
const FILE_ESTIMATES: readonly [number, number][] = [[1, 143_612], [2, 167_067], [5, 234_002], [20, 568_781], [50, 1_239_140], [100, 2_378_592], [250, 5_782_421]]

function near (model: number, observed: number): void {
  expect(model / observed).toBeGreaterThan(0.97)
  expect(model / observed).toBeLessThan(1.03)
}

describe('calldataGas', () => {
  it('is 4 for a zero byte and 16 for any other', () => {
    expect(calldataGas(new Uint8Array([0, 0, 1, 255]))).toBe(4 + 4 + 16 + 16)
  })
})

describe('the gas models', () => {
  for (const [length, observed] of CHUNK_ESTIMATES) {
    it(`sizes a chunk of ${String(length)} bytes within 3 percent of the node's estimate`, () => {
      const data = new Uint8Array([...hexToBytes(POINTER_SALT), ...initcodeOf(new Uint8Array(length).fill(0xab))])
      near(estimateChunkGas(data), observed)
    })
  }

  const pointer = mainnetFile('duraris-zero.js.gz').pointer as `0x${string}`
  for (const [slices, observed] of FILE_ESTIMATES) {
    it(`sizes a file of ${String(slices)} slices within 3 percent of the node's estimate`, () => {
      const data = hexToBytes(encodeFunctionData({
        abi: FILE_STORE_ABI,
        functionName: 'createFileFromPointers',
        args: ['calib-abcdefghijk.txt', Array.from({ length: slices }, () => pointer), '0x']
      }))
      near(estimateFileGas(data, slices, 1), observed)
    })
  }

  it('charges 8 gas a byte of filename and metadata beyond the calibration', () => {
    const data = new Uint8Array(500).fill(1)
    const base = estimateFileGas(data, 3, 1)
    expect(estimateFileGas(data, 3, 1, { filenameBytes: 21, metadataBytes: 0 })).toBe(base)
    expect(estimateFileGas(data, 3, 1, { filenameBytes: 1024, metadataBytes: 4096 })).toBe(base + 8 * (32 * 32 + 32 * 128 - 32))
  })

  it('charges a cold account for each distinct pointer', () => {
    const data = new Uint8Array(500).fill(1)
    expect(estimateFileGas(data, 10, 10) - estimateFileGas(data, 10, 1)).toBe(9 * 2_600)
  })
})
