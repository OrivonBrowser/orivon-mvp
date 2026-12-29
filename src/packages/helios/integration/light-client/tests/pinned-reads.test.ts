import { describe, expect, it } from 'vitest'
import type { WebFetch } from '../../../../../protocols/verifier-host/egress.js'
import { pinnedReads } from '../pinned-reads.js'

const HASH = `0x${'ab'.repeat(32)}`
const OTHER_HASH = `0x${'cd'.repeat(32)}`
const ACCOUNT = `0x${'11'.repeat(20)}`

const body = (id: number, method: string, params: unknown[]): string => JSON.stringify({ jsonrpc: '2.0', id, method, params })
const proof = (id: number, hash = HASH): string => body(id, 'eth_getProof', [ACCOUNT, [], { blockHash: hash }])
const code = (id: number, hash = HASH): string => body(id, 'eth_getCode', [ACCOUNT, { blockHash: hash }])
const post = (text: string, signal?: AbortSignal): RequestInit => ({ method: 'POST', body: text, ...(signal === undefined ? {} : { signal }) })

const textOf = (body: unknown): string => typeof body === 'string' ? body : body instanceof ArrayBuffer || ArrayBuffer.isView(body) ? new TextDecoder().decode(body) : ''
const idOf = (text: string): unknown => { try { return (JSON.parse(text) as { id?: unknown }).id ?? 0 } catch { return 0 } }

/** A server that answers every request with its method and how many it has been asked, and holds the answer back until released when asked to. */
function server (options: { hold?: boolean, answer?: (text: string, asked: number) => Response } = {}) {
  const asked: string[] = []
  const releases: (() => void)[] = []
  const signals: AbortSignal[] = []
  const fetch: WebFetch = async (_url, init) => {
    const text = textOf(init?.body)
    asked.push(text)
    if (init?.signal != null) signals.push(init.signal)
    if (options.hold === true) {
      await new Promise<void>((resolve, reject) => {
        releases.push(resolve)
        init?.signal?.addEventListener('abort', () => { reject(init.signal?.reason) }, { once: true })
      })
    }
    return options.answer?.(text, asked.length) ?? new Response(JSON.stringify({ jsonrpc: '2.0', id: idOf(text), result: `answer ${String(asked.length)}` }))
  }
  return { fetch, asked, signals, release: () => { for (const release of releases.splice(0)) release() } }
}

const resultOf = async (response: Response): Promise<unknown> => await response.json()

