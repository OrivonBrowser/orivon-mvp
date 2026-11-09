import { bytesToHex } from 'viem'
import { describe, expect, it } from 'vitest'
import type { EthfsNode } from '../node-reader.js'
import { REPORT_INTERVAL_MS } from '../../resolution/piece-tally.js'
import { bytesText } from '../../resolution/progress-words.js'
import { ResolutionError } from '../../resolution/records.js'
import type { NameRecord } from '../../resolution/records.js'
import { encodeBase64, encodeUpload } from '../encoding.js'
import { createEthfsGatherer } from '../gatherer.js'
import { FakeChain } from './chain.test-helpers.js'

const PAGE = new TextEncoder().encode('<!doctype html><title>on chain</title><p>hello from Ethereum</p>')
const HEAD_BLOCK = '0x1a2b3c'

/** A node holding `chain`'s state: `lies` swaps the code it answers for one address, `down` makes it answer nothing. */
class FakeNode {
  readonly asked: Array<{ readonly method: string, readonly params: readonly unknown[] }> = []
  readonly lies = new Map<string, Uint8Array>()
  down = false
  constructor (private readonly chain: FakeChain, private readonly holds = true) {}

  readonly provider = {
    request: async ({ method, params }: { readonly method: string, readonly params?: unknown }): Promise<unknown> => {
      const list = (params ?? []) as readonly unknown[]
      this.asked.push({ method, params: list })
      if (this.down) throw new ResolutionError('unavailable', 'the node did not answer')
      if (method === 'eth_getBlockByNumber') return { number: HEAD_BLOCK }
      if (method === 'eth_getCode') {
        const address = String(list[0]).toLowerCase()
        const code = this.lies.get(address) ?? (this.holds ? this.chain.codes.get(address) : undefined) ?? new Uint8Array()
        return bytesToHex(code)
      }
      throw new Error(`unexpected ${method}`)
    }
  }

  entry (name: string, proven = false): EthfsNode {
    return { name, proven, provider: this.provider }
  }
}

function recordFor (pointer: string, provenance: NameRecord['provenance'] = { via: 'address' }): NameRecord {
  return { type: 'contenthash', pointer: { kind: 'ethfs', pointer }, provenance }
}

function gathererOver (...entries: EthfsNode[]) {
  return createEthfsGatherer({ ethNet: () => entries })
}

async function textOf (site: Awaited<ReturnType<ReturnType<typeof createEthfsGatherer>['mount']>>, path = '/', range?: { start: number, end: number }): Promise<string> {
  const file = await site.open(path, range)
  const parts: Uint8Array[] = []
  for await (const part of file.body) parts.push(part)
  return new TextDecoder().decode(Buffer.concat(parts))
}

async function failureOf (promise: Promise<unknown>): Promise<ResolutionError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof ResolutionError) return error
    throw error
  }
  throw new Error('it did not fail')
}

function chainWith (stored: Uint8Array, chunkBytes?: number): { readonly chain: FakeChain, readonly pointer: string } {
  const chain = new FakeChain()
  return { chain, pointer: chain.addText('page', stored, chunkBytes) }
}

