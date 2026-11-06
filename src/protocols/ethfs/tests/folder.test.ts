import { describe, expect, it } from 'vitest'
import { decodeStored, encodeUpload, uploaderEncoding } from '../encoding.js'
import { FOLDER_FORMAT, FOLDER_MANIFEST, MAX_PLAN_TRANSACTIONS, planFolder } from '../folder.js'
import type { FolderFile } from '../folder.js'
import { readEthfsFile } from '../read.js'
import { cachedReader } from '../reader.js'
import { EthfsRefused } from '../refused.js'
import { describeFile, planWrite } from '../write.js'
import { FakeChain } from './chain.test-helpers.js'

const CHUNK = 0x6000 - 1
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
const text = (length: number, seed = 1): Uint8Array => new Uint8Array(length).map((_, i) => ((i * 31 + seed * 17 + (i >> 8)) % 250) + 1)

function file (path: string, content: string | Uint8Array): FolderFile {
  const upload = encodeUpload(typeof content === 'string' ? bytes(content) : content, path, { type: 'text/plain' })
  return { path, content: upload.content, metadata: upload.metadata }
}

async function refusal (promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise
  } catch (error) {
    return error instanceof EthfsRefused ? error.reason : `other: ${String(error)}`
  }
  return undefined
}

async function store (chain: FakeChain, prefix: string, files: readonly FolderFile[]): ReturnType<typeof planFolder> {
  const plan = await planFolder(chain.reader(), { chainId: 1, prefix, files })
  for (const tx of plan.transactions) chain.execute(tx)
  return plan
}

describe('describeFile', () => {
  it('names the chunks and the File before anything is sent, as a plan does', async () => {
    const content = text(CHUNK + 40)
    const described = describeFile(content)
    const plan = await planWrite(new FakeChain().reader(), { chainId: 1, filename: 'a/b', content })
    expect(described.filePointer).toBe(plan.filePointer)
    expect(described.pointers).toHaveLength(2)
    expect(plan.transactions.filter((tx) => tx.step === 'chunk').map((tx) => tx.pointer)).toEqual(described.pointers)
  })
})

