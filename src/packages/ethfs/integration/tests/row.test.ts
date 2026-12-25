import { describe, expect, it } from 'vitest'
import type { CodeHandle, IntegrationCallContext, OrivonUse } from '../../../../contracts/index.js'
import { encodeBase64, encodeUpload } from '../library/encoding.js'
import { FakeChain } from '../library/tests/chain.test-helpers.js'
import { REPORT_INTERVAL_MS } from '../../../../protocols/resolution/piece-tally.js'
import { bytesText } from '../../../../protocols/resolution/progress-words.js'
import { createEthfsRow } from '../row.js'
import type { RowOptions } from '../row.js'

const PAGE = new TextEncoder().encode('<!doctype html><title>on chain</title><p>hello from Ethereum</p>')
const HEAD = 0x1a2b3c

/** One Ethereum node the person's order holds, as the router presents it: it answers from `chain`, and says whether it proves what it answers. */
class FakeNode {
  readonly asked: Array<{ readonly fn: string, readonly args: readonly unknown[] }> = []
  readonly lies = new Map<string, Uint8Array>()
  down = false
  constructor (private readonly chain: FakeChain, readonly proves = false, private readonly holds = true) {}

  answer (fn: string, args: readonly unknown[]): unknown {
    this.asked.push({ fn, args })
    if (this.down) throw Object.assign(new Error('down'), { code: 'unavailable' })
    if (fn === 'blockNumber') return HEAD
    if (fn === 'getCode') {
      const address = String(args[0]).toLowerCase()
      return this.lies.get(address) ?? (this.holds ? this.chain.codes.get(address) : undefined) ?? new Uint8Array()
    }
    throw new Error(`unexpected ${fn}`)
  }
}

/**
 * `orivon.use` of a call over the nodes of the person's order: a read goes to the first node that answers, and with `proof: 'only'` to the first that answers and proves its answers,
 * and fails `unavailable` when none does. Every answer is `{ value, proven }`, as a handle asked for with proof gives it.
 */
function useOver (...nodes: FakeNode[]): { readonly use: OrivonUse, readonly opened: Array<'with' | 'only' | undefined> } {
  const opened: Array<'with' | 'only' | undefined> = []
  const use = (async (code: string, options?: { readonly proof?: 'with' | 'only' }) => {
    expect(code).toBe('ETH_NET_0_1_READONLY')
    opened.push(options?.proof)
    if (nodes.length === 0) return null
    const call = async (fn: string, args: unknown[]): Promise<unknown> => {
      for (const node of nodes) {
        if (options?.proof === 'only' && !node.proves) continue
        try {
          return { value: node.answer(fn, args), proven: node.proves }
        } catch {
          continue
        }
      }
      throw Object.assign(new Error('no node answered'), { code: 'unavailable' })
    }
    return { code, blockNumber: async () => await call('blockNumber', []), getCode: async (...args: unknown[]) => await call('getCode', args), getStorageAt: async (...args: unknown[]) => await call('getStorageAt', args), call: async (...args: unknown[]) => await call('call', args) } as unknown as CodeHandle
  }) as unknown as OrivonUse
  return { use, opened }
}

interface Said {
  readonly line: string
  readonly fraction: number | undefined
}

function contextOver (use: OrivonUse, signal: AbortSignal = new AbortController().signal): { readonly context: IntegrationCallContext, readonly said: Said[] } {
  const said: Said[] = []
  const context: IntegrationCallContext = { depth: 1, deadlineAt: Infinity, signal, use, progress: (line, fraction) => { said.push({ line, fraction }) }, prove: () => {} }
  return { context, said }
}

const chainWith = (stored: Uint8Array, chunkBytes?: number): { readonly chain: FakeChain, readonly pointer: string } => {
  const chain = new FakeChain()
  return { chain, pointer: chain.addText('page', stored, chunkBytes) }
}

type Answer = { readonly mountId: string | null, readonly identity: string | null, readonly problem: string | null, readonly detail: string | null }