describe('the EthFS gatherer', () => {
  it('mounts a file the web uploader stored and serves it as one page, every chunk held against its pointer', async () => {
    const { chain, pointer } = chainWith(encodeUpload(PAGE, 'page.html').content, 20)
    const node = new FakeNode(chain)
    const site = await gathererOver(node.entry('Helios', true)).mount(pointer, [recordFor(pointer)])
    expect(await textOf(site)).toBe(new TextDecoder().decode(PAGE))
    const file = await site.open('/')
    expect(file).toMatchObject({ servedPath: '/', size: PAGE.length, contentType: 'text/html; charset=utf-8' })
    expect(site.root).toEqual({ identity: `ethfs:${pointer.slice(2)}` })
    expect(site.ddoc()).toEqual({ status: 'met', refusals: [] })
    expect(site.pointers).toEqual([expect.objectContaining({ step: 'contenthash', name: pointer, pointer: { kind: 'ethfs', pointer } })])
  })

  it('reads a gzipped upload, and a file stored as raw text', async () => {
    const gzipped = chainWith(encodeUpload(PAGE, 'page.html', { gzip: true }).content)
    expect(await textOf(await gathererOver(new FakeNode(gzipped.chain).entry('Helios', true)).mount('n', [recordFor(gzipped.pointer)]))).toBe(new TextDecoder().decode(PAGE))
    const raw = chainWith(PAGE)
    expect(await textOf(await gathererOver(new FakeNode(raw.chain).entry('Helios', true)).mount('n', [recordFor(raw.pointer)]))).toBe(new TextDecoder().decode(PAGE))
  })

  it('names no type for a file that does not start like a page', async () => {
    const { chain, pointer } = chainWith(encodeBase64(new TextEncoder().encode('{"a":1}')))
    const site = await gathererOver(new FakeNode(chain).entry('Helios', true)).mount('n', [recordFor(pointer)])
    expect((await site.open('/')).contentType).toBeUndefined()
  })

  it('reads every chunk at the one block the node reported', async () => {
    const { chain, pointer } = chainWith(encodeUpload(PAGE, 'page.html').content, 16)
    const node = new FakeNode(chain)
    await gathererOver(node.entry('Helios', true)).mount('n', [recordFor(pointer)])
    const reads = node.asked.filter((request) => request.method === 'eth_getCode')
    expect(reads.length).toBeGreaterThan(2)
    expect(reads.every((request) => request.params[1] === HEAD_BLOCK)).toBe(true)
    expect(node.asked.filter((request) => request.method === 'eth_getBlockByNumber')).toHaveLength(1)
  })

  it('serves a byte range, and only the page itself', async () => {
    const { chain, pointer } = chainWith(PAGE)
    const site = await gathererOver(new FakeNode(chain).entry('Helios', true)).mount('n', [recordFor(pointer)])
    expect(await textOf(site, '/', { start: 0, end: 14 })).toBe('<!doctype html>')
    for (const path of ['/index.html', '/a/b', '/..%2f']) expect((await failureOf(site.open(path))).failure).toBe('not-found')
  })

  it('supports a record that names an EthFS file and no other', () => {
    const gatherer = gathererOver()
    expect(gatherer.supports([recordFor(`0x${'11'.repeat(20)}`)])).toBe(true)
    expect(gatherer.supports([{ type: 'ipfs', pointer: { kind: 'ipfs', cid: 'x' }, provenance: { via: 'address' } }])).toBe(false)
  })

  it('says no Ethereum node is set when the selection is empty', async () => {
    const failure = await failureOf(gathererOver().mount('n', [recordFor(`0x${'11'.repeat(20)}`)]))
    expect(failure).toMatchObject({ failure: 'unavailable' })
  })
})

