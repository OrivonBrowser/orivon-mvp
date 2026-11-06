import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { decodeStored, uploaderEncoding } from '../encoding.js'
import { FILE_STORE_ADDRESS } from '../file-store.js'
import { filenameSlot } from '../lookup.js'
import { readEthfsFile } from '../read.js'
import { EthfsRefused } from '../refused.js'
import { FakeChain } from './chain.test-helpers.js'
import { MAINNET_FILES, mainnetFile } from './vectors.test-helpers.js'

function chainWithMainnet (): FakeChain {
  const chain = new FakeChain()
  for (const file of MAINNET_FILES) {
    chain.codes.set(file.pointer, file.fileCode)
    for (const [pointer, code] of file.sliceCodes) chain.codes.set(pointer, code)
    chain.files.set(file.filename, file.pointer)
  }
  return chain
}

async function reasonOf (promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise
  } catch (error) {
    return error instanceof EthfsRefused ? error.reason : `other: ${String(error)}`
  }
  return undefined
}

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

describe('reading real mainnet files', () => {
  for (const file of MAINNET_FILES) {
    it(`reads ${file.filename} by filename, every chunk verified, to the bytes the contract's readFile returned`, async () => {
      const read = await readEthfsFile(chainWithMainnet().reader(), { filename: file.filename })
      expect(read.filePointer).toBe(file.pointer)
      expect(read.verified).toBe(true)
      expect(read.checks.every(check => check === 'verified')).toBe(true)
      expect(read.bytes.length).toBe(file.readFileLength)
      expect(sha256(read.bytes)).toBe(file.readFileSha256)
    })

    it(`reads ${file.filename} the same by its pointer and through the storage slot`, async () => {
      const chain = chainWithMainnet()
      const byPointer = await readEthfsFile(chain.reader(), { pointer: file.pointer.toUpperCase().replace('0X', '0x') })
      const byStorage = await readEthfsFile(chain.reader(), { filename: file.filename }, { via: 'storage' })
      expect(sha256(byPointer.bytes)).toBe(file.readFileSha256)
      expect(sha256(byStorage.bytes)).toBe(file.readFileSha256)
    })

    it(`computes the slot ${file.filename} sits in on mainnet`, () => {
      expect(filenameSlot(file.filename)).toBe(file.mappingSlot)
      expect(file.storageWord.endsWith(file.pointer.slice(2))).toBe(true)
    })
  }

  it('decodes the stored text of the web uploader: base64, then gunzip for .gz', async () => {
    const chain = chainWithMainnet()
    const svg = mainnetFile('snake.svg')
    const stored = (await readEthfsFile(chain.reader(), { filename: svg.filename })).bytes
    expect(new TextDecoder().decode(decodeStored(stored, uploaderEncoding(svg.filename)))).toMatch(/^<svg/)

    for (const name of ['duraris-zero.js.gz', 'absence-0.0.1.js.gz']) {
      const text = (await readEthfsFile(chain.reader(), { filename: name })).bytes
      const script = new TextDecoder('utf-8', { fatal: true }).decode(decodeStored(text, uploaderEncoding(name)))
      expect(script.length).toBeGreaterThan(text.length)
    }
  })

  it('reads the two chunks of a large file in order', async () => {
    const file = mainnetFile('absence-0.0.1.js.gz')
    expect(file.sliceCodes.size).toBe(2)
    const read = await readEthfsFile(chainWithMainnet().reader(), { filename: file.filename })
    expect(read.file.slices.map(slice => slice.end - slice.start)).toEqual([24575, 17613])
    expect(read.bytes.length).toBe(42188)
  })
})