async function mountOver (nodes: FakeNode[], pointer: string, options?: RowOptions, signal?: AbortSignal): Promise<{ readonly answer: Answer, readonly row: ReturnType<typeof createEthfsRow>, readonly context: IntegrationCallContext, readonly said: Said[], readonly opened: Array<'with' | 'only' | undefined> }> {
  const row = createEthfsRow(options)
  const { use, opened } = useOver(...nodes)
  const { context, said } = contextOver(use, signal)
  return { answer: await row.mount(context, 'eth', pointer, 'p') as Answer, row, context, said, opened }
}

async function pageOf (row: ReturnType<typeof createEthfsRow>, context: IntegrationCallContext, mountId: string | null, path = '/', offset = 0, length = 1_000_000): Promise<{ status: number, headers: Array<{ name: string, value: string }>, size: number, text: string, end: boolean }> {
  const answer = await row.read(context, mountId, path, '', offset, length) as { status: number, headers: Array<{ name: string, value: string }>, size: number, bytes: Uint8Array, end: boolean }
  return { status: answer.status, headers: answer.headers, size: answer.size, text: new TextDecoder().decode(answer.bytes), end: answer.end }
}

describe('canonical', () => {
  const POINTER = `0x${'0a1b2c3d4e'.repeat(4)}`
  const row = createEthfsRow()
  const { context } = contextOver(useOver().use)

  it('spells a File pointer in its one spelling, upper case included', async () => {
    expect(await row.canonical(context, 'eth', POINTER)).toEqual({ name: POINTER, refusal: null })
    expect(await row.canonical(context, 'eth', `0x${'0A1B2C3D4E'.repeat(4)}`)).toEqual({ name: POINTER, refusal: null })
  })

  it.each(['snake.svg', 'vitalik.eth', POINTER.slice(0, -1), `${POINTER}0`, POINTER.replace('0x', ''), `${POINTER}/index.html`, '', 'x'.repeat(300)])('refuses %s with the form it accepts', async (name) => {
    const answer = await row.canonical(context, 'eth', name) as { name: string | null, refusal: string | null }
    expect(answer.name).toBeNull()
    expect(answer.refusal).toContain('0x and 40 hexadecimal digits')
    expect((answer.refusal ?? '').length).toBeLessThanOrEqual(140)
  })

  it('serves the scheme eth and no other', async () => {
    await expect(row.canonical(context, 'web3', POINTER)).rejects.toMatchObject({ code: 'invalid' })
    await expect(row.mount(context, 'ftp', POINTER, 'p')).rejects.toMatchObject({ code: 'invalid' })
  })

  it('refuses to mount a pointer in a second spelling, since it would be a second origin', async () => {
    const answer = await row.mount(context, 'eth', `0x${'0A1B2C3D4E'.repeat(4)}`, 'p') as Answer
    expect(answer).toMatchObject({ mountId: null, problem: 'refused' })
    expect(answer.detail).toContain('canonical form')
  })
})