describe('a node that answers wrongly', () => {
  it('has a changed chunk refused as a source fault, and no byte of the file used', async () => {
    const { chain, pointer } = chainWith(encodeUpload(PAGE, 'page.html').content, 20)
    const node = new FakeNode(chain)
    const file = [...chain.codes.keys()].find((address) => address !== pointer) as string
    const tampered = new Uint8Array(chain.codes.get(file) as Uint8Array)
    tampered[3] = (tampered[3] as number) ^ 1
    node.lies.set(file, tampered)
    const failure = await failureOf(gathererOver(node.entry('Chain node')).mount('n', [recordFor(pointer)]))
    expect(failure).toMatchObject({ failure: 'unverifiable', sourceFault: true })
  })

  it('has the next node asked when an unproven one lied, and serves what the next holds', async () => {
    const { chain, pointer } = chainWith(encodeUpload(PAGE, 'page.html').content, 20)
    const liar = new FakeNode(chain)
    liar.lies.set(pointer, new Uint8Array([0, 1, 2, 3]))
    const honest = new FakeNode(chain)
    const site = await gathererOver(liar.entry('Liar'), honest.entry('Honest')).mount('n', [recordFor(pointer)])
    expect(await textOf(site)).toBe(new TextDecoder().decode(PAGE))
    expect(honest.asked.length).toBeGreaterThan(0)
  })

  it('has no other node asked when the node that proves its answers says the code is not the file', async () => {
    const { chain, pointer } = chainWith(encodeUpload(PAGE, 'page.html').content)
    chain.codes.set(pointer, new Uint8Array([0, 9, 9]))
    const second = new FakeNode(chain)
    const failure = await failureOf(gathererOver(new FakeNode(chain).entry('Helios', true), second.entry('Second')).mount('n', [recordFor(pointer)]))
    expect(failure).toMatchObject({ failure: 'unsupported', sourceFault: false })
    expect(second.asked).toHaveLength(0)
  })

  it('has the next node asked when an unproven one answers code longer than any contract can hold', async () => {
    const { chain, pointer } = chainWith(encodeUpload(PAGE, 'page.html').content, 20)
    const liar = new FakeNode(chain)
    liar.lies.set(pointer, new Uint8Array(0x6002))
    const honest = new FakeNode(chain)
    const site = await gathererOver(liar.entry('Liar'), honest.entry('Honest')).mount('n', [recordFor(pointer)])
    expect(await textOf(site)).toBe(new TextDecoder().decode(PAGE))
    expect(honest.asked.length).toBeGreaterThan(0)
  })

  it('accepts a file that takes part of a contract when the node proves its answers, and asks the next node when it does not', async () => {
    const chain = new FakeChain()
    const part = chain.addContent(new TextEncoder().encode('0123456789'))
    const pointer = chain.addFile('partial', [{ pointer: part, start: 3, end: 8 }])
    expect(await textOf(await gathererOver(new FakeNode(chain).entry('Helios', true)).mount('n', [recordFor(pointer)]))).toBe('23456')
    const unproven = new FakeNode(chain)
    const failure = await failureOf(gathererOver(unproven.entry('Chain node')).mount('n', [recordFor(pointer)]))
    expect(failure).toMatchObject({ failure: 'unverifiable', sourceFault: false })
    expect(await textOf(await gathererOver(unproven.entry('Chain node'), new FakeNode(chain).entry('Helios', true)).mount('n', [recordFor(pointer)]))).toBe('23456')
  })

  it('is not found, and no tampering alarm, for an address that holds an ordinary contract', async () => {
    const chain = new FakeChain()
    const pointer = `0x${'55'.repeat(20)}`
    chain.codes.set(pointer, new Uint8Array([0x60, 0x80, 0x60, 0x40, 0x52]))
    const failure = await failureOf(gathererOver(new FakeNode(chain).entry('Helios', true)).mount('n', [recordFor(pointer)]))
    expect(failure).toMatchObject({ failure: 'not-found', sourceFault: false })
  })
})

