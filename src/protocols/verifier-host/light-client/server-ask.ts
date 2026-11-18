// One `eth_getLogs` sent to the execution servers through the failover, outside Helios: the host's way to learn which blocks of a wide range hold a log before it
// asks the client to check any (log-reads.ts). The answer is never handed to a page, since nothing here checks it.

import { retryAfterMs } from '../../gateways/gateway-health.js'
import { sleepOrAbort } from '../../resolution/timing.js'
import type { WebFetch } from '../egress.js'
import { isRateLimit } from './rpc-failover.js'

/** The provider method that carries it; `light-client.ts` answers it once the client is synced, and no page can send it (`eth-rpc-params.ts` names the methods a page may). */
export const ASK_LOGS_METHOD = 'orivon_askServersForLogs'

/** How long a request waits before asking again of servers that rate limited it and named no time. */
const RATE_LIMIT_PAUSE_MS = 1_000

/** What a server's answer said, in words that carry nothing the server said: it may quote an address. */
function refused (what: string): Error {
  return new Error(`the execution servers gave no list of logs: ${what}`)
}

/**
 * The list of logs the servers give for `filter`, as they gave it. `viaExecution` is the light client's failover, so the pacing, the cooldowns and the waits for a rate limit apply to this
 * request as to the client's own; a failover that ends with no usable answer returns the last one it saw, which is read here for what it is: a status or a JSON-RPC error.
 * A rate limit that outlasts the failover's patience is back-pressure and not an answer: the request is made again, after the pause the server named, for as long as `signal` allows
 * (without a signal, nothing would end the wait, so it is no list). A refusal that would be the same each time is no list, at once.
 */
export async function askServersForLogs (viaExecution: WebFetch, url: string, filter: unknown, signal: AbortSignal | undefined): Promise<unknown[]> {
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getLogs', params: [filter] })
  for (;;) {
    const response = await viaExecution(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body, ...(signal !== undefined && { signal }) })
    if (signal === undefined || signal.aborted || !isRateLimit(response)) return await listOf(response)
    await sleepOrAbort(retryAfterMs(response.headers.get('retry-after'), Date.now()) ?? RATE_LIMIT_PAUSE_MS, signal)
    signal.throwIfAborted()
  }
}

/** The list a server's answer holds, or why it holds none. */
async function listOf (response: Response): Promise<unknown[]> {
  if (!response.ok) throw refused(`answered ${String(response.status)}`)
  let parsed: unknown
  try {
    parsed = JSON.parse(await response.text())
  } catch {
    throw refused('not JSON-RPC')
  }
  if (typeof parsed !== 'object' || parsed === null) throw refused('not JSON-RPC')
  const { result, error } = parsed as { result?: unknown, error?: unknown }
  if (error !== undefined && error !== null) throw refused('a JSON-RPC error')
  if (!Array.isArray(result)) throw refused('not a list')
  return result
}