describe('the EthFS row', () => {
  it('mounts a file the web uploader stored and serves it as one page, every chunk held against its pointer', async () => {
    const { chain, pointer } = chainWith(encodeUpload(PAGE, 'page.html').content, 20)
    const { answer, row, context } = await mountOver([new FakeNode(chain, true)], pointer)
    expect(answer).toEqual({ mountId: expect.stringMatching(/^[0-9a-f]{32}$/) as string, identity: `ethfs:${pointer.slice(2)}`, problem: null, detail: null })
    expect(await pageOf(row, context, answer.mountId)).toEqual({ status: 200, headers: [{ name: 'content-type', value: 'text/html; charset=utf-8' }], size: PAGE.length, text: new TextDecoder().decode(PAGE), end: true })
  })

  it('reads a gzipped upload, and a file stored as raw text', async () => {
    const gzipped = chainWith(encodeUpload(PAGE, 'page.html', { gzip: true }).content)
    const first = await mountOver([new FakeNode(gzipped.chain, true)], gzipped.pointer)
    expect((await pageOf(first.row, first.context, first.answer.mountId)).text).toBe(new TextDecoder().decode(PAGE))
    const raw = chainWith(PAGE)
    const second = await mountOver([new FakeNode(raw.chain, true)], raw.pointer)
    expect((await pageOf(second.row, second.context, second.answer.mountId)).text).toBe(new TextDecoder().decode(PAGE))
  })

  it('names no type for a file that does not start like a page', async () => {
    const { chain, pointer } = chainWith(encodeBase64(new TextEncoder().encode('{"a":1}')))
    const { answer, row, context } = await mountOver([new FakeNode(chain, true)], pointer)
    expect((await pageOf(row, context, answer.mountId)).headers).toEqual([])
  })

  it('reads every chunk at the one block the nodes reported, and asks for the block once', async () => {
    const { chain, pointer } = chainWith(encodeUpload(PAGE, 'page.html').content, 16)
    const node = new FakeNode(chain, true)
    const { opened } = await mountOver([node], pointer)
    const reads = node.asked.filter((request) => request.fn === 'getCode')
    expect(reads.length).toBeGreaterThan(2)
    expect(reads.every((request) => request.args[1] === '0x1a2b3c')).toBe(true)
    expect(node.asked.filter((request) => request.fn === 'blockNumber')).toHaveLength(1)
    expect(opened).toEqual(['with'])
  })

  it('serves a byte range, and only the page itself', async () => {
    const { chain, pointer } = chainWith(PAGE)
    const { answer, row, context } = await mountOver([new FakeNode(chain, true)], pointer)
    expect(await pageOf(row, context, answer.mountId, '/', 0, 15)).toMatchObject({ status: 200, text: '<!doctype html>', size: PAGE.length, end: false })
    expect(await pageOf(row, context, answer.mountId, '/', 15, 10_000)).toMatchObject({ end: true })
    for (const path of ['/index.html', '/a/b', '/..%2f']) expect(await pageOf(row, context, answer.mountId, path)).toMatchObject({ status: 404, headers: [{ name: 'content-type', value: 'text/plain; charset=utf-8' }] })
  })

  it('refuses a read of a mount it never made, and forgets the oldest mount past its bound', async () => {
    const { chain, pointer } = chainWith(PAGE)
    const row = createEthfsRow({ maxMounts: 2 })
    const { context } = contextOver(useOver(new FakeNode(chain, true)).use)
    await expect(row.read(context, 'nope', '/', '', 0, 10)).rejects.toMatchObject({ code: 'invalid' })
    const ids: string[] = []
    for (let index = 0; index < 3; index++) ids.push(((await row.mount(context, 'eth', pointer, 'p')) as Answer).mountId as string)
    await expect(row.read(context, ids[0], '/', '', 0, 10)).rejects.toMatchObject({ code: 'invalid' })
    expect((await pageOf(row, context, ids[2] as string)).status).toBe(200)
  })

  it('throws, as a node that cannot answer now, when no node is set or every one is down', async () => {
    const empty = new FakeChain()
    const row = createEthfsRow()
    await expect(row.mount(contextOver(useOver().use).context, 'eth', `0x${'11'.repeat(20)}`, 'p')).rejects.toThrow('no Ethereum node is set')
    const down = new FakeNode(empty)
    down.down = true
    await expect(row.mount(contextOver(useOver(down).use).context, 'eth', `0x${'11'.repeat(20)}`, 'p')).rejects.toThrow('the Ethereum read failed')
  })
})

