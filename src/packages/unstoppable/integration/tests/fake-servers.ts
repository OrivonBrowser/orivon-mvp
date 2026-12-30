// The servers of a lookup, answered from replies recorded from the real ones (`replies.json`), and the call's own context.
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import type { RpcFetch } from '../servers.js'
import recorded from './replies.json' with { type: 'json' }

/** What one server answers one call: the call's result, or an error for a server that fails. */
export type Answer = (method: string, params: readonly unknown[]) => unknown

export interface FakeServers {
  readonly fetch: RpcFetch
  /** Every call made, in order: which server, and what it was asked. */
  readonly asked: Array<{ readonly host: string, readonly method: string, readonly params: readonly unknown[], readonly init: RequestInit }>
}

type Accounts = Readonly<Record<string, { readonly owner: string, readonly data: string } | undefined>>

/** The recorded chains: a call by its contract and calldata, an account by its address; one that was not recorded is not there. */
export const chains = (accounts: Accounts = recorded.accounts): Answer => (method, params) => {
  if (method === 'getMultipleAccounts') {
    return { context: { slot: 1 }, value: (params[0] as string[]).map((address) => { const found = accounts[address]; return found === undefined ? null : { owner: found.owner, data: [found.data, 'base64'], lamports: 1 } }) }
  }
  const { data } = params[0] as { data: string }
  const found = recorded.evm.find((each) => each.data === data && each.chain !== 'ethereum')
  if (found === undefined) throw new Error(`no reply was recorded for ${data.slice(0, 80)}`)
  return found.reply
}

/** `answers` by server; a server it does not name answers as `otherwise`. A server whose answer throws answers an error, and one that answers `never` stays silent. */
export const never = Symbol('never')
export function fakeServers (answers: Readonly<Record<string, Answer>> = {}, otherwise: Answer = chains()): FakeServers {
  const asked: FakeServers['asked'] = []
  return {
    asked,
    fetch: async (url, init) => {
      const { host } = new URL(url)
      const { method, params } = JSON.parse(init.body as string) as { method: string, params: unknown[] }
      asked.push({ host, method, params, init })
      init.signal?.throwIfAborted()
      let body: unknown
      try {
        const result = (answers[host] ?? otherwise)(method, params)
        if (result === never) return await new Promise((_resolve, reject) => { init.signal?.addEventListener('abort', () => { reject(new Error('aborted')) }) })
        body = { jsonrpc: '2.0', id: 1, result }
      } catch (error) {
        body = { jsonrpc: '2.0', id: 1, error: { code: -32000, message: String(error) } }
      }
      return new Response(JSON.stringify(body), { status: 200 })
    }
  }
}

export interface FakeCall { readonly context: IntegrationCallContext, readonly said: string[], readonly ethereum: Array<readonly unknown[]> }

/** A call's context, whose Ethereum nodes answer the recorded calls. `none`: no node is set. `fail`: the node does not answer. */
export function fakeCall (options: { readonly none?: boolean, readonly fail?: boolean, readonly signal?: AbortSignal } = {}): FakeCall {
  const said: string[] = []
  const ethereum: Array<readonly unknown[]> = []
  const call = async (...args: unknown[]): Promise<unknown> => {
    ethereum.push(args)
    if (options.fail === true) throw Object.assign(new Error('the node did not answer'), { code: 'unavailable' })
    const data = `0x${Buffer.from((args[0] as { data: Uint8Array }).data).toString('hex')}`
    const found = recorded.evm.find((each) => each.chain === 'ethereum' && each.data === data)
    return found === undefined ? { data: null, revert: new Uint8Array(0), offchainLookup: null } : { data: new Uint8Array(Buffer.from(found.reply.slice(2), 'hex')), revert: null, offchainLookup: null }
  }
  const context = { depth: 1, deadlineAt: Infinity, signal: options.signal ?? new AbortController().signal, progress: (line: string) => { said.push(line) }, prove: () => { throw new Error('nothing here is proven') }, use: async () => options.none === true ? null : { call } } as unknown as IntegrationCallContext
  return { context, said, ethereum }
}
