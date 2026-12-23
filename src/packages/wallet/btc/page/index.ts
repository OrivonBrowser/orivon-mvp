// `page` of the Bitcoin Crypto: the doors it declares, `OrivonProviders.BitcoinProvider` (`./bitcoin.ts`) and `webln` (`./webln.ts`), each a program over the steps of
// `../../integration/page-steps.ts`. Neither has events a page is owed, so `tick` and `watch` end with none.
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import { BTC_CODE } from '../../../../wallet/btc/btc-code.js'
import { runPage } from '../../integration/page-steps.js'
import type { Ending, PageStep, Program } from '../../integration/page-steps.js'
import { BITCOIN_DOOR_NAME, BITCOIN_INTERNAL, bitcoinRefusal, bitcoinRequest } from './bitcoin.js'
import { WEBLN_DOOR_NAME, WEBLN_INTERNAL, weblnRefusal, weblnRequest } from './webln.js'
import type { WeblnDeps } from './webln.js'

export type BtcPageDeps = Partial<WeblnDeps>

const NO_EVENTS: Ending = { do: 'events', value: [], told: null }

export function createBtcPage (deps: BtcPageDeps = {}): (context: IntegrationCallContext, coin: unknown, door: unknown, event: unknown, state: unknown) => Promise<PageStep> {
  const webln: WeblnDeps = { now: deps.now ?? Date.now, network: deps.network ?? 'mainnet' }
  const bitcoin: Program = async (steps, start) => start.kind === 'request' ? await bitcoinRequest(steps, start) : NO_EVENTS
  const lightning: Program = async (steps, start) => start.kind === 'request' ? await weblnRequest(steps, start, start.test === 'regtest' ? { ...webln, network: 'regtest' } : webln) : NO_EVENTS
  return async (_context, coin, door, event, state) => {
    const found = door === BITCOIN_DOOR_NAME
      ? { program: bitcoin, refusal: bitcoinRefusal, internal: BITCOIN_INTERNAL }
      : door === WEBLN_DOOR_NAME ? { program: lightning, refusal: weblnRefusal, internal: WEBLN_INTERNAL } : undefined
    if (coin !== BTC_CODE || found === undefined || typeof event !== 'string' || (state !== null && typeof state !== 'string')) return { do: 'fail', error: JSON.stringify(found?.internal ?? BITCOIN_INTERNAL) }
    return await runPage(event, state, found.program, found.refusal, found.internal)
  }
}