describe('a file that is not there', () => {
  const missing = `0x${'77'.repeat(20)}`

  it('is not found when the node that proves its answers has no code at the address, with no other node asked', async () => {
    const second = new FakeNode(new FakeChain())
    const failure = await failureOf(gathererOver(new FakeNode(new FakeChain()).entry('Helios', true), second.entry('Second')).mount('n', [recordFor(missing)]))
    expect(failure.failure).toBe('not-found')
    expect(second.asked).toHaveLength(0)
  })

  it('is asked of the next node when one that does not prove its answers has none, and found there', async () => {
    const { chain, pointer } = chainWith(PAGE)
    const site = await gathererOver(new FakeNode(chain, false).entry('Empty node'), new FakeNode(chain).entry('Full node')).mount('n', [recordFor(pointer)])
    expect(await textOf(site)).toBe(new TextDecoder().decode(PAGE))
  })

  it('is not found when every node has none, and unavailable only when none answered', async () => {
    const empty = new FakeChain()
    expect((await failureOf(gathererOver(new FakeNode(empty).entry('A'), new FakeNode(empty).entry('B')).mount('n', [recordFor(missing)]))).failure).toBe('not-found')
    const down = new FakeNode(empty)
    down.down = true
    expect((await failureOf(gathererOver(down.entry('A')).mount('n', [recordFor(missing)]))).failure).toBe('unavailable')
  })

  it('passes a node that is down to the next', async () => {
    const { chain, pointer } = chainWith(PAGE)
    const down = new FakeNode(chain)
    down.down = true
    const site = await gathererOver(down.entry('Down'), new FakeNode(chain).entry('Up')).mount('n', [recordFor(pointer)])
    expect(await textOf(site)).toBe(new TextDecoder().decode(PAGE))
  })
})

describe('a file this build does not read', () => {
  it('refuses a file whose stored text inflates past the bound, without inflating it', async () => {
    const bomb = encodeUpload(new Uint8Array(8 * 1024 * 1024), 'zeros.bin', { gzip: true }).content
    const { chain, pointer } = chainWith(bomb, 24_000)
    const failure = await failureOf(createEthfsGatherer({ ethNet: () => [new FakeNode(chain).entry('Helios', true)], limits: { maxDecodedBytes: 1024 * 1024 } }).mount('n', [recordFor(pointer)]))
    expect(failure.failure).toBe('unsupported')
  })

  it('refuses a gzip member that does not end where it should', async () => {
    const good = encodeUpload(PAGE, 'page.html', { gzip: true }).content
    const text = new TextDecoder().decode(good)
    const bytes = Buffer.from(text, 'base64')
    const trailing = encodeBase64(new Uint8Array([...bytes, 0, 0, 0]))
    const { chain, pointer } = chainWith(trailing)
    const failure = await failureOf(gathererOver(new FakeNode(chain).entry('Helios', true)).mount('n', [recordFor(pointer)]))
    expect(failure.failure).toBe('unsupported')
  })

  it('refuses a file over the size bound before asking for its chunks', async () => {
    const { chain, pointer } = chainWith(new TextEncoder().encode('x'.repeat(5000)), 1000)
    const node = new FakeNode(chain)
    const failure = await failureOf(createEthfsGatherer({ ethNet: () => [node.entry('Helios', true)], limits: { maxFileBytes: 4000 } }).mount('n', [recordFor(pointer)]))
    expect(failure.failure).toBe('unsupported')
    expect(node.asked.filter((request) => request.method === 'eth_getCode')).toHaveLength(1)
  })
})

describe('a mount that is cancelled', () => {
  it('stops with the reason of the signal and asks no further node', async () => {
    const { chain, pointer } = chainWith(PAGE)
    const down = new FakeNode(chain)
    down.down = true
    const second = new FakeNode(chain)
    const controller = new AbortController()
    const mounting = gathererOver(down.entry('Down'), second.entry('Second')).mount('n', [recordFor(pointer)], controller.signal)
    controller.abort(new Error('cancelled'))
    await expect(mounting).rejects.toThrow('cancelled')
    expect(second.asked).toHaveLength(0)
  })
})

interface Said {
  readonly line: string
  readonly fraction: number | undefined
}

/** A step's report that keeps what it is told, and a clock that moves a whole interval at each reading, so every chunk says its count. */
function watched () {
  const said: Said[] = []
  let clock = 0
  return {
    said,
    report: (line: string, fraction?: number): void => { said.push({ line, fraction }) },
    now: (): number => (clock += REPORT_INTERVAL_MS)
  }
}

/** The chunks a stored file is read in (every contract but the File's own) and the content bytes they hold. */
function chunksOf (chain: FakeChain, pointer: string): { readonly chunks: number, readonly bytes: number } {
  const held = [...chain.codes].filter(([address]) => address !== pointer)
  return { chunks: held.length, bytes: held.reduce((sum, [, code]) => sum + code.length - 1, 0) }
}

