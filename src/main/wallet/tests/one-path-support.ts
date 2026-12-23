// A fixture Crypto for the one path of the crypto codes: the wallet package's own Ethereum or Nostr rules behind the client core asks an installed Crypto through, with any function
// replaced by a test to answer what a wrong or hostile Crypto would.
import type { CodeHandle, IntegrationCallContext, IntegrationImplementation, OrivonUse } from '../../../contracts/index.js'
import { createChainReader } from '../../../packages/wallet/eth/net.js'
import { createBtcRules } from '../../../packages/wallet/btc/provider.js'
import { createEthRules } from '../../../packages/wallet/eth/provider.js'
import { createNostrRules } from '../../../packages/wallet/nostr/provider.js'
import { CRYPTO_REQUIRES } from '../builtins.js'
import { createCryptoClient } from '../crypto-client.js'
import type { CryptoClient } from '../crypto-client.js'
import type { InstalledCryptos } from '../installed-cryptos.js'

export const FIXTURE_CRYPTO_ID = 'builtin:test-installed-ethereum'
export const FIXTURE_CRYPTO_NAME = 'Fixture Crypto'

type Rule = (context: IntegrationCallContext, ...given: readonly unknown[]) => unknown
/** A function of `CRYPTO_RULES_0_2` as a test replaces it: the arguments the browser sent, and the package's own answer on demand. */
export type Replaced = (args: readonly unknown[], own: () => Promise<unknown>) => unknown

export interface FixtureCrypto {
  readonly clientFor: InstalledCryptos['clientFor']
  /** What the Crypto was asked, in order. */
  readonly asked: Array<{ readonly fn: string, readonly args: readonly unknown[] }>
  readonly struck: string[]
}

/** What the network a Crypto reads through answers; left out, the chain is number 1 and every other read is empty. */
export type ChainAnswers = (code: string, fn: string, args: readonly unknown[]) => unknown

export function fixtureCrypto (replace: Readonly<Record<string, Replaced>> = {}, chain?: ChainAnswers): FixtureCrypto {
  const asked: FixtureCrypto['asked'] = []
  const struck: string[] = []
  const handleOf = (code: string): CodeHandle => new Proxy({}, { get: (_target, name) => name === 'then' ? undefined : async (...args: unknown[]) => await Promise.resolve(chain !== undefined ? chain(code, String(name), args) : name === 'chainId' ? 1 : null) }) as unknown as CodeHandle
  const use = (async (code: string) => await Promise.resolve(handleOf(code))) as unknown as OrivonUse
  const context = { depth: 1, deadlineAt: Number.POSITIVE_INFINITY, signal: new AbortController().signal, use, progress: () => {}, prove: () => {} } as unknown as IntegrationCallContext

  const clientFor = (code: string): CryptoClient | undefined => {
    const rules: IntegrationImplementation | undefined = code === 'ETH_0_1' ? createEthRules({ reader: createChainReader(() => 0) }) : code === 'BTC_0_1' ? createBtcRules() : code === 'NOSTR_0_1' ? createNostrRules() : undefined
    if (rules === undefined) return undefined
    return createCryptoClient({
      code,
      by: { id: FIXTURE_CRYPTO_ID, name: FIXTURE_CRYPTO_NAME },
      requires: CRYPTO_REQUIRES[code] as CryptoClient['requires'],
      call: async (fn, args) => {
        asked.push({ fn, args })
        const own = async (): Promise<unknown> => await (rules[fn] as Rule)(context, ...args)
        const replaced = replace[fn]
        return replaced === undefined ? await own() : await replaced(args, own)
      },
      strike: (reason) => { struck.push(reason) }
    })
  }
  return { clientFor, asked, struck }
}
