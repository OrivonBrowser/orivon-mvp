import { describe, expect, it } from 'vitest'
import { readBalances, throughRouter, throughServer } from '../swarm-storage-chain.js'
import type { Ask } from '../swarm-storage-chain.js'
import { NODE_CHAIN_PRINCIPAL } from '../node-chain-answerer.js'

const ADDRESS = `0x${'ab'.repeat(20)}`
const request = (method: string, params: unknown[]): string => JSON.stringify({ jsonrpc: '2.0', id: 7, method, params })

describe('the balances', () => {
  it('are the two quantities the chain answers, as numbers', async () => {
    const ask: Ask = async (body) => JSON.stringify({ jsonrpc: '2.0', id: 1, result: (JSON.parse(body) as { method: string }).method === 'eth_getBalance' ? '0x10' : '0x0000000000000000000000000000000000000000000000000000000000000020' })
    expect(await readBalances(ask, ADDRESS)).toEqual({ xdai: 16n, xbzz: 32n })
  })

  it('are not read from an answer that is not a quantity: an error, a missing result, text or something too wide', async () => {
    for (const answer of [{ error: { code: -1 } }, {}, { result: 'soon' }, { result: 5 }, { result: `0x${'f'.repeat(65)}` }, { result: '0x' }]) {
      await expect(readBalances(async () => JSON.stringify({ jsonrpc: '2.0', id: 1, ...answer }), ADDRESS), JSON.stringify(answer)).rejects.toThrow()
    }
    await expect(readBalances(async () => '[]', ADDRESS)).rejects.toThrow()
  })
})

describe('the chain through the standards', () => {
  it('asks GNOSIS_NET_0_1 as the browser, once for each read, and answers in JSON-RPC', async () => {
    const calls: Array<{ principal: string, code: string, fn: string, args: unknown[], background: boolean | undefined }> = []
    const ask = throughRouter(() => ({
      callInternal: async (principal: string, code: string, fn: string, args: readonly unknown[], options?: { background?: boolean }) => {
        calls.push({ principal, code, fn, args: [...args], background: options?.background })
        return '0xff'
      }
    }) as never)
    expect(JSON.parse(await ask(request('eth_getBalance', [ADDRESS, 'latest'])))).toEqual({ jsonrpc: '2.0', id: 7, result: '0xff' })
    expect(calls).toEqual([{ principal: NODE_CHAIN_PRINCIPAL, code: 'GNOSIS_NET_0_1', fn: 'getBalance', args: [ADDRESS, 'latest'], background: true }])
  })

  it('answers an error, never a result, when nothing answers for the chain or the call fails', async () => {
    const none = throughRouter(() => undefined)
    expect(JSON.parse(await none(request('eth_getBalance', [ADDRESS])))).toMatchObject({ error: { code: -32002 } })
    const broken = throughRouter(() => ({ callInternal: async () => { throw Object.assign(new Error('x'), { code: 'timeout' }) } }) as never)
    expect(JSON.parse(await broken(request('eth_getBalance', [ADDRESS])))).toMatchObject({ error: { code: -32002 } })
  })

  it('does not send a transaction: a method it does not read is the router\'s function of the same name, so only the two reads are asked', async () => {
    const seen: string[] = []
    const ask = throughRouter(() => ({ callInternal: async (_p: string, _c: string, fn: string) => { seen.push(fn); return '0x1' } }) as never)
    await ask(request('eth_getBalance', [ADDRESS]))
    await ask(request('eth_call', [{ to: ADDRESS, data: '0x' }, 'latest'])).catch(() => undefined)
    expect(seen.every((fn) => fn === 'getBalance' || fn === 'call')).toBe(true)
  })
})

describe('a test build\'s chain', () => {
  it('posts the request to the server it names and returns the text it answers', async () => {
    const seen: Array<{ url: string, method: string | undefined, body: string | undefined }> = []
    const ask = throughServer(async (url, init) => { seen.push({ url, method: init?.method, body: init?.body }); return new Response('{"result":"0x1"}') }, 'http://127.0.0.1:20002')
    expect(await ask('{"a":1}')).toBe('{"result":"0x1"}')
    expect(seen).toEqual([{ url: 'http://127.0.0.1:20002', method: 'POST', body: '{"a":1}' }])
  })
})
