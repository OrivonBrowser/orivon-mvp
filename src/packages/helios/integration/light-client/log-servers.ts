// Few public servers give old logs, and those that prove an account fast do not. So a request for logs, or for a transaction by
// its hash, is asked of the servers named for it before the others, and a server's refusal of logs says nothing of how it proves.

import type { WebFetch } from '../../../../protocols/verifier-host/egress.js'

const LOG_METHODS: ReadonlySet<unknown> = new Set(['eth_getLogs', 'eth_getTransactionByHash'])

/** Whether a JSON-RPC request asks for logs or for a transaction by its hash. A batch, or a body that cannot be read, does not. */
export function asksForLogs (body: unknown): boolean {
  const text = typeof body === 'string' ? body : body instanceof ArrayBuffer ? new TextDecoder().decode(body) : undefined
  if (text === undefined) return false
  try {
    return LOG_METHODS.has((JSON.parse(text) as { method?: unknown } | null)?.method)
  } catch {
    return false
  }
}

/**
 * `others`, except that a request for logs goes to `logRpcs` first and then to `executionRpcs`, over a failover of its own that
 * `over` makes. With no `logRpcs`, `others` itself.
 */
export function logsApart (others: WebFetch, logRpcs: readonly string[], executionRpcs: readonly string[], over: (servers: readonly string[]) => WebFetch): WebFetch {
  if (logRpcs.length === 0) return others
  const logs = over([...logRpcs, ...executionRpcs])
  return async (url, init) => await (asksForLogs(init?.body) ? logs : others)(url, init)
}
