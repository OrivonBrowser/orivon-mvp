// What a spec of the Bitcoin provider needs from a real page: the page's own `request`, found the way a sats-connect dApp finds it
// (the entry of `window.btc_providers`, then its id as a path under `window`) and settled as the library reads the JSON-RPC response.
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import type { Dapp, Reply } from './ethereum-support.js'

export { allowOnThisSite, refused } from './ethereum-support.js'
export type { Dapp, Reply } from './ethereum-support.js'

/** The provider's own `request(method, params)`, run as a script the page loaded itself. `params` is `null` when none is given, as the library sends it. */
export async function request (where: Dapp, method: string, params?: unknown): Promise<Reply> {
  return await pageCall(where.server, where.view, async (call: { method: string, params: unknown }): Promise<Reply> => {
    const listed = (window as unknown as { btc_providers?: Array<{ id: string, name: string }> }).btc_providers
    const entry = listed?.find((item) => item.name === 'Orivon')
    const provider = entry?.id.split('.').reduce<unknown>((found, part) => (found as Record<string, unknown> | undefined)?.[part], window) as
      { request: (method: string, params: unknown) => Promise<{ result?: unknown, error?: { code: number, message: string } }> } | undefined
    if (provider === undefined) return { ok: false, code: undefined, message: 'the page found no Orivon provider' }
    const response = await provider.request(call.method, call.params)
    return response.error === undefined ? { ok: true, result: response.result } : { ok: false, code: response.error.code, message: response.error.message }
  }, { method, params: params ?? null })
}
