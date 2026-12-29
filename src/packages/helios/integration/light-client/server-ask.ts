// One request sent to the execution servers through the failover, outside Helios, whose answer the client has no way to check: `eth_getLogs`, the host's way to learn which blocks of a wide range hold a log
// before it asks the client to check any (log-reads.ts), and `eth_feeHistory`, which Helios has no case for. A page is never handed the log list, and a fee history is handed only as the fee estimate it is.

import { retryAfterMs } from '../../../../protocols/gateways/gateway-health.js'
import { sleepOrAbort } from '../../../../protocols/resolution/timing.js'
import type { WebFetch } from '../../../../protocols/verifier-host/egress.js'
import { isRateLimit } from './rpc-failover.js'

/** The provider methods that carry them; `light-client.ts` answers each once the client is synced, and no page can send either (`eth-rpc-params.ts` names the methods a page may). */
export const ASK_LOGS_METHOD = 'orivon_askServersForLogs'
export const ASK_FEE_HISTORY_METHOD = 'orivon_askServersForFeeHistory'

/** How long a request waits before asking again of servers that rate limited it and named no time. */
const RATE_LIMIT_PAUSE_MS = 1_000

/** What a server's answer said, in words that carry nothing the server said: it may quote an address. `noun` is what was asked for ("list of logs"). */
function refused (noun: string, what: string): Error {
  return new Error(`the execution servers gave no ${noun}: ${what}`)
}

/**
 * What the servers answer to `method`, as they gave it. `viaExecution` is the light client's failover, so the pacing, the cooldowns and the waits for a rate limit apply to this
 * request as to the client's own; a failover that ends with no usable answer returns the last one it saw, which is read here for what it is: a status or a JSON-RPC error.
 * A rate limit that outlasts the failover's patience is back-pressure and not an answer: the request is made again, after the pause the server named, for as long as `signal` allows
 * (without a signal, nothing would end the wait, so it is no answer). A refusal that would be the same each time is no answer, at once.
 */
async function askServers (viaExecution: WebFetch, url: string, method: string, params: readonly unknown[], signal: AbortSignal | undefined, noun: string): Promise<unknown> {
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
  for (;;) {
    const response = await viaExecution(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body, ...(signal !== undefined && { signal }) })
    if (signal === undefined || signal.aborted || !isRateLimit(response)) return await resultOf(response, noun)
    await sleepOrAbort(retryAfterMs(response.headers.get('retry-after'), Date.now()) ?? RATE_LIMIT_PAUSE_MS, signal)
    signal.throwIfAborted()
  }
}

/** The result a server's answer holds, or why it holds none. */
async function resultOf (response: Response, noun: string): Promise<unknown> {
  if (!response.ok) throw refused(noun, `answered ${String(response.status)}`)
  let parsed: unknown
  try {
    parsed = JSON.parse(await response.text())
  } catch {
    throw refused(noun, 'not JSON-RPC')
  }
  if (typeof parsed !== 'object' || parsed === null) throw refused(noun, 'not JSON-RPC')
  const { result, error } = parsed as { result?: unknown, error?: unknown }
  if (error !== undefined && error !== null) throw refused(noun, 'a JSON-RPC error')
  return result
}

/** The list of logs the servers give for `filter`, as they gave it. */
export async function askServersForLogs (viaExecution: WebFetch, url: string, filter: unknown, signal: AbortSignal | undefined): Promise<unknown[]> {
  const result = await askServers(viaExecution, url, 'eth_getLogs', [filter], signal, 'list of logs')
  if (!Array.isArray(result)) throw refused('list of logs', 'not a list')
  return result
}

/** The fee history the servers give for `params` (a count of blocks, the newest, the percentiles), as they gave it. */
export async function askServersForFeeHistory (viaExecution: WebFetch, url: string, params: readonly unknown[], signal: AbortSignal | undefined): Promise<Record<string, unknown>> {
  const result = await askServers(viaExecution, url, 'eth_feeHistory', params, signal, 'fee history')
  if (typeof result !== 'object' || result === null || Array.isArray(result)) throw refused('fee history', 'not a fee history')
  return result as Record<string, unknown>
}