describe('pinnedReads', () => {
  it('asks the servers once for a request that names a block by its hash, and answers the same request again from what it kept, with its own id', async () => {
    const s = server()
    const send = pinnedReads().wrap(s.fetch)
    expect(await resultOf(await send('lane', post(proof(1))))).toEqual({ jsonrpc: '2.0', id: 1, result: 'answer 1' })
    expect(await resultOf(await send('lane', post(proof(7))))).toEqual({ jsonrpc: '2.0', id: 7, result: 'answer 1' })
    expect(s.asked).toHaveLength(1)
  })

  it('keeps the proof, the code and the access list apart, and one block from another', async () => {
    const s = server()
    const send = pinnedReads().wrap(s.fetch)
    const list = body(3, 'eth_createAccessList', [{ to: ACCOUNT, data: '0x01' }, { blockHash: HASH }])
    for (const text of [proof(1), code(2), list, proof(4, OTHER_HASH), code(5, OTHER_HASH)]) await send('lane', post(text))
    expect(s.asked).toHaveLength(5)
    for (const text of [proof(6), code(7), list, proof(9, OTHER_HASH)]) await send('lane', post(text))
    expect(s.asked).toHaveLength(5)
  })

  it('lets a request through that no block hash fixes: a tag, a number, another method, a batch or a body that is not JSON', async () => {
    const s = server({ answer: () => new Response('{"jsonrpc":"2.0","id":1,"result":"x"}') })
    const send = pinnedReads().wrap(s.fetch)
    const unfixed = [
      body(1, 'eth_getProof', [ACCOUNT, [], 'latest']), body(1, 'eth_getCode', [ACCOUNT, '0x10']), body(1, 'eth_getBalance', [ACCOUNT, { blockHash: HASH }]),
      JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'eth_getCode', params: [ACCOUNT, { blockHash: HASH }] }]), 'not json'
    ]
    for (const text of unfixed) { await send('lane', post(text)); await send('lane', post(text)) }
    expect(s.asked).toHaveLength(unfixed.length * 2)
  })

  it('reads a body that arrives as bytes, as Helios sends it', async () => {
    const s = server()
    const send = pinnedReads().wrap(s.fetch)
    const bytes = new TextEncoder().encode(proof(1))
    await send('lane', { method: 'POST', body: bytes.buffer as ArrayBuffer })
    await send('lane', { method: 'POST', body: bytes })
    expect(s.asked).toHaveLength(1)
  })

  it('asks once for requests made while the first is still out, and answers each with its own id', async () => {
    const s = server({ hold: true })
    const send = pinnedReads().wrap(s.fetch)
    const answers = [send('lane', post(proof(1))), send('lane', post(proof(2))), send('lane', post(proof(3)))]
    await new Promise((resolve) => setTimeout(resolve, 5))
    s.release()
    expect((await Promise.all(answers.map(async (one) => await resultOf(await one)))).map((one) => (one as { id: number }).id)).toEqual([1, 2, 3])
    expect(s.asked).toHaveLength(1)
  })

  it('keeps no failure: an error answer and a refusal are each given to everyone waiting and asked again next time', async () => {
    const answers = [
      () => new Response('{"jsonrpc":"2.0","id":1,"error":{"code":-32602,"message":"too old"}}'),
      () => new Response('slow down', { status: 429, headers: { 'retry-after': '3' } }),
      () => new Response('{"jsonrpc":"2.0","id":1,"result":"fine"}')
    ]
    const s = server({ answer: (_text, asked) => (answers[asked - 1] as () => Response)() })
    const send = pinnedReads().wrap(s.fetch)
    expect(await resultOf(await send('lane', post(proof(1))))).toMatchObject({ error: { code: -32602 } })
    const limited = await send('lane', post(proof(1)))
    expect([limited.status, limited.headers.get('retry-after'), await limited.text()]).toEqual([429, '3', 'slow down'])
    expect(await resultOf(await send('lane', post(proof(1))))).toMatchObject({ result: 'fine' })
    expect(await resultOf(await send('lane', post(proof(1))))).toMatchObject({ result: 'fine' })
    expect(s.asked).toHaveLength(3)
  })

  it('passes on a servers-unreachable failure to everyone waiting, and asks again next time', async () => {
    let calls = 0
    const send = pinnedReads().wrap(async (_url, init) => {
      calls++
      if (calls === 1) throw new Error('connect ECONNREFUSED')
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: idOf(textOf(init?.body)), result: 'back' }))
    })
    const first = [send('lane', post(proof(1))), send('lane', post(proof(2)))]
    await expect(first[0]).rejects.toThrow('ECONNREFUSED')
    await expect(first[1]).rejects.toThrow('ECONNREFUSED')
    expect(await resultOf(await send('lane', post(proof(3))))).toMatchObject({ id: 3, result: 'back' })
  })

  it('forgets what it kept when told to, and asks again', async () => {
    const s = server()
    const reads = pinnedReads()
    const send = reads.wrap(s.fetch)
    await send('lane', post(proof(1)))
    reads.forget()
    await send('lane', post(proof(2)))
    expect(s.asked).toHaveLength(2)
  })

  it('leaves a request that is still out to those waiting on it when told to forget, and asks again for the next', async () => {
    const s = server({ hold: true })
    const reads = pinnedReads()
    const send = reads.wrap(s.fetch)
    const before = send('lane', post(proof(1)))
    await new Promise((resolve) => setTimeout(resolve, 5))
    reads.forget()
    const after = send('lane', post(proof(2)))
    await new Promise((resolve) => setTimeout(resolve, 5))
    s.release()
    expect(await resultOf(await before)).toMatchObject({ id: 1 })
    expect(await resultOf(await after)).toMatchObject({ id: 2 })
    expect(s.asked).toHaveLength(2)
  })

  it('keeps an answer for its time only', async () => {
    const s = server()
    let at = 0
    const send = pinnedReads({ ttlMs: 1000 }, () => at).wrap(s.fetch)
    await send('lane', post(proof(1)))
    at = 999
    await send('lane', post(proof(2)))
    expect(s.asked).toHaveLength(1)
    at = 1001
    await send('lane', post(proof(3)))
    expect(s.asked).toHaveLength(2)
  })

  it('keeps no more than its entries, the one asked longest ago going first', async () => {
    const s = server()
    const send = pinnedReads({ entries: 2 }).wrap(s.fetch)
    await send('lane', post(proof(1, `0x${'01'.repeat(32)}`)))
    await send('lane', post(proof(2, `0x${'02'.repeat(32)}`)))
    await send('lane', post(proof(3, `0x${'01'.repeat(32)}`)))
    await send('lane', post(proof(4, `0x${'03'.repeat(32)}`)))
    expect(s.asked).toHaveLength(3)
    await send('lane', post(proof(5, `0x${'01'.repeat(32)}`)))
    expect(s.asked).toHaveLength(3)
    await send('lane', post(proof(6, `0x${'02'.repeat(32)}`)))
    expect(s.asked).toHaveLength(4)
  })

  it('keeps no more text than it is given room for', async () => {
    const s = server({ answer: (text) => new Response(JSON.stringify({ jsonrpc: '2.0', id: idOf(text), result: '0x'.padEnd(600, 'a') })) })
    const send = pinnedReads({ bytes: 1000 }).wrap(s.fetch)
    await send('lane', post(proof(1, `0x${'01'.repeat(32)}`)))
    await send('lane', post(proof(2, `0x${'02'.repeat(32)}`)))
    await send('lane', post(proof(3, `0x${'01'.repeat(32)}`)))
    expect(s.asked).toHaveLength(3)
  })

  it('lets one of several waiters stop waiting without ending the request for the others, and ends it when the last stops', async () => {
    const s = server({ hold: true })
    const send = pinnedReads().wrap(s.fetch)
    const first = new AbortController()
    const second = new AbortController()
    const a = send('lane', post(proof(1), first.signal))
    const b = send('lane', post(proof(2), second.signal))
    const c = send('lane', post(proof(3)))
    await new Promise((resolve) => setTimeout(resolve, 5))
    first.abort(new Error('gone'))
    await expect(a).rejects.toThrow('gone')
    expect(s.signals[0]?.aborted).toBe(false)
    s.release()
    expect(await resultOf(await b)).toMatchObject({ id: 2 })
    expect(await resultOf(await c)).toMatchObject({ id: 3 })

    const lone = server({ hold: true })
    const sendLone = pinnedReads().wrap(lone.fetch)
    const only = new AbortController()
    const waiting = sendLone('lane', post(proof(1), only.signal))
    await new Promise((resolve) => setTimeout(resolve, 5))
    only.abort(new Error('closed'))
    await expect(waiting).rejects.toThrow('closed')
    expect(lone.signals[0]?.aborted).toBe(true)
    // the cancelled request left nothing behind: the next one asks again
    const again = sendLone('lane', post(proof(2)))
    await new Promise((resolve) => setTimeout(resolve, 5))
    lone.release()
    expect(await resultOf(await again)).toMatchObject({ id: 2 })
    expect(lone.asked).toHaveLength(2)
  })
})
