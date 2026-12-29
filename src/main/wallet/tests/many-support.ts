// What the tests of several transactions confirmed once share: the Ethereum Crypto as core asks it (the package's rules behind the checked client), and the call of a site
// that goes from its `prepare` to `manyCall`, as the provider of the crypto codes makes it.
import { coinRequires } from '../../../wallet/crypto.js'
import type { PlainValue } from '../../../wallet/crypto.js'
import { rulesOver } from '../../../packages/wallet/eth/tests/read-support.js'
import { riskLevelOf } from '../../consent/risk-scale.js'
import type { ProviderContext, ServedParties } from '../../standards/standard-router.js'
import { createCryptoClient } from '../crypto-client.js'
import type { CryptoClient } from '../crypto-client.js'
import { ethMoneyOver } from './many-support-money.js'
import type { CryptoCall } from '../integration-crypto.js'
import { manyCall } from '../series-call.js'
import type { ManyCallDeps } from '../series-call.js'
import type { ManyJob } from '../sign-many.js'
import { openSession } from '../wallet-session.js'
import type { SessionDeps } from '../wallet-session.js'
import { SITE } from './wallet-fixture.js'
import type { FakeTab, WalletFixture } from './wallet-fixture.js'
import type { SeriesProgress } from '../series-store.js'

export interface Asked {
  /** The payloads each reading was handed, in order: one list for each call of `readMany`, one for each step read alone. */
  readonly together: Uint8Array[][]
  readonly alone: Uint8Array[]
  readonly abouts: unknown[]
  readonly soFar: (string | null)[]
  readonly struck: string[]
  /** The call or the site each asking for the money that numbers a transaction's place was made for. */
  readonly served: unknown[]
}

/** Changes what the Crypto answers to one call, for a Crypto that lies or fails. */
export type Twist = (fn: string, args: readonly unknown[], answer: unknown) => unknown

export function cryptoOver (fixture: WalletFixture, asked: Asked, twist: Twist = (_fn, _args, answer) => answer): CryptoClient {
  const rules = rulesOver((fn, args) => fixture.reply.eth(fn, args))
  const call: CryptoCall = async (fn, args) => {
    if (fn === 'readMany') {
      asked.together.push((args[1] as { payload: Uint8Array }[]).map((each) => each.payload.slice()))
      asked.abouts.push(args[3])
      asked.soFar.push(args[4] as string | null)
    }
    return twist(fn, args, await (rules as unknown as (name: string, ...given: unknown[]) => Promise<unknown>)(fn, ...args))
  }
  return createCryptoClient({ code: 'ETH_0_1', by: { id: 'fixture-crypto', name: 'Fixture coin' }, requires: coinRequires('ETH_0_1'), call, strike: (reason) => { asked.struck.push(reason) } })
}

export const newAsked = (): Asked => ({ together: [], alone: [], abouts: [], soFar: [], struck: [], served: [] })

export function depsOf (fixture: WalletFixture, asked: Asked, parties: ServedParties): ManyCallDeps & SessionDeps {
  const readStep: ManyCallDeps['readStep'] = async ({ crypto, request, keys, about }) => {
    asked.alone.push(request.payload.slice())
    const reading = await crypto.read(request, keys, about, null)
    if (reading === null) throw new Error('unread')
    return { reading: { facts: { headline: reading.facts.headline, rows: reading.facts.rows, chips: [] }, risk: riskLevelOf(reading.risk ?? 8), score: 'not rated', conditions: reading.conditions } }
  }
  const money = ethMoneyOver((fn, args) => fixture.reply.eth(fn, args), (reason) => { asked.struck.push(reason) })
  return {
    ...fixture.providerDeps,
    cryptos: { ...fixture.providerDeps.cryptos!, placesFor: (_code, serving) => { asked.served.push(serving); return money } },
    partiesOf: () => parties,
    readStep,
    rate: async () => 'not rated'
  }
}

export const partiesOf = (tab: FakeTab, caller: string = SITE): ServedParties => ({ caller, sender: tab.id, page: { contents: () => tab, stillOn: (origin: string) => tab.alive && tab.origin === origin } }) as unknown as ServedParties

export const contextOf = (signal: AbortSignal = new AbortController().signal): ProviderContext => ({ depth: 1, deadlineAt: Date.now() + 60_000, signal })

export interface Sending {
  readonly fixture: WalletFixture
  readonly asked: Asked
  readonly twist?: Twist
  readonly tab?: FakeTab
  readonly signal?: AbortSignal
  readonly parties?: Partial<ServedParties>
}

/** The call a site makes of `sendSeries` or `sendPlan`: the Crypto says what it is, and core signs it. */
export async function sendMany (sending: Sending, fn: 'sendSeries' | 'sendPlan', argument: PlainValue): Promise<SeriesProgress> {
  const { fixture, asked } = sending
  const tab = sending.tab ?? fixture.newTab(1)
  const parties = { ...partiesOf(tab), ...sending.parties }
  const context = contextOf(sending.signal)
  const crypto = cryptoOver(fixture, asked, sending.twist)
  const deps = depsOf(fixture, asked, parties)
  const session = await openSession(deps, crypto, 'ETH_0_1', context, 'key', fn === 'sendPlan' ? { forSite: true } : {})
  const about = { origin: SITE }
  const answer = await crypto.prepare({ name: fn, args: [argument] }, session.source, null, about)
  if (!answer.ok || answer.kind !== 'many') throw new Error(`the Crypto answered ${answer.ok ? answer.kind : answer.reason}`)
  const job: ManyJob = {
    session, context, parties, crypto, about, many: answer.many, checks: answer.checks ?? [], group: fn === 'sendSeries' ? 'series' : 'plan',
    ...(answer.asks === undefined ? {} : { asks: answer.asks })
  }
  return await manyCall(deps, job)
}
