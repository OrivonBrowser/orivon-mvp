// One `eth_getLogs` sent to the execution servers through the failover, outside Helios: the host's way to learn which blocks of a wide range hold a log before it
// asks the client to check any (log-reads.ts). The answer is never handed to a page, since nothing here checks it.

import type { WebFetch } from '../egress.js'

/** The provider method that carries it; `light-client.ts` answers it once the client is synced, and no page can send it (`eth-rpc-params.ts` names the methods a page may). */
export const ASK_LOGS_METHOD = 'orivon_askServersForLogs'

/** What a server's answer said, in words that carry nothing the server said: it may quote an address. */
function refused (what: string): Error {
  return new Error(`the execution servers gave no list of logs: ${what}`)
}

/**
 * The list of logs the servers give for `filter`, as they gave it. `viaExecution` is the light client's failover, so the pacing, the cooldowns and the waits for a rate limit apply to this
 * request as to the client's own; a failover that ends with no usable answer returns the last one it saw, which is read here for what it is: a status or a JSON-RPC error.
 */
export async function askServersForLogs (viaExecution: WebFetch, url: string, filter: unknown, signal: AbortSignal | undefined): Promise<unknown[]> {
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getLogs', params: [filter] })
  const response = await viaExecution(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body, ...(signal !== undefined && { signal }) })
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