describe('a node that answers wrongly', () => {
  it('has a changed chunk refused as a node\'s lie, and no byte of the file used, when no node that proves its answers can say otherwise', async () => {
    const { chain, pointer } = chainWith(encodeUpload(PAGE, 'page.html').content, 20)
    const node = new FakeNode(chain)
    const chunk = [...chain.codes.keys()].find((address) => address !== pointer) as string
    const tampered = new Uint8Array(chain.codes.get(chunk) as Uint8Array)
    tampered[3] = (tampered[3] as number) ^ 1
    node.lies.set(chunk, tampered)
    const { answer, opened } = await mountOver([node], pointer)
    expect(answer).toMatchObject({ mountId: null, problem: 'unavailable' })
    expect(answer.detail).toContain('not the file\'s own')
    expect(opened).toEqual(['with', 'only'])
  })

  it('reads again from the nodes that prove their answers when an unproven one lied, and serves what they hold', async () => {
    const { chain, pointer } = chainWith(encodeUpload(PAGE, 'page.html').content, 20)
    const liar = new FakeNode(chain)
    liar.lies.set(pointer, new Uint8Array([0, 1, 2, 3]))
    const honest = new FakeNode(chain, true)
    const { answer, row, context, opened } = await mountOver([liar, honest], pointer)
    expect(opened).toEqual(['with', 'only'])
    expect((await pageOf(row, context, answer.mountId)).text).toBe(new TextDecoder().decode(PAGE))
  })

  it('reads again when an unproven node answers code longer than any contract can hold', async () => {
    const { chain, pointer } = chainWith(encodeUpload(PAGE, 'page.html').content, 20)
    const liar = new FakeNode(chain)
    liar.lies.set(pointer, new Uint8Array(0x6002))
    const { answer, row, context } = await mountOver([liar, new FakeNode(chain, true)], pointer)
    expect((await pageOf(row, context, answer.mountId)).text).toBe(new TextDecoder().decode(PAGE))
  })

  it('reads no more when the node that proves its answers says the code is not the file', async () => {
    const { chain, pointer } = chainWith(encodeUpload(PAGE, 'page.html').content)
    chain.codes.set(pointer, new Uint8Array([0, 9, 9]))
    const { answer, opened } = await mountOver([new FakeNode(chain, true)], pointer)
    expect(answer).toMatchObject({ mountId: null, problem: 'unsupported' })
    expect(opened).toEqual(['with'])
  })

  it('accepts a file that takes part of a contract when the nodes prove their answers, and reads again from one that does when the first did not', async () => {
    const chain = new FakeChain()
    const part = chain.addContent(new TextEncoder().encode('0123456789'))
    const pointer = chain.addFile('partial', [{ pointer: part, start: 3, end: 8 }])
    const proven = await mountOver([new FakeNode(chain, true)], pointer)
    expect((await pageOf(proven.row, proven.context, proven.answer.mountId)).text).toBe('23456')
    // What a proof says is true of one block only: no address commits to these bytes, so they are filed under no identity, and named by what they are.
    expect(proven.answer).toMatchObject({ identity: null, version: expect.stringMatching(/^[0-9a-f]{64}$/) as string })
    const unproven = new FakeNode(chain)
    expect(await mountOver([unproven], pointer)).toMatchObject({ answer: { mountId: null, problem: 'unavailable' }, opened: ['with', 'only'] })
    const later = await mountOver([unproven, new FakeNode(chain, true)], pointer)
    expect((await pageOf(later.row, later.context, later.answer.mountId)).text).toBe('23456')
  })

  it('is not found, and no tampering alarm, for an address that holds an ordinary contract', async () => {
    const chain = new FakeChain()
    const pointer = `0x${'55'.repeat(20)}`
    chain.codes.set(pointer, new Uint8Array([0x60, 0x80, 0x60, 0x40, 0x52]))
    expect((await mountOver([new FakeNode(chain, true)], pointer)).answer).toMatchObject({ mountId: null, problem: 'not-found' })
  })
})