describe('a folder', () => {
  it('stores each file and a manifest per folder, and reads back from the chain alone', async () => {
    const chain = new FakeChain()
    const plan = await store(chain, 'site', [file('index.html', '<h1>hi</h1>'), file('css/app.css', 'body{}'), file('css/print.css', '@page{}')])
    expect(plan.files.map((entry) => [entry.filename, entry.kind])).toEqual([
      ['site/index.html', 'file'],
      ['site/css/app.css', 'file'],
      ['site/css/print.css', 'file'],
      [`site/css/${FOLDER_MANIFEST}`, 'manifest'],
      [`site/${FOLDER_MANIFEST}`, 'manifest']
    ])
    expect(plan.transactions.filter((tx) => tx.step === 'file')).toHaveLength(5)

    const root = await readEthfsFile(chain.reader(), { filename: `site/${FOLDER_MANIFEST}` })
    const manifest = JSON.parse(new TextDecoder().decode(decodeStored(root.bytes, uploaderEncoding(`site/${FOLDER_MANIFEST}`)))) as { format: string, entries: Array<{ name: string, type: string, pointer: string }> }
    expect(manifest.format).toBe(FOLDER_FORMAT)
    expect(manifest.entries.map((entry) => [entry.name, entry.type])).toEqual([['css', 'folder'], ['index.html', 'file']])
    const css = manifest.entries.find((entry) => entry.name === 'css')
    const subManifest = await readEthfsFile(chain.reader(), { pointer: css!.pointer })
    const sub = JSON.parse(new TextDecoder().decode(decodeStored(subManifest.bytes, { base64: true, gzip: false }))) as { entries: Array<{ name: string, pointer: string }> }
    expect(sub.entries.map((entry) => entry.name)).toEqual(['app.css', 'print.css'])
    for (const entry of sub.entries) {
      const stored = await readEthfsFile(chain.reader(), { pointer: entry.pointer })
      expect(stored.verified).toBe(true)
    }
    const index = manifest.entries.find((entry) => entry.name === 'index.html')
    expect(new TextDecoder().decode(decodeStored((await readEthfsFile(chain.reader(), { pointer: index!.pointer })).bytes, { base64: true, gzip: false }))).toBe('<h1>hi</h1>')
  })

  it('sends a manifest after the files it lists and a folder after its subfolders', async () => {
    const chain = new FakeChain()
    const plan = await planFolder(chain.reader(), { chainId: 1, prefix: 'p', files: [file('a/b/c.txt', 'c'), file('a/d.txt', 'd')] })
    const filePointers = plan.transactions.filter((tx) => tx.step === 'file').map((tx) => tx.pointer)
    expect(filePointers.slice(-3)).toEqual([
      plan.files.find((entry) => entry.filename === `p/a/b/${FOLDER_MANIFEST}`)!.pointer,
      plan.files.find((entry) => entry.filename === `p/a/${FOLDER_MANIFEST}`)!.pointer,
      plan.files.find((entry) => entry.filename === `p/${FOLDER_MANIFEST}`)!.pointer
    ])
    for (const tx of plan.transactions) chain.execute(tx)
  })

  it('costs nothing for a folder the chain already holds', async () => {
    const chain = new FakeChain()
    const files = [file('one.txt', 'one'), file('two.txt', 'two')]
    await store(chain, 'again', files)
    const second = await planFolder(chain.reader(), { chainId: 1, prefix: 'again', files })
    expect(second.transactions).toEqual([])
    expect(second.files.every((entry) => entry.alreadyPublished)).toBe(true)
  })

  it('writes a chunk two files share once', async () => {
    const chain = new FakeChain()
    const shared = text(CHUNK, 9)
    const plan = await planFolder(chain.reader(), { chainId: 1, prefix: 'dup', files: [file('x.bin', shared), file('y.bin', shared)] })
    const chunks = plan.transactions.filter((tx) => tx.step === 'chunk').map((tx) => tx.pointer)
    expect(new Set(chunks).size).toBe(chunks.length)
    for (const tx of plan.transactions) chain.execute(tx)
  })

  it('refuses a name that is a file and a folder, a repeated path, the manifest name, a bad path and an empty folder', async () => {
    const chain = new FakeChain()
    const plan = (prefix: string, files: FolderFile[]): Promise<unknown> => planFolder(chain.reader(), { chainId: 1, prefix, files })
    expect(await refusal(plan('p', [file('a', 'x'), file('a/b', 'y')]))).toBe('bad-name')
    expect(await refusal(plan('p', [file('a', 'x'), file('a', 'y')]))).toBe('bad-name')
    expect(await refusal(plan('p', [file(FOLDER_MANIFEST, 'x')]))).toBe('bad-name')
    expect(await refusal(plan('p', [file('d/' + FOLDER_MANIFEST, 'x')]))).toBe('bad-name')
    expect(await refusal(plan('p', [file('../x', 'x')]))).toBe('bad-name')
    expect(await refusal(plan('p/../q', [file('x', 'x')]))).toBe('bad-name')
    expect(await refusal(plan('p', []))).toBe('empty')
  })

  it('refuses a prefix a different folder already took, because a filename is written once', async () => {
    const chain = new FakeChain()
    await store(chain, 'taken', [file('a.txt', 'a')])
    expect(await refusal(planFolder(chain.reader(), { chainId: 1, prefix: 'taken', files: [file('a.txt', 'a'), file('b.txt', 'b')] }))).toBe('taken')
  })

  it('refuses a plan of more transactions than one series holds', async () => {
    const chain = new FakeChain()
    const files = Array.from({ length: MAX_PLAN_TRANSACTIONS }, (_, i) => file(`f${String(i)}.txt`, `file ${String(i)}`))
    expect(await refusal(planFolder(chain.reader(), { chainId: 1, prefix: 'many', files }))).toBe('too-large')
  })

  it('refuses a chain with no FileStore', async () => {
    expect(await refusal(planFolder(new FakeChain().reader(), { chainId: 560048, prefix: 'p', files: [file('x', 'x')] }))).toBe('unsupported-chain')
  })
})

describe('cachedReader', () => {
  it('asks for the code at an address once per block, and asks again after a failure', async () => {
    let asks = 0
    let failNext = true
    const reader = cachedReader({
      call: async () => ({ data: null }),
      getStorageAt: async () => new Uint8Array(32),
      getCode: async () => {
        asks++
        if (failNext) {
          failNext = false
          throw new Error('node down')
        }
        return new Uint8Array([0, 1])
      }
    })
    await expect(reader.getCode('0xAA', 'latest')).rejects.toThrow('node down')
    expect(await reader.getCode('0xaa', 'latest')).toEqual(new Uint8Array([0, 1]))
    expect(await reader.getCode('0xAA', 'latest')).toEqual(new Uint8Array([0, 1]))
    expect(asks).toBe(2)
    await reader.getCode('0xaa', '0x10')
    expect(asks).toBe(3)
  })
})
