import { describe, expect, it } from 'vitest'
import { keccak256 } from 'viem'
import type { Hex } from 'viem'
import { ResolutionError } from '../../../resolution/records.js'
import { SendFailure, createSingleSend } from '../single-send.js'

const A = 'https://a.rpc'
const B = 'https://b.rpc'
const RAW: Hex = `0x02${'ab'.repeat(40)}`
const HASH = keccak256(RAW)
const OTHER_HASH = `0x${'12'.repeat(32)}`

interface Post { readonly url: string, readonly method: string, readonly params: unknown[] }
type Answer = (post: Post) => Response | Promise<Response>

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status })
const accepted = (hash: string = HASH): Response => json({ jsonrpc: '2.0', id: 1, result: hash })
const refusedWith = (message: string, code = -32000): Response => json({ jsonrpc: '2.0', id: 1, error: { code, message } })

/** A fetch that records every POST and answers by endpoint, a receipt lookup apart from the send. */
function network (answers: Record<string, Answer>): { fetch: (url: string, init?: RequestInit) => Promise<Response>, posts: Post[], sends: () => Post[] } {
  const posts: Post[] = []
  return {
    posts,
    sends: () => posts.filter((post) => post.method === 'eth_sendRawTransaction'),
    fetch: async (url, init) => {
      const body = JSON.parse(String(init?.body)) as { method: string, params: unknown[] }
      const post = { url, method: body.method, params: body.params }
      posts.push(post)
      const answer = answers[url]
      if (answer === undefined) throw Object.assign(new Error(`connect ECONNREFUSED ${url}`), { code: 'ECONNREFUSED' })
      return await answer(post)
    }
  }
}

async function failureOf (promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return error
  }
  throw new Error('expected the send to fail')
}