describe('a file that is not there', () => {
  const missing = `0x${'77'.repeat(20)}`

  it('is not found when the nodes that prove their answers have no code at the address', async () => {
    const { answer, opened } = await mountOver([new FakeNode(new FakeChain(), true)], missing)
    expect(answer).toMatchObject({ mountId: null, problem: 'not-found' })
    expect(opened).toEqual(['with'])
  })

  it('is asked again of the nodes that prove their answers when an unproven one has none, and found there', async () => {
    const { chain, pointer } = chainWith(PAGE)
    const { answer, row, context } = await mountOver([new FakeNode(chain, false, false), new FakeNode(chain, true)], pointer)
    expect((await pageOf(row, context, answer.mountId)).text).toBe(new TextDecoder().decode(PAGE))
  })

  it('is not found for an unproven "nothing there" once no node that proves its answers can say otherwise, only when one that proves said so', async () => {
    expect((await mountOver([new FakeNode(new FakeChain())], missing)).answer).toMatchObject({ problem: 'not-found' })
    expect((await mountOver([new FakeNode(new FakeChain()), new FakeNode(new FakeChain(), true)], missing)).answer).toMatchObject({ problem: 'not-found' })
  })
})

describe('a file this build does not read', () => {
  it('refuses a file whose stored text inflates past the bound, without inflating it', async () => {
    const bomb = encodeUpload(new Uint8Array(8 * 1024 * 1024), 'zeros.bin', { gzip: true }).content
    const { chain, pointer } = chainWith(bomb, 24_000)
    expect((await mountOver([new FakeNode(chain, true)], pointer, { limits: { maxDecodedBytes: 1024 * 1024 } })).answer).toMatchObject({ mountId: null, problem: 'unsupported' })
  })

  it('refuses a gzip member that does not end where it should', async () => {
    const bytes = Buffer.from(new TextDecoder().decode(encodeUpload(PAGE, 'page.html', { gzip: true }).content), 'base64')
    const { chain, pointer } = chainWith(encodeBase64(new Uint8Array([...bytes, 0, 0, 0])))
    expect((await mountOver([new FakeNode(chain, true)], pointer)).answer).toMatchObject({ problem: 'unsupported' })
  })

  it('refuses a file over the size bound before asking for its chunks', async () => {
    const { chain, pointer } = chainWith(new TextEncoder().encode('x'.repeat(5000)), 1000)
    const node = new FakeNode(chain, true)
    expect((await mountOver([node], pointer, { limits: { maxFileBytes: 4000 } })).answer).toMatchObject({ problem: 'unsupported' })
    expect(node.asked.filter((request) => request.fn === 'getCode')).toHaveLength(1)
  })

  it('keeps a detail within the bound a mount answer allows', async () => {
    const { chain, pointer } = chainWith(new TextEncoder().encode('x'.repeat(5000)), 1000)
    const { answer } = await mountOver([new FakeNode(chain, true)], pointer, { limits: { maxFileBytes: 4000 } })
    expect((answer.detail ?? '').length).toBeLessThanOrEqual(140)
  })
})

describe('a mount that is cancelled', () => {
  it('stops with the reason of the signal', async () => {
    const { chain, pointer } = chainWith(PAGE)
    const controller = new AbortController()
    controller.abort(new Error('cancelled'))
    await expect(mountOver([new FakeNode(chain, true)], pointer, undefined, controller.signal)).rejects.toThrow('cancelled')
  })
})

/** The chunks a stored file is read in (every contract but the File's own) and the content bytes they hold. */
function chunksOf (chain: FakeChain, pointer: string): { readonly chunks: number, readonly bytes: number } {
  const held = [...chain.codes].filter(([address]) => address !== pointer)
  return { chunks: held.length, bytes: held.reduce((sum, [, code]) => sum + code.length - 1, 0) }
}

/** A clock that moves a whole interval at each reading, so every chunk says its count. */
const steady = (): (() => number) => { let clock = 0; return () => (clock += REPORT_INTERVAL_MS) }