describe('a node that answers wrongly', () => {
  it('is refused when a chunk has one byte changed', async () => {
    const file = mainnetFile('absence-0.0.1.js.gz')
    const chain = chainWithMainnet()
    const [pointer, code] = [...file.sliceCodes][1] as [string, Uint8Array]
    const tampered = code.slice()
    tampered[100] = (tampered[100] as number) ^ 0xff
    chain.codes.set(pointer, tampered)
    expect(await reasonOf(readEthfsFile(chain.reader(), { filename: file.filename }))).toBe('mismatch')
  })

  it('is refused when the File has one byte changed', async () => {
    const file = mainnetFile('snake.svg')
    const chain = chainWithMainnet()
    const tampered = file.fileCode.slice()
    tampered[tampered.length - 1] = (tampered[tampered.length - 1] as number) ^ 1
    chain.codes.set(file.pointer, tampered)
    expect(await reasonOf(readEthfsFile(chain.reader(), { filename: file.filename }))).toBe('mismatch')
  })

  it('is refused when the pointer answered for a filename holds another File\'s code', async () => {
    const chain = chainWithMainnet()
    const snake = mainnetFile('snake.svg')
    const other = mainnetFile('duraris-zero.js.gz')
    chain.codes.set(snake.pointer, other.fileCode)
    expect(await reasonOf(readEthfsFile(chain.reader(), { filename: snake.filename }))).toBe('mismatch')
  })

  it('is refused when a chunk is answered with code of another length, which no pointer then commits to', async () => {
    const chain = chainWithMainnet()
    const snake = mainnetFile('snake.svg')
    const [pointer] = [...snake.sliceCodes][0] as [string, Uint8Array]
    chain.codes.set(pointer, [...mainnetFile('duraris-zero.js.gz').sliceCodes.values()][0] as Uint8Array)
    expect(await reasonOf(readEthfsFile(chain.reader(), { filename: snake.filename }))).toBe('unverifiable')
  })

  it('is refused when a chunk is answered with other code of the same length', async () => {
    const chain = chainWithMainnet()
    const snake = mainnetFile('snake.svg')
    const [pointer, code] = [...snake.sliceCodes][0] as [string, Uint8Array]
    chain.codes.set(pointer, new Uint8Array(code.length).fill(0x41).fill(0, 0, 1))
    expect(await reasonOf(readEthfsFile(chain.reader(), { filename: snake.filename }))).toBe('mismatch')
  })

  it('is refused when an address with no code is named as the File', async () => {
    const chain = chainWithMainnet()
    expect(await reasonOf(readEthfsFile(chain.reader(), { pointer: '0x' + '22'.repeat(20) }))).toBe('not-a-file')
  })

  it('is refused when a lookup answer is not an address word', async () => {
    const reader = chainWithMainnet().reader()
    const bad = { ...reader, call: async () => ({ data: new Uint8Array(31), revert: null }) }
    expect(await reasonOf(readEthfsFile(bad, { filename: 'snake.svg' }))).toBe('bad-answer')
    const reverted = { ...reader, call: async () => ({ data: null, revert: new Uint8Array([1]) }) }
    expect(await reasonOf(readEthfsFile(reverted, { filename: 'snake.svg' }))).toBe('bad-answer')
    const wide = { ...reader, getStorageAt: async () => new Uint8Array(32).fill(1) }
    expect(await reasonOf(readEthfsFile(wide, { filename: 'snake.svg' }, { via: 'storage' }))).toBe('bad-answer')
  })

  it('is refused when code is not bytes, or more than a contract can hold', async () => {
    const reader = chainWithMainnet().reader()
    const notBytes = { ...reader, getCode: async () => '0x00' as unknown as Uint8Array }
    expect(await reasonOf(readEthfsFile(notBytes, { filename: 'snake.svg' }))).toBe('bad-answer')
    const huge = { ...reader, getCode: async () => new Uint8Array(0x6001 + 1) }
    expect(await reasonOf(readEthfsFile(huge, { filename: 'snake.svg' }))).toBe('bad-answer')
  })

  it('finds no file under a filename nothing was written to', async () => {
    const chain = chainWithMainnet()
    expect(await reasonOf(readEthfsFile(chain.reader(), { filename: 'nothing.txt' }))).toBe('not-found')
    expect(await reasonOf(readEthfsFile(chain.reader(), { filename: 'nothing.txt' }, { via: 'storage' }))).toBe('not-found')
  })

  it('refuses a pointer that is not 0x and 40 hexadecimal digits', async () => {
    expect(await reasonOf(readEthfsFile(chainWithMainnet().reader(), { pointer: '0x1234' }))).toBe('bad-name')
  })
})

