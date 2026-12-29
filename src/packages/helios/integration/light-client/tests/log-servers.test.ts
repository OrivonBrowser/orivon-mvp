import { describe, expect, it } from 'vitest'
import type { WebFetch } from '../../../../../protocols/verifier-host/egress.js'
import { asksForLogs, logsApart } from '../log-servers.js'
import { failoverRpc } from '../rpc-failover.js'

const LANE = 'https://direct-execution.orivon.invalid'
const PROVES = 'https://proves.example'
const HISTORY = 'https://history.example'

const call = (method: string): string => JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: [] })
const bytes = (text: string): ArrayBuffer => new TextEncoder().encode(text).buffer as ArrayBuffer

/** Servers that answer each method or refuse it, and what each was asked. */
function servers (gives: Readonly<Record<string, readonly string[]>>): { readonly fetch: WebFetch, readonly asked: string[] } {
  const asked: string[] = []
  return {
    asked,
    fetch: async (url, init) => {
      const origin = new URL(url).origin
      const text = typeof init?.body === 'string' ? init.body : new TextDecoder().decode(init?.body as ArrayBuffer)
      const { method } = JSON.parse(text) as { method: string }
      asked.push(`${origin} ${method}`)
      return gives[origin]?.includes(method) === true ? new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: [] })) : new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'method not available' } }))
    }
  }
}

describe('asksForLogs', () => {
  it('is so for logs and a transaction by its hash, as text or as bytes, and for nothing else', () => {
    expect(['eth_getLogs', 'eth_getTransactionByHash'].map((method) => asksForLogs(call(method)))).toEqual([true, true])
    expect(asksForLogs(bytes(call('eth_getLogs')))).toBe(true)
    expect(['eth_getProof', 'eth_getBlockByNumber'].map((method) => asksForLogs(call(method)))).toEqual([false, false])
    expect([undefined, 'not JSON', 'null', `[${call('eth_getLogs')}]`].map(asksForLogs)).toEqual([false, false, false, false])
  })
})

describe('logsApart', () => {
  const lane = (fetch: WebFetch, logRpcs: readonly string[] = [HISTORY]): WebFetch => logsApart(failoverRpc([PROVES], fetch), logRpcs, [PROVES], (all) => failoverRpc(all, fetch))

  it('asks the servers for logs first for logs, and never for a proof', async () => {
    const { fetch, asked } = servers({ [PROVES]: ['eth_getProof'], [HISTORY]: ['eth_getLogs'] })
    const send = lane(fetch)
    expect((await send(LANE, { method: 'POST', body: bytes(call('eth_getLogs')) })).ok).toBe(true)
    expect((await send(LANE, { method: 'POST', body: bytes(call('eth_getProof')) })).ok).toBe(true)
    expect(asked).toEqual([`${HISTORY} eth_getLogs`, `${PROVES} eth_getProof`])
  })

  it('asks the other servers for logs when those give none', async () => {
    const { fetch, asked } = servers({ [PROVES]: ['eth_getLogs'] })
    const answer = await lane(fetch)(LANE, { method: 'POST', body: call('eth_getLogs') })
    expect(await answer.json()).toEqual({ jsonrpc: '2.0', id: 1, result: [] })
    expect(asked).toEqual([`${HISTORY} eth_getLogs`, `${PROVES} eth_getLogs`])
  })

  it('asks only the servers of the person when none is named for logs', async () => {
    const { fetch, asked } = servers({ [PROVES]: ['eth_getLogs'] })
    await lane(fetch, [])(LANE, { method: 'POST', body: call('eth_getLogs') })
    expect(asked).toEqual([`${PROVES} eth_getLogs`])
  })
})
