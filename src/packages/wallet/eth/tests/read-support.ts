// The Ethereum Crypto as the browser calls it, for the tests: the functions of `CRYPTO_RULES_0_2` over a chain a test hands, and a reading turned back into the words of a risk.
import type { CodeHandle, IntegrationCallContext, OrivonUse } from '../../../../contracts/index.js'
import { createChainReader } from '../net.js'
import { createEthRules } from '../provider.js'
import type { EthRulesDeps } from '../provider.js'

export const PATH = 'm/44\'/60\'/0\'/0/0'
export const SCHEME = 'secp256k1-ecdsa'

export interface Reply {
  readonly ok: boolean
  readonly reason?: string
  readonly words?: string
  readonly kind?: string
  readonly value?: string
  readonly asks?: string
  readonly keys?: readonly { readonly scheme: string, readonly path: string }[]
  readonly many?: readonly string[]
  readonly checks?: readonly string[]
  readonly record?: { readonly do: string, readonly id: string }
  readonly network?: { readonly title: string, readonly coin?: string }
  readonly request?: { readonly scheme: string, readonly path: string, readonly payloadType: string, readonly payload: Uint8Array }
  readonly carry?: string
  readonly facts?: { readonly headline: string, readonly rows: readonly { readonly label: string, readonly value: string }[], readonly chips: readonly { readonly kind: string, readonly text: string }[] }
  readonly risk?: number
  readonly subjects?: readonly { readonly role: string, readonly id: string }[]
  readonly more?: boolean
  readonly soFar?: string
}

/** The Crypto's functions over `read`, the answer of the chain to one read, which the test counts. */
export function rulesOver (read: (fn: string, args: readonly unknown[]) => unknown = () => { throw new Error('no read expected') }, told?: EthRulesDeps['told'], toldRisk?: EthRulesDeps['toldRisk']): (fn: string, ...args: unknown[]) => Promise<Reply> {
  const rules = createEthRules({ reader: createChainReader(() => 0), ...(told === undefined ? {} : { told }), ...(toldRisk === undefined ? {} : { toldRisk }) })
  const handle = new Proxy({}, { get: (_target, name) => name === 'then' ? undefined : async (...args: unknown[]) => await Promise.resolve(read(String(name), args)) }) as unknown as CodeHandle
  const use = (async () => await Promise.resolve(handle)) as unknown as OrivonUse
  const context = { depth: 1, deadlineAt: Number.POSITIVE_INFINITY, signal: new AbortController().signal, use, progress: () => {}, prove: () => {} } as unknown as IntegrationCallContext
  return async (fn, ...args) => await (rules[fn] as (context: IntegrationCallContext, ...given: unknown[]) => Promise<Reply>)(context, ...args)
}

const LEVELS: Readonly<Record<number, string>> = { 2: 'low', 5: 'medium', 8: 'high', 10: 'severe' }

/** What `read` says of one request for a site: the risk in words, the dangers the site makes worth saying, the reading's own cautions, and who is to be rated by role. */
export async function screened (payload: Uint8Array, payloadType: string, origin: string | undefined): Promise<{ ok: boolean, risk?: string, warnings: string[], cautions: string[], contract?: string, power?: string, more?: boolean }> {
  const reply = await rulesOver()('read', 'ETH_0_1', { scheme: SCHEME, path: PATH, payloadType, payload }, [], origin === undefined ? {} : { origin }, null)
  if (!reply.ok) return { ok: false, warnings: [], cautions: [] }
  const chips = reply.facts?.chips ?? []
  const subject = (role: string): string | undefined => reply.subjects?.find((each) => each.role === role)?.id
  return {
    ok: true,
    risk: LEVELS[reply.risk ?? 0] as string,
    warnings: chips.filter((chip) => chip.kind === 'danger').map((chip) => chip.text),
    cautions: [...chips.filter((chip) => chip.kind === 'caution').map((chip) => chip.text), ...(reply.facts?.rows ?? []).filter((row) => row.label === 'Warning').map((row) => row.value)],
    ...(subject('contract') === undefined ? {} : { contract: subject('contract') as string }),
    ...(subject('power') === undefined ? {} : { power: subject('power') as string }),
    ...(reply.more === undefined ? {} : { more: reply.more })
  }
}