describe('a File that no honest store wrote or this build will not fetch', () => {
  function chunk (chain: FakeChain, length = 10): { pointer: string, length: number } {
    const content = new Uint8Array(length).map((_, i) => (i * 7 + length) % 251)
    return { pointer: chain.addContent(content), length: length + 1 }
  }

  it('reports a slice of part of a contract as unverifiable, and refuses it unless asked', async () => {
    const chain = new FakeChain()
    const part = chunk(chain)
    chain.addFile('partial', [{ pointer: part.pointer, start: 1, end: part.length - 3 }])
    expect(await reasonOf(readEthfsFile(chain.reader(), { filename: 'partial' }))).toBe('unverifiable')
    const read = await readEthfsFile(chain.reader(), { filename: 'partial' }, { allowUnverifiable: true })
    expect(read.checks).toEqual(['unverifiable'])
    expect(read.verified).toBe(false)
    expect(read.bytes.length).toBe(part.length - 4)
  })

  it('treats a slice that starts at the STOP byte as unverifiable', async () => {
    const chain = new FakeChain()
    const part = chunk(chain)
    chain.addFile('from-zero', [{ pointer: part.pointer, start: 0, end: part.length }])
    const read = await readEthfsFile(chain.reader(), { filename: 'from-zero' }, { allowUnverifiable: true })
    expect(read.checks).toEqual(['unverifiable'])
  })

  it('does not let an unverifiable slice hide a mismatch', async () => {
    const chain = new FakeChain()
    const part = chunk(chain)
    const other = chunk(chain, 20)
    chain.addFile('mixed', [{ pointer: part.pointer, start: 1, end: part.length - 1 }, { pointer: other.pointer, start: 1, end: other.length }])
    chain.codes.set(other.pointer, new Uint8Array([0, ...new Uint8Array(20)]))
    expect(await reasonOf(readEthfsFile(chain.reader(), { filename: 'mixed' }, { allowUnverifiable: true }))).toBe('mismatch')
  })

  it('refuses a slice that ends past its contract\'s code', async () => {
    const chain = new FakeChain()
    const part = chunk(chain)
    chain.addFile('past', [{ pointer: part.pointer, start: 1, end: part.length + 1 }])
    expect(await reasonOf(readEthfsFile(chain.reader(), { filename: 'past' }))).toBe('out-of-bounds')
  })

  it('refuses a size that is not the sum of its slices', async () => {
    const chain = new FakeChain()
    const part = chunk(chain)
    chain.addFile('size', [{ pointer: part.pointer, start: 1, end: part.length }], 999)
    expect(await reasonOf(readEthfsFile(chain.reader(), { filename: 'size' }))).toBe('size-mismatch')
  })

  it('refuses an empty slice and a File with none', async () => {
    const chain = new FakeChain()
    const part = chunk(chain)
    chain.addFile('empty-slice', [{ pointer: part.pointer, start: 3, end: 3 }])
    chain.addFile('no-slices', [])
    expect(await reasonOf(readEthfsFile(chain.reader(), { filename: 'empty-slice' }))).toBe('malformed-file')
    expect(await reasonOf(readEthfsFile(chain.reader(), { filename: 'no-slices' }))).toBe('malformed-file')
  })

  it('refuses a File over the size limit before asking for any chunk', async () => {
    const chain = new FakeChain()
    chain.addText('big', new Uint8Array(1000).fill(7), 300)
    chain.requests.length = 0
    expect(await reasonOf(readEthfsFile(chain.reader(), { filename: 'big' }, { limits: { maxFileBytes: 999 } }))).toBe('too-large')
    expect(chain.requests.filter(request => request.startsWith('getCode'))).toHaveLength(1)
  })

  it('refuses a File that lists more slices than the limit', async () => {
    const chain = new FakeChain()
    chain.addText('many', new Uint8Array(1000).fill(7), 100)
    expect(await reasonOf(readEthfsFile(chain.reader(), { filename: 'many' }, { limits: { maxSlices: 9 } }))).toBe('too-large')
    expect((await readEthfsFile(chain.reader(), { filename: 'many' }, { limits: { maxSlices: 10 } })).bytes.length).toBe(1000)
  })

  it('refuses a File whose size says it holds more than the limit even when its slices agree', async () => {
    const chain = new FakeChain()
    chain.addText('limit', new Uint8Array(500).fill(1), 100)
    expect(await reasonOf(readEthfsFile(chain.reader(), { filename: 'limit' }, { limits: { maxFileBytes: 499 } }))).toBe('too-large')
  })
})

