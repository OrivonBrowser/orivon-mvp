// The servers a name's home chain is read from, and the rule that turns their words into one answer: two that different companies run must say the same thing. No light
// client of Polygon, Base, Sonic or Solana runs in the browser, so an answer is never proven; asking two keeps one server from choosing alone what a name opens.
import { ResolutionError } from '../../../protocols/resolution/records.js'
import type { HomeChain } from './endings.js'

/** For each chain, public servers that need no key and answer a web page, each run by another company, in the order they are asked. */
export const SERVERS: Readonly<Record<HomeChain, readonly string[]>> = {
  polygon: ['polygon-bor-rpc.publicnode.com', 'poly.api.pocket.network', 'polygon.gateway.tenderly.co', 'polygon.drpc.org'],
  base: ['base-rpc.publicnode.com', 'base.api.pocket.network', 'base.gateway.tenderly.co', 'mainnet.base.org'],
  sonic: ['sonic-rpc.publicnode.com', 'rpc.soniclabs.com', 'sonic.api.pocket.network', 'sonic.gateway.tenderly.co'],
  solana: ['solana-rpc.publicnode.com', 'solana.api.pocket.network']
}

/** Every server the declaration names, which the broker holds the page to. */
export const SERVER_HOSTS: readonly string[] = [...new Set(Object.values(SERVERS).flat())].sort()

/** The chain as a sentence names it. */
export const CHAIN_NAMES: Readonly<Record<HomeChain, string>> = { polygon: 'Polygon', base: 'Base', sonic: 'Sonic', solana: 'Solana' }

/** How many servers must say the same thing. */
export const AGREEING = 2
export const TIMEOUT_MS = 6_000
/** How long the servers asked are waited for before the next is asked beside them. */
export const PATIENCE_MS = 1_500
/** The longest reply read: the records of one name are far below it. */
export const MAX_BYTES = 256 * 1024

export type RpcFetch = (url: string, init: RequestInit) => Promise<Response>

/** The body as text, or a throw past the cap: the rest is not read. */
async function bounded (response: Response): Promise<string> {
  const reader = response.body?.getReader()
  if (reader === undefined) throw new Error('no body')
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let text = ''
  let bytes = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return text + decoder.decode()
    bytes += value.byteLength
    if (bytes > MAX_BYTES) {
      await reader.cancel().catch(() => {})
      throw new Error('too long')
    }
    text += decoder.decode(value, { stream: true })
  }
}

/** The `result` of one JSON-RPC call to `host`, with no cookie, no referrer and no redirect followed. Throws for anything else. */
async function call (fetch: RpcFetch, host: string, method: string, params: readonly unknown[], signal: AbortSignal): Promise<unknown> {
  const response = await fetch(`https://${host}/`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)])
  })
  if (!response.ok) throw new Error(`status ${String(response.status)}`)
  const answer: unknown = JSON.parse(await bounded(response))
  if (typeof answer !== 'object' || answer === null || !('result' in answer) || 'error' in answer) throw new Error('no result')
  return answer.result
}

/** One call to one server: what `read` in `agreed` asks through. */
export type Ask = (method: string, params: readonly unknown[]) => Promise<unknown>

/**
 * What two of `chain`'s servers say alike. `read` makes one server's reading through the call it is given and throws for a reply it cannot use; two readings are alike when their JSON is.
 * The first two are asked together, and the next one when a server fails, when two differ, or when they are slow. Throws `unavailable` when no two agree.
 */
export async function agreed<T> (chain: HomeChain, fetch: RpcFetch, signal: AbortSignal, read: (ask: Ask) => Promise<T>): Promise<T> {
  signal.throwIfAborted()
  const hosts = SERVERS[chain]
  const done = new AbortController()
  const together = AbortSignal.any([signal, done.signal])
  const said = new Map<string, number>()
  let next = 0
  let open = 0
  let over = false
  try {
    return await new Promise<T>((resolve, reject) => {
      let patience: ReturnType<typeof setTimeout> | undefined
      const stop = (): void => { if (patience !== undefined) clearTimeout(patience) }
      const wait = (): void => {
        stop()
        if (next < hosts.length) patience = setTimeout(() => { askNext(); wait() }, PATIENCE_MS)
      }
      const giveUp = (): void => {
        stop()
        reject(new ResolutionError('unavailable', said.size > 1
          ? `the ${CHAIN_NAMES[chain]} servers Orivon asks do not say the same thing about this name`
          : `not enough ${CHAIN_NAMES[chain]} servers answered: Orivon needs two that agree`))
      }
      function askNext (): void {
        if (over) return
        const host = hosts[next]
        if (host === undefined) {
          if (open === 0) giveUp()
          return
        }
        next++
        open++
        read(async (method, params) => await call(fetch, host, method, params, together)).then((value) => {
          open--
          const key = JSON.stringify(value)
          const count = (said.get(key) ?? 0) + 1
          said.set(key, count)
          if (count >= AGREEING) { stop(); resolve(value); return }
          // The first word heard waits for the second server; only a second, different word calls for another.
          if (said.size > 1 || open === 0) askNext()
        }, () => {
          open--
          askNext()
        })
      }
      signal.addEventListener('abort', () => { stop(); reject(signal.reason instanceof Error ? signal.reason : new Error('aborted')) }, { once: true, signal: done.signal })
      for (let i = 0; i < AGREEING; i++) askNext()
      wait()
    })
  } finally {
    over = true
    done.abort()
  }
}
