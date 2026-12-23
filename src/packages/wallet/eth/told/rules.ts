// The second reading as the functions of `CRYPTO_RULES_0_2`: what `createEthRules({ told })` calls for a `read` handed `told`, and the group `told` (`codeId`, `landed`). One
// instance per page of the Crypto, so `landed` finds what `read` kept of the request.
import type { IntegrationCallContext, IntegrationImplementation } from '../../../../contracts/index.js'
import type { AnsweredKey, CryptoFacts } from '../../../../wallet/crypto.js'
import { ETH_CODE } from '../../../coin-lib/eth/eth-code.js'
import type { ToldJob, ToldRiskJob } from '../provider.js'
import { codeId, createToldReader, toldRisk } from './index.js'

export interface EthTold {
  readonly told: (job: ToldJob) => Promise<Record<string, unknown>>
  /** The risk one request of several is left at by what the browser was told of it, for `readMany`. */
  readonly risk: (job: ToldRiskJob) => number
  /** To be provided beside the functions of `createEthRules`. */
  readonly functions: IntegrationImplementation
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined

const answeredKeys = (keys: unknown): readonly AnsweredKey[] => (Array.isArray(keys) ? keys as unknown[] : []).flatMap((each) => {
  const key = record(each)
  return typeof key?.['scheme'] === 'string' && typeof key['path'] === 'string' && key['publicKey'] instanceof Uint8Array
    ? [{ scheme: key['scheme'], path: key['path'], publicKey: key['publicKey'] }]
    : []
})

export function createEthTold (): EthTold {
  const reader = createToldReader()
  return {
    risk: ({ request, keys, told, base }) => toldRisk(request, answeredKeys(keys), told, base),
    told: async ({ request, keys, about, told, reading, use }) => {
      const names = record(about)?.['names']
      // The first reading's `facts` and `risk` are its own: `createEthRules` made them.
      const base = { facts: reading['facts'] as CryptoFacts, risk: reading['risk'] as number }
      const second = await reader.read({ use }, {
        request, keys: answeredKeys(keys), told, base,
        names: Array.isArray(names) ? (names as unknown[]).filter((each): each is string => typeof each === 'string') : undefined
      })
      return { ...reading, ...second }
    },
    functions: {
      codeId: async (context: IntegrationCallContext, coin: unknown, subject: unknown) => coin === ETH_CODE ? await codeId(context, subject) : null,
      landed: async (context: IntegrationCallContext, coin: unknown, request: unknown) => {
        const payload = record(request)?.['payload']
        return coin === ETH_CODE && payload instanceof Uint8Array ? await reader.landed(context, payload) : 'unread'
      }
    }
  }
}