describe('the read plan', () => {
  it('asks for chunks no more than the concurrency limit at once, and each pointer once', async () => {
    const chain = new FakeChain()
    const content = new Uint8Array(2000).map((_, i) => i % 253)
    chain.addText('many-chunks', content, 100)
    chain.codeDelay = 5
    const read = await readEthfsFile(chain.reader(), { filename: 'many-chunks' }, { limits: { readConcurrency: 3 } })
    expect(chain.maxInFlight).toBe(3)
    expect(read.bytes).toEqual(content)
    const asked = chain.requests.filter(request => request.startsWith('getCode'))
    expect(new Set(asked).size).toBe(asked.length)
  })

  it('reads a chunk listed several times once', async () => {
    const chain = new FakeChain()
    const content = new Uint8Array(400).fill(9)
    chain.addText('repeats', content, 100)
    chain.requests.length = 0
    const read = await readEthfsFile(chain.reader(), { filename: 'repeats' })
    expect(read.file.slices).toHaveLength(4)
    expect(chain.requests.filter(request => request.startsWith('getCode'))).toHaveLength(2)
    expect(read.bytes).toEqual(content)
  })

  it('reads at the block it is given, for every call', async () => {
    const chain = chainWithMainnet()
    const seen: (string | undefined)[] = []
    const reader = chain.reader()
    await readEthfsFile({
      call: async (tx, block) => { seen.push(block); return await reader.call(tx, block) },
      getCode: async (address, block) => { seen.push(block); return await reader.getCode(address, block) },
      getStorageAt: reader.getStorageAt
    }, { filename: 'snake.svg' }, { block: '0x192a303' })
    expect(seen).toEqual(['0x192a303', '0x192a303', '0x192a303'])
  })

  it('asks the file store at its address, unless another is given', async () => {
    const reader = chainWithMainnet().reader()
    const tos: string[] = []
    const spy = { ...reader, call: async (tx: { to: string, data: Uint8Array }) => { tos.push(tx.to); return await reader.call(tx) } }
    await readEthfsFile(spy, { filename: 'snake.svg' })
    expect(tos).toEqual([FILE_STORE_ADDRESS])
  })

  it('stops when the signal is aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    expect(await reasonOf(readEthfsFile(chainWithMainnet().reader(), { filename: 'snake.svg' }, { signal: controller.signal }))).toMatch(/^other: .*Abort/)
  })

  it('stops at the first failed chunk and starts no more', async () => {
    const chain = new FakeChain()
    chain.addText('fail-fast', new Uint8Array(2000).map((_, i) => i % 253), 100)
    const reader = chain.reader()
    let started = 0
    const failing = { ...reader, getCode: async (address: string) => { started++; if (started > 3) throw new Error('node down'); return await reader.getCode(address) } }
    expect(await reasonOf(readEthfsFile(failing, { filename: 'fail-fast' }, { limits: { readConcurrency: 1 } }))).toBe('other: Error: node down')
    expect(started).toBe(4)
  })
})

describe('a filename that cannot be stored', () => {
  for (const [what, filename] of [['a lone surrogate', 'a\ud800'], ['the empty string', ''], ['a control character', 'a\nb']] as const) {
    it(`is refused before any request: ${what}`, async () => {
      const chain = chainWithMainnet()
      const reader = chain.reader()
      let asked = 0
      const counting = { ...reader, call: async (...args: Parameters<typeof reader.call>) => { asked++; return await reader.call(...args) }, getStorageAt: async (...args: Parameters<typeof reader.getStorageAt>) => { asked++; return await reader.getStorageAt(...args) } }
      expect(await reasonOf(readEthfsFile(counting, { filename }))).toBe('bad-name')
      expect(await reasonOf(readEthfsFile(counting, { filename }, { via: 'storage' }))).toBe('bad-name')
      expect(asked).toBe(0)
    })
  }
})