describe('an EthFS load that is watched', () => {
  it('says it asks the Ethereum node, then how many chunks it reads, the chunks read with the bytes and the fraction done, and last that they are checked', async () => {
    const { chain, pointer } = chainWith(encodeUpload(PAGE, 'page.html').content, 20)
    const { chunks, bytes } = chunksOf(chain, pointer)
    const { said } = await mountOver([new FakeNode(chain, true)], pointer, { now: steady() })
    expect(chunks).toBeGreaterThan(2)
    expect(said[0]).toEqual({ line: 'Asking your Ethereum node for the file', fraction: undefined })
    expect(said[1]).toEqual({ line: `Reading ${String(chunks)} chunks from your Ethereum node`, fraction: 0 })
    const arriving = said.slice(2, -1)
    expect(arriving).toHaveLength(chunks)
    for (const [index, each] of arriving.entries()) {
      expect(each.fraction).toBeCloseTo((index + 1) / chunks)
      expect(each.line).toMatch(new RegExp(`^your Ethereum node: .+, ${String(index + 1)} of ${String(chunks)} chunks read$`))
    }
    expect(said.at(-1)).toEqual({ line: `your Ethereum node: ${bytesText(bytes)}, ${String(chunks)} of ${String(chunks)} chunks checked`, fraction: 1 })
  })

  it('says a one-chunk file in the singular', async () => {
    const { chain, pointer } = chainWith(PAGE)
    const { said } = await mountOver([new FakeNode(chain, true)], pointer, { now: steady() })
    expect(said.map((each) => each.line)).toEqual([
      'Asking your Ethereum node for the file',
      'Reading 1 chunk from your Ethereum node',
      `your Ethereum node: ${bytesText(PAGE.length)}, 1 of 1 chunk read`,
      `your Ethereum node: ${bytesText(PAGE.length)}, 1 of 1 chunk checked`
    ])
  })

  it('says the same count on the page\'s read, once, and nothing for a later slice or a path that is not the file', async () => {
    const { chain, pointer } = chainWith(encodeUpload(PAGE, 'page.html').content, 20)
    const { chunks, bytes } = chunksOf(chain, pointer)
    const { answer, row, context, said } = await mountOver([new FakeNode(chain, true)], pointer, { now: steady() })
    const told = said.length
    await pageOf(row, context, answer.mountId, '/', 0, 10)
    expect(said.slice(told)).toEqual([{ line: `your Ethereum node: ${bytesText(bytes)}, ${String(chunks)} of ${String(chunks)} chunks checked`, fraction: 1 }])
    await pageOf(row, context, answer.mountId, '/', 10, 10)
    await pageOf(row, context, answer.mountId, '/a/b')
    expect(said).toHaveLength(told + 1)
  })

  it('names the nodes that prove their answers when it asks again, and counts only that read\'s chunks', async () => {
    const { chain, pointer } = chainWith(encodeUpload(PAGE, 'page.html').content, 20)
    const { chunks } = chunksOf(chain, pointer)
    const chunk = [...chain.codes.keys()].find((address) => address !== pointer) as string
    const tampered = new Uint8Array(chain.codes.get(chunk) as Uint8Array)
    tampered[3] = (tampered[3] as number) ^ 1
    const liar = new FakeNode(chain)
    liar.lies.set(chunk, tampered)
    const { said } = await mountOver([liar, new FakeNode(chain, true)], pointer, { now: steady() })
    const lines = said.map((each) => each.line)
    const again = lines.indexOf('Asking the Ethereum nodes that prove their answers for the file')
    expect(lines[0]).toBe('Asking your Ethereum node for the file')
    expect(again).toBeGreaterThan(0)
    expect(lines.at(-1)).toMatch(new RegExp(`, ${String(chunks)} of ${String(chunks)} chunks checked$`))
    expect(said.every((each) => each.fraction === undefined || (each.fraction >= 0 && each.fraction <= 1))).toBe(true)
  })

  it('says nothing more once the mount has failed', async () => {
    const { said } = await mountOver([new FakeNode(new FakeChain(), true)], `0x${'11'.repeat(20)}`, { now: steady() })
    const told = said.length
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(said).toHaveLength(told)
  })
})