describe('an EthFS load that is watched', () => {
  it('says the node it asks, then how many chunks it reads, the chunks read with the bytes and the fraction done, and last that they are checked', async () => {
    const { chain, pointer } = chainWith(encodeUpload(PAGE, 'page.html').content, 20)
    const { chunks, bytes } = chunksOf(chain, pointer)
    const { said, report, now } = watched()
    await createEthfsGatherer({ ethNet: () => [new FakeNode(chain).entry('Helios', true)], now }).mount('n', [recordFor(pointer)], undefined, undefined, { report })
    expect(chunks).toBeGreaterThan(2)
    expect(said[0]).toEqual({ line: 'Asking Helios for the file', fraction: undefined })
    expect(said[1]).toEqual({ line: `Reading ${String(chunks)} chunks from Helios`, fraction: 0 })
    const arriving = said.slice(2, -1)
    expect(arriving).toHaveLength(chunks)
    for (const [index, each] of arriving.entries()) {
      expect(each.fraction).toBeCloseTo((index + 1) / chunks)
      expect(each.line).toMatch(new RegExp(`^Helios: .+, ${String(index + 1)} of ${String(chunks)} chunks read$`))
    }
    expect(said.at(-1)).toEqual({ line: `Helios: ${bytesText(bytes)}, ${String(chunks)} of ${String(chunks)} chunks checked`, fraction: 1 })
  })

  it('builds a line only when one is due, and still ends on the full count', async () => {
    const { chain, pointer } = chainWith(encodeUpload(PAGE, 'page.html').content, 20)
    const { chunks } = chunksOf(chain, pointer)
    const said: string[] = []
    await createEthfsGatherer({ ethNet: () => [new FakeNode(chain).entry('Helios', true)], now: () => 0 }).mount('n', [recordFor(pointer)], undefined, undefined, { report: (line) => { said.push(line) } })
    expect(chunks).toBeGreaterThan(2)
    expect(said.filter((line) => line.endsWith('chunks read'))).toEqual([expect.stringMatching(/, 1 of \d+ chunks read$/)])
    expect(said.at(-1)).toMatch(new RegExp(`, ${String(chunks)} of ${String(chunks)} chunks checked$`))
  })

  it('says a one-chunk file in the singular', async () => {
    const { chain, pointer } = chainWith(PAGE)
    const { said, report, now } = watched()
    await createEthfsGatherer({ ethNet: () => [new FakeNode(chain).entry('Helios', true)], now }).mount('n', [recordFor(pointer)], undefined, undefined, { report })
    expect(said.map((each) => each.line)).toEqual([
      'Asking Helios for the file',
      'Reading 1 chunk from Helios',
      `Helios: ${bytesText(PAGE.length)}, 1 of 1 chunk read`,
      `Helios: ${bytesText(PAGE.length)}, 1 of 1 chunk checked`
    ])
  })

  it('says the same count on the document read, owns that step with one line, and says nothing for a read handed no report', async () => {
    const { chain, pointer } = chainWith(encodeUpload(PAGE, 'page.html').content, 20)
    const { chunks, bytes } = chunksOf(chain, pointer)
    const mount = watched()
    const site = await createEthfsGatherer({ ethNet: () => [new FakeNode(chain).entry('Helios', true)], now: mount.now }).mount('n', [recordFor(pointer)], undefined, undefined, { report: mount.report })
    const mountLines = mount.said.length
    const page: Said[] = []
    const file = await site.open('/', undefined, undefined, (line, fraction) => { page.push({ line, fraction }) })
    for await (const part of file.body) expect(part.length).toBeGreaterThan(0)
    expect(page).toEqual([{ line: `Helios: ${bytesText(bytes)}, ${String(chunks)} of ${String(chunks)} chunks checked`, fraction: 1 }])
    await site.open('/')
    expect((await failureOf(site.open('/a/b', undefined, undefined, (line, fraction) => { page.push({ line, fraction }) }))).failure).toBe('not-found')
    expect(page).toHaveLength(1)
    expect(mount.said).toHaveLength(mountLines)
  })

  it('names the node that served the file after another one could not, and counts only that node\'s chunks', async () => {
    const { chain, pointer } = chainWith(encodeUpload(PAGE, 'page.html').content, 20)
    const { chunks } = chunksOf(chain, pointer)
    const chunk = [...chain.codes.keys()].find((address) => address !== pointer) as string
    const tampered = new Uint8Array(chain.codes.get(chunk) as Uint8Array)
    tampered[3] = (tampered[3] as number) ^ 1
    const liar = new FakeNode(chain)
    liar.lies.set(chunk, tampered)
    const { said, report, now } = watched()
    await createEthfsGatherer({ ethNet: () => [liar.entry('Liar'), new FakeNode(chain).entry('Honest')], now }).mount('n', [recordFor(pointer)], undefined, undefined, { report })
    const lines = said.map((each) => each.line)
    const failover = lines.indexOf('Asking Honest for the file; Liar could not serve it')
    expect(lines[0]).toBe('Asking Liar for the file')
    expect(failover).toBeGreaterThan(0)
    expect(lines.slice(failover + 1).some((line) => line.includes('Liar'))).toBe(false)
    expect(lines.at(-1)).toMatch(new RegExp(`^Honest: .+, ${String(chunks)} of ${String(chunks)} chunks checked$`))
    expect(said.every((each) => each.fraction === undefined || (each.fraction >= 0 && each.fraction <= 1))).toBe(true)
  })

  it('says a node the person named by a web address by its host, and a private or numeric one without it', async () => {
    const { chain, pointer } = chainWith(PAGE)
    const named: Array<readonly [string, string]> = [
      ['https://user:secret@rpc.example.org:8545/v2/KEY?token=1', 'rpc.example.org:8545'],
      ['http://192.168.1.4:8545/', 'your Ethereum node'],
      ['http://localhost:8545', 'your Ethereum node'],
      ['http://[::1]:8545/', 'your Ethereum node'],
      ['http://my-node.local/rpc', 'your Ethereum node'],
      ['My own node', 'My own node']
    ]
    for (const [name, expected] of named) {
      const { said, report, now } = watched()
      await createEthfsGatherer({ ethNet: () => [new FakeNode(chain).entry(name)], now }).mount('n', [recordFor(pointer)], undefined, undefined, { report })
      expect(said.map((each) => each.line)).toContain(`Asking ${expected} for the file`)
      expect(said.some((each) => /secret|KEY|token|192\.168|\[::1\]|\/rpc|v2/.test(each.line))).toBe(false)
    }
  })

  it('cuts a long node name so the count at the end of the line stays', async () => {
    const { chain, pointer } = chainWith(PAGE)
    const { said, report, now } = watched()
    await createEthfsGatherer({ ethNet: () => [new FakeNode(chain).entry('N'.repeat(64))], now }).mount('n', [recordFor(pointer)], undefined, undefined, { report })
    expect(said.at(-1)?.line).toMatch(/\.\.\.: .+, 1 of 1 chunk checked$/)
  })

  it('says nothing more once the mount has failed', async () => {
    const down = new FakeNode(new FakeChain())
    down.down = true
    const { said, report, now } = watched()
    await failureOf(createEthfsGatherer({ ethNet: () => [down.entry('A'), down.entry('B')], now }).mount('n', [recordFor(`0x${'11'.repeat(20)}`)], undefined, undefined, { report }))
    const told = said.length
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(said).toHaveLength(told)
    expect(said.map((each) => each.line)).toEqual(['Asking A for the file', 'Asking B for the file; A could not serve it'])
  })
})