describe('createSingleSend', () => {
  it('posts the raw transaction once, to the first server, and answers the hash of the transaction', async () => {
    const net = network({ [A]: () => accepted(), [B]: () => accepted() })
    const sender = createSingleSend(() => [A, B], net.fetch)
    expect(await sender.send(RAW)).toBe(HASH)
    expect(net.posts).toEqual([{ url: A, method: 'eth_sendRawTransaction', params: [RAW] }])
  })

  it('answers the hash of the transaction whatever hash the server gave', async () => {
    const net = network({ [A]: () => accepted(OTHER_HASH) })
    expect(await createSingleSend(() => [A], net.fetch).send(RAW)).toBe(HASH)
  })

  it('sends to the first server that answered within the last minute, and to the first of the list when none did', async () => {
    let time = 1_000_000
    const net = network({ [A]: () => accepted(), [B]: () => accepted() })
    const sender = createSingleSend(() => [A, B], net.fetch, () => time)
    await sender.send(RAW)
    time += 1_000
    sender.heard(A, 'did not answer in time')
    sender.heard(B, undefined)
    await sender.send(RAW)
    time += 61_000
    await sender.send(RAW)
    expect(net.sends().map((post) => post.url)).toEqual([A, B, A])
  })

  it('skips a server whose last outcome was a failure, and one that answered a minute ago is not a healthy one', async () => {
    let time = 1_000_000
    const net = network({ [A]: () => accepted(), [B]: () => accepted() })
    const sender = createSingleSend(() => [A, B], net.fetch, () => time)
    sender.heard(A, undefined)
    sender.heard(B, undefined)
    sender.heard(A, 'answered 503')
    await sender.send(RAW)
    expect(net.sends().map((post) => post.url)).toEqual([B])
  })

  it('treats an already known transaction as sent, with the hash, and asks nothing more', async () => {
    for (const message of ['already known', 'known transaction: 0xabc', 'ALREADY_EXISTS: already known', 'Transaction with the same hash was already imported.']) {
      const net = network({ [A]: () => refusedWith(message), [B]: () => accepted() })
      expect(await createSingleSend(() => [A, B], net.fetch).send(RAW)).toBe(HASH)
      expect(net.posts).toHaveLength(1)
    }
  })

  it('checks a nonce too low against the receipt of the transaction, at the same server: mined is sent', async () => {
    const net = network({ [A]: (post) => post.method === 'eth_getTransactionReceipt' ? json({ result: { transactionHash: HASH, status: '0x1' } }) : refusedWith('nonce too low: next nonce 7, tx nonce 6'), [B]: () => accepted() })
    expect(await createSingleSend(() => [A, B], net.fetch).send(RAW)).toBe(HASH)
    expect(net.posts).toEqual([{ url: A, method: 'eth_sendRawTransaction', params: [RAW] }, { url: A, method: 'eth_getTransactionReceipt', params: [HASH] }])
  })

  it('refuses a nonce too low that has no receipt, because another transaction used the nonce', async () => {
    const net = network({ [A]: (post) => post.method === 'eth_getTransactionReceipt' ? json({ result: null }) : refusedWith('nonce too low'), [B]: () => accepted() })
    const error = await failureOf(createSingleSend(() => [A, B], net.fetch).send(RAW))
    expect(error).toBeInstanceOf(SendFailure)
    expect(error).toMatchObject({ outcome: 'rejected' })
    expect(net.sends()).toHaveLength(1)
    expect(net.posts.some((post) => post.url === B)).toBe(false)
  })

  it('cannot say whether a transaction was mined when the receipt lookup fails', async () => {
    const net = network({ [A]: (post) => post.method === 'eth_getTransactionReceipt' ? new Response('busy', { status: 503 }) : refusedWith('nonce too low') })
    expect(await failureOf(createSingleSend(() => [A], net.fetch).send(RAW))).toMatchObject({ outcome: 'undetermined' })
  })

  it('reports an error of the server to the caller as one word for why, never the server\'s own text, and sends nowhere else', async () => {
    const net = network({ [A]: () => refusedWith('insufficient funds for gas * price + value: balance 0x0C8B0442753E888B6261Bc94a02CEFEd4c56b90c', -32000), [B]: () => accepted() })
    const error = await failureOf(createSingleSend(() => [A, B], net.fetch).send(RAW))
    expect(error).toMatchObject({ outcome: 'rejected', reason: 'insufficient-funds', message: 'the server refused the transaction: insufficient-funds (code -32000)' })
    expect((error as Error).message).not.toMatch(/gas \* price|balance|0x/)
    expect(net.posts).toHaveLength(1)
  })

  it('names the reason of a refusal that is a server\'s fee or quota, and of one that no word of the list says', async () => {
    const reasons: Array<[string, string]> = [['transaction underpriced', 'underpriced'], ['max fee per gas less than block base fee', 'fee-below-base'], ['invalid chain id for signer: have 5 want 1', 'chain-id'], ['nobody has ever said this', 'other']]
    for (const [message, reason] of reasons) {
      const net = network({ [A]: () => refusedWith(message) })
      expect(await failureOf(createSingleSend(() => [A], net.fetch).send(RAW))).toMatchObject({ outcome: 'rejected', reason })
    }
  })

  it('names a nonce that another transaction used', async () => {
    const net = network({ [A]: (post) => post.method === 'eth_getTransactionReceipt' ? json({ result: null }) : refusedWith('nonce too low') })
    expect(await failureOf(createSingleSend(() => [A], net.fetch).send(RAW))).toMatchObject({ outcome: 'rejected', reason: 'nonce-used', message: 'the server refused the transaction: nonce-used' })
  })

  it('reads a server too busy to answer (429) as a refusal of the server, with nothing taken', async () => {
    const net = network({ [A]: () => new Response('slow down', { status: 429 }) })
    expect(await failureOf(createSingleSend(() => [A], net.fetch).send(RAW))).toMatchObject({ outcome: 'rejected', reason: 'rate-limited', message: 'the server refused the transaction: rate-limited' })
  })

  it('reports a connection that failed, a status, and an answer that is no hash as undetermined, and sends nowhere else', async () => {
    const dead = network({ [B]: () => accepted() })
    expect(await failureOf(createSingleSend(() => [A, B], dead.fetch).send(RAW))).toMatchObject({ outcome: 'undetermined' })
    expect(dead.posts).toHaveLength(1)
    for (const answer of [() => new Response('busy', { status: 503 }), () => new Response('<html>'), () => json({ result: 'ok' }), () => json({ result: null }), () => json([1])]) {
      const net = network({ [A]: answer, [B]: () => accepted() })
      expect(await failureOf(createSingleSend(() => [A, B], net.fetch).send(RAW))).toMatchObject({ outcome: 'undetermined' })
      expect(net.posts).toHaveLength(1)
    }
  })

  it('says nothing was sent when there is no server to send to', async () => {
    const net = network({})
    const error = await failureOf(createSingleSend(() => [], net.fetch).send(RAW))
    expect(error).toBeInstanceOf(ResolutionError)
    expect(error).toMatchObject({ failure: 'unavailable' })
    expect(net.posts).toEqual([])
  })

  it('never puts a server address in what it says', async () => {
    const net = network({})
    const error = await failureOf(createSingleSend(() => ['https://a.rpc/v3/secret-key'], net.fetch).send(RAW))
    expect((error as Error).message).not.toMatch(/secret-key|a\.rpc/)
  })
})
